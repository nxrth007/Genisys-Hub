import { prisma } from '@/lib/prisma'
import type { Prisma } from '@/generated/prisma/client'
import { fireTrigger } from './automation'
import { BookingError, bookRestOfSeries, chooseMember, lockKey, newToken, seriesNote, setStatus, slotsFor, teamOf, type History, type SeriesItem } from './booking'
import { notifyAppointment } from './calendar-notify'
import { asCalendarSettings, minutesOf } from './calendar-shared'
import { logActivity, upsertContact } from './contacts'
import { syncAppointmentToGoogle } from './google-calendar'
import { HlInputError } from './http'
import { appointmentTimes, renderTemplate } from './merge'
import { resourcesFor } from './resources'
import { staffOf } from './staff'

/**
 * Appointments made and changed by staff in the calendar views (GHL's "New
 * appointment", "Blocked off time" and the appointment editor). The booking
 * page's side is booking.ts. Blocked-off time is an appointment with source
 * "block" and no contact: busy for its team member (or its calendar), and
 * nothing fires for it.
 */

const MIN = 60_000
const asJson = (v: unknown) => v as Prisma.InputJsonValue
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export type StaffAppointmentInput = {
  kind?: 'appointment' | 'block'
  calendarId?: string | null
  contactId?: string | null
  /** A new contact, instead of contactId. */
  contact?: { firstName?: string | null; lastName?: string | null; phone?: string | null; email?: string | null } | null
  start: string
  end?: string | null
  /** Minutes, instead of end. */
  duration?: number | null
  /** A team member (staff key). Empty: round robin (an appointment) or the whole calendar (blocked time). */
  assignedUserId?: string | null
  title?: string | null
  address?: string | null
  notes?: string | null
  status?: string | null
  /** Book outside the calendar's hours or over other bookings (GHL lets staff do this). */
  ignoreAvailability?: boolean
  /** Just this one, on a calendar whose bookings repeat. */
  once?: boolean
  /** false: no texts to the customer about this one, now or before it. Unset: as the calendar says. */
  textThem?: boolean
  /** Whoever's booking says the customer agreed to texts: recorded on the contact, like "Agreed to texts" on their card. */
  agreedToTexts?: boolean
}

export type Made = { appointmentId: string; contactId: string | null; created: boolean; calendarId: string | null; kind: 'appointment' | 'block'; series: SeriesItem[] }

function times(input: { start: string; end?: string | null; duration?: number | null }, fallbackMinutes: number) {
  const start = new Date(input.start)
  if (Number.isNaN(start.getTime())) throw new HlInputError('Pick a start time.')
  const end = input.end ? new Date(input.end) : new Date(start.getTime() + (Number(input.duration) > 0 ? Number(input.duration) : fallbackMinutes) * MIN)
  if (Number.isNaN(end.getTime()) || end <= start) throw new HlInputError('The end has to be after the start.')
  if (end.getTime() - start.getTime() > 24 * 60 * MIN) throw new HlInputError('Keep it under a day.')
  return { start, end }
}

async function staffName(accountId: string, key: string | null | undefined): Promise<{ key: string; name: string } | null> {
  if (!key) return null
  const s = (await staffOf(accountId)).find((m) => m.id === key || m.ghlId === key)
  if (!s) throw new HlInputError('That team member isn’t on this sub-account.')
  return { key, name: s.name }
}

/** A new appointment or blocked-off time, by staff. Appointments get a reschedule/cancel link; the caller fires the booking triggers. */
export async function createAppointment(accountId: string, input: StaffAppointmentInput, by: string): Promise<Made> {
  const kind = input.kind === 'block' ? 'block' : 'appointment'
  const calendar = input.calendarId ? await prisma.hlCalendar.findFirst({ where: { id: input.calendarId, accountId } }) : null
  if (input.calendarId && !calendar) throw new HlInputError('That calendar isn’t on this sub-account.')
  if (kind === 'appointment' && !calendar) throw new HlInputError('Pick a calendar.')
  const settings = asCalendarSettings(calendar?.settings)
  const { start, end } = times(input, minutesOf(settings.slotDuration, settings.slotDurationUnit, 30))
  const member = await staffName(accountId, input.assignedUserId)
  if (kind === 'block' && !member && !calendar) throw new HlInputError('Block off time for a team member or a calendar.')
  const notes = text(input.notes, 2000) || null

  if (kind === 'block') {
    const row = await prisma.hlAppointment.create({
      data: {
        accountId,
        calendarId: calendar?.id ?? null,
        title: text(input.title, 300) || 'Blocked off',
        startTime: start,
        endTime: end,
        status: 'confirmed',
        assignedUserId: member?.key ?? null,
        assignedTo: member?.name ?? null,
        notes,
        source: 'block',
        meta: asJson({ history: [{ at: new Date().toISOString(), what: `blocked off by ${by}` }] }),
      },
    })
    return { appointmentId: row.id, contactId: null, created: false, calendarId: row.calendarId, kind, series: [] }
  }

  // The contact: one picked, or a new one (found again by phone or email if they're already here).
  let contactId: string
  let created = false
  const agreed = input.agreedToTexts === true && input.textThem !== false
  if (input.contactId) {
    const c = await prisma.hlContact.findFirst({ where: { id: input.contactId, accountId }, select: { id: true } })
    if (!c) throw new HlInputError('That contact isn’t on this sub-account.')
    contactId = c.id
  } else {
    const n = input.contact ?? {}
    if (!text(n.firstName, 80) && !text(n.phone, 40) && !text(n.email, 200)) throw new HlInputError('Pick a contact, or add a name and a phone number or email.')
    const r = await upsertContact(accountId, { firstName: n.firstName, lastName: n.lastName, phone: n.phone, email: n.email, source: 'manual' })
    contactId = r.contact.id
    created = r.created
  }
  const contact = await prisma.hlContact.findUniqueOrThrow({ where: { id: contactId } })
  const status = input.status === 'new' ? 'new' : 'confirmed'
  const duration = Math.round((end.getTime() - start.getTime()) / MIN)
  const tz = (await prisma.hlAccount.findUniqueOrThrow({ where: { id: accountId }, select: { timezone: true } })).timezone

  const { row, series } = await prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(accountId)}))`
      let assigned = member
      if (!input.ignoreAvailability) {
        const { slots, team } = await slotsFor(calendar!.id, new Date(start.getTime() - MIN), new Date(start.getTime() + MIN), { db: tx, duration, staff: true }).catch((err) => {
          // A calendar that's off can't be checked: say so, and let staff book anyway.
          if (err instanceof HlInputError && !(err instanceof BookingError)) throw new BookingError(`${err.message} Tick “Book anyway” to book it.`, 'start')
          throw err
        })
        const slot = slots.find((x) => x.start.getTime() === start.getTime())
        if (!slot || (member && team.length && !slot.members.includes(member.key)))
          throw new BookingError(`${member ? `${member.name} isn’t` : 'No one is'} free then on ${calendar!.name.trim()}. Pick another time, or tick “Book anyway” to book outside its hours.`, 'start')
        if (!assigned && team.length) {
          const picked = await chooseMember(tx, calendar!.id, slot, team, settings)
          assigned = picked ? { key: picked.key, name: picked.name } : null
        }
      }
      const hosts = calendar!.kind === 'collective' ? await teamOf(accountId, settings, tx) : []
      // A room and equipment, when the calendar uses them ("Book anyway" books without, if they're all in use).
      const taken = await resourcesFor(tx, accountId, calendar!.id, start, end)
      if (taken === false && !input.ignoreAvailability) throw new BookingError(`A room or equipment ${calendar!.name.trim()} needs is in use then. Pick another time, or tick “Book anyway”.`, 'start')
      const title = text(input.title, 300) || renderTemplate(settings.eventTitle?.trim() || '{{contact.name}}', { contact }).trim() || calendar!.name.trim()
      const row = await tx.hlAppointment.create({
        data: {
          accountId,
          calendarId: calendar!.id,
          contactId,
          title,
          startTime: start,
          endTime: end,
          status,
          assignedUserId: hosts[0]?.key ?? assigned?.key ?? null,
          assignedTo: hosts.length ? hosts.map((m) => m.name).join(', ') : (assigned?.name ?? null),
          address: text(input.address, 300) || settings.meetingLocation?.trim() || null,
          notes,
          source: 'manual',
          token: newToken(),
          meta: asJson({ ...(input.textThem === false ? { noTexts: true } : {}), ...(hosts.length ? { members: hosts.map((m) => m.key) } : {}), ...(taken ? { resources: taken } : {}), history: [{ at: new Date().toISOString(), what: `booked by ${by}` }] }),
        },
      })
      const series = input.once ? [] : await bookRestOfSeries(tx, row, { settings, team: hosts.length ? hosts : await teamOf(accountId, settings, tx), collective: hosts.length > 0, tz, by })
      return { row, series }
    },
    { timeout: 30_000 },
  )
  // Once it's booked, so a time that wasn't free records nothing.
  if (agreed) await prisma.hlContact.updateMany({ where: { id: contactId, smsConsent: false }, data: { smsConsent: true, smsConsentAt: new Date() } })
  // The team booked it themselves: no notification to their own phones.
  await logActivity(accountId, contactId, `Booked ${calendar!.name.trim()} (by ${by})\n${appointmentTimes({ startTime: row.startTime, timezone: tz }).full}${row.assignedTo ? ` with ${row.assignedTo}` : ''}${notes ? `\nNotes: ${notes}` : ''}${agreed ? '\nThey agreed to texts' : ''}${seriesNote(series, tz)}`, { appointmentId: row.id }, true, false)
  return { appointmentId: row.id, contactId, created, calendarId: calendar!.id, kind, series }
}

export type StaffAppointmentChange = Partial<Omit<StaffAppointmentInput, 'kind' | 'contact' | 'contactId' | 'once' | 'textThem' | 'agreedToTexts'>> & {
  /** With status cancelled: the later ones in its series too. */
  series?: 'following'
  /** On a calendar the client set up: text the customer about this move or cancellation. Unset: nothing is sent. */
  textThem?: boolean
  /** Ticking it also said the customer agreed to texts: recorded on the contact. */
  agreedToTexts?: boolean
}

/** Change an appointment (or blocked-off time) from the calendar: its time, who it's with, its details, its status. */
export async function updateAppointment(accountId: string, id: string, input: StaffAppointmentChange, by: string): Promise<{ statusChanged: string | null; moved: boolean; alsoCancelled: string[]; textThem: boolean }> {
  const a = await prisma.hlAppointment.findFirst({ where: { id, accountId }, include: { calendar: true } })
  if (!a) throw new HlInputError('Appointment not found.')
  const block = a.source === 'block'
  const data: Prisma.HlAppointmentUpdateInput = {}
  const meta = (a.meta && typeof a.meta === 'object' ? a.meta : {}) as { history?: History[]; resources?: unknown }
  const history = [...(meta.history ?? [])]
  let resources: unknown = meta.resources
  if (input.title !== undefined) data.title = text(input.title, 300) || a.title
  if (input.notes !== undefined) data.notes = text(input.notes, 2000) || null
  if (input.address !== undefined) data.address = text(input.address, 300) || null
  let member: { key: string; name: string } | null | undefined
  if (input.assignedUserId !== undefined) {
    member = await staffName(accountId, input.assignedUserId)
    data.assignedUserId = member?.key ?? null
    data.assignedTo = member?.name ?? null
  }

  const moving = input.start !== undefined || input.end !== undefined || input.duration !== undefined
  if (moving) {
    const length = Math.round((a.endTime.getTime() - a.startTime.getTime()) / MIN)
    const { start, end } = times({ start: input.start ?? a.startTime.toISOString(), end: input.end, duration: input.duration ?? (input.end ? null : length) }, length)
    if (!block && a.calendarId && !input.ignoreAvailability) {
      const key = member === undefined ? a.assignedUserId : (member?.key ?? null)
      const { slots, team } = await slotsFor(a.calendarId, new Date(start.getTime() - MIN), new Date(start.getTime() + MIN), { excludeAppointmentId: a.id, duration: Math.round((end.getTime() - start.getTime()) / MIN), staff: true }).catch((err) => {
        // A calendar that's been turned off can't be checked: say so, and let staff book anyway.
        if (err instanceof HlInputError && !(err instanceof BookingError)) throw new BookingError(`${err.message} Tick “Book anyway” to move it.`, 'start')
        throw err
      })
      const slot = slots.find((x) => x.start.getTime() === start.getTime())
      if (!slot || (key && team.length && a.calendar?.kind !== 'collective' && !slot.members.includes(key)))
        throw new BookingError('That time isn’t free on this calendar. Pick another time, or tick “Book anyway”.', 'start')
    }
    if (!block && a.calendarId) {
      const taken = await resourcesFor(prisma, accountId, a.calendarId, start, end, a.id)
      if (taken === false && !input.ignoreAvailability) throw new BookingError('A room or equipment it needs is in use then. Pick another time, or tick “Book anyway”.', 'start')
      resources = taken || undefined
    }
    data.startTime = start
    data.endTime = end
    if (start.getTime() !== a.startTime.getTime()) history.push({ at: new Date().toISOString(), what: `moved by ${by}`, from: a.startTime.toISOString(), to: start.toISOString() })
  }
  if (Object.keys(data).length) {
    data.meta = asJson({ ...meta, history: history.slice(-20), resources })
    await prisma.hlAppointment.update({ where: { id }, data })
  }
  const moved = !block && !!data.startTime && (data.startTime as Date).getTime() !== a.startTime.getTime()
  if (moved && a.contactId) {
    const tz = (await prisma.hlAccount.findUniqueOrThrow({ where: { id: accountId }, select: { timezone: true } })).timezone
    await logActivity(accountId, a.contactId, `Rescheduled ${a.calendar?.name.trim() ?? 'appointment'} (by ${by})\nfrom ${appointmentTimes({ startTime: a.startTime, timezone: tz }).full}\nto ${appointmentTimes({ startTime: data.startTime as Date, timezone: tz }).full}`, { appointmentId: id }, true, false)
  }
  // Status last: it logs and fires its own automations.
  let statusChanged: string | null = null
  if (!block && input.status && input.status !== a.status) {
    await setStatus(id, input.status, by)
    statusChanged = input.status
  }
  // "Cancel this and the rest": the later ones in its series, quietly (the one cancelled fires the automations).
  const alsoCancelled: string[] = []
  const seriesId = (meta as { series?: { id?: unknown } }).series?.id
  if (!block && input.series === 'following' && input.status === 'cancelled' && typeof seriesId === 'string') {
    const rest = await prisma.hlAppointment.findMany({
      where: { accountId, id: { not: id }, startTime: { gt: a.startTime }, status: { notIn: ['cancelled', 'invalid'] }, meta: { path: ['series', 'id'], equals: seriesId } },
      select: { id: true },
    })
    for (const r of rest) {
      await setStatus(r.id, 'cancelled', `${by}, with the series`)
      alsoCancelled.push(r.id)
    }
  }
  // Only once it's moved or cancelled, so a time that wasn't free records nothing and sends nothing.
  const textThem = input.textThem === true && (moved || statusChanged === 'cancelled') && asCalendarSettings(a.calendar?.settings).ownSetup === true
  if (textThem && input.agreedToTexts === true && a.contactId) {
    const { count } = await prisma.hlContact.updateMany({ where: { id: a.contactId, smsConsent: false }, data: { smsConsent: true, smsConsentAt: new Date() } })
    if (count) await logActivity(accountId, a.contactId, `They agreed to texts (by ${by})`, { appointmentId: id }, false)
  }
  return { statusChanged, moved, alsoCancelled, textThem }
}

/** Remove blocked-off time. Appointments are cancelled instead, so their automations stop properly. */
export async function deleteBlock(accountId: string, id: string): Promise<void> {
  const a = await prisma.hlAppointment.findFirst({ where: { id, accountId }, select: { source: true } })
  if (!a) return
  if (a.source !== 'block') throw new HlInputError('Appointments are cancelled, not deleted, so their reminders stop.')
  await prisma.hlAppointment.delete({ where: { id } })
}

/** After a staff booking: Google Calendar, "contact created" for someone new, then "appointment booked" (blocked-off time fires nothing). */
export async function fireMadeTriggers(accountId: string, m: Made): Promise<void> {
  if (m.kind !== 'appointment') return
  await syncAppointmentToGoogle(m.appointmentId)
  if (m.contactId) {
    if (m.created) await fireTrigger(accountId, m.contactId, { type: 'contact_created', context: { appointmentId: m.appointmentId } })
    await fireTrigger(accountId, m.contactId, { type: 'appointment_booked', calendarId: m.calendarId ?? undefined, context: { appointmentId: m.appointmentId } })
    await notifyAppointment(m.appointmentId, 'booked')
  }
  for (const x of m.series ?? []) await syncAppointmentToGoogle(x.appointmentId)
}
