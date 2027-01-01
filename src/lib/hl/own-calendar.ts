import { prisma } from '@/lib/prisma'
import type { HlCalendar, Prisma } from '@/generated/prisma/client'
import { asCalendarSettings, defaultCalendarSettings } from './calendar-shared'
import { HlInputError } from './http'
import { checkOwnCalendar, newOwnSettings, OWN_CALENDAR_NAME, readOwnCalendar, withOwnHours } from './own-calendar-plan'
import { staffOf } from './staff'

/**
 * Set up my calendar / Change hours: one calendar per sub-account, made the first time and changed after.
 * Under a lock, so a double tap can't make two. A calendar Genisys made is never touched from here.
 */
export async function saveOwnCalendar(accountId: string, raw: unknown): Promise<{ calendar: HlCalendar; made: boolean }> {
  const checked = checkOwnCalendar(raw)
  if ('error' in checked) throw new HlInputError(checked.error)
  const staff = await staffOf(accountId)
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hl-own-calendar:${accountId}`}))`
    const calendars = await tx.hlCalendar.findMany({ where: { accountId } })
    const own = calendars.find((c) => asCalendarSettings(c.settings).ownSetup === true)
    if (own) {
      const settings = asCalendarSettings(own.settings)
      if (!readOwnCalendar(settings)) throw new HlInputError('Genisys set special hours on this calendar. Ask us from Support and we’ll change them.')
      const calendar = await tx.hlCalendar.update({ where: { id: own.id }, data: { settings: withOwnHours(settings, checked.value) as Prisma.InputJsonValue } })
      return { calendar, made: false }
    }
    if (calendars.length) throw new HlInputError('Genisys already set up a calendar for you. Ask us from Support and we’ll change it.')
    const settings = newOwnSettings(defaultCalendarSettings(), checked.value, staff.length === 1 ? (staff[0].ghlId ?? staff[0].id) : null)
    const calendar = await tx.hlCalendar.create({ data: { accountId, name: OWN_CALENDAR_NAME, kind: 'round_robin', isActive: true, settings: settings as Prisma.InputJsonValue } })
    return { calendar, made: true }
  })
}
