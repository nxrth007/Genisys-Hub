import { clock, type HlCalendarSettings, type HlNotification, type HlOpenHours } from './calendar-shared'

/**
 * The calendar a client sets up themselves (Calendars → Set up my calendar; Alex, 2027-01-01): the days
 * they work, their hours, and how long an estimate takes. They book customers in; nobody books from a
 * website (`publicBooking: false`) or moves an appointment from a link. A customer who agreed to texts gets
 * one when they're booked and one the day before; about a move or a cancellation only when the client ticks
 * the box for it, each time (Alex: "nothing sends on its own"). Pure: the form uses it, tests load it; own-calendar.ts saves it.
 */

/** One working day: 0 = Sunday … 6, times as "08:30". */
export type OwnDay = { day: number; from: string; to: string }
export type OwnCalendar = { days: OwnDay[]; minutes: number }

export const OWN_CALENDAR_NAME = 'Estimates'
/** How long a visit can be, in minutes. */
export const VISIT_LENGTHS = [30, 45, 60, 90, 120, 180, 240]
export const OWN_CALENDAR_START: OwnCalendar = { days: [1, 2, 3, 4, 5].map((day) => ({ day, from: '09:00', to: '17:00' })), minutes: 60 }

/** Plain letters and a straight apostrophe: a curly one makes the phone company bill each text as two or three. */
export const OWN_CALENDAR_TEXTS: HlNotification[] = [
  { id: 'own_booked', on: 'booked', to: 'contact', channel: 'sms', enabled: true, body: "{{account.business_name}}: you're booked for {{appointment.start_time}}. Need to change it? Just reply to this text." },
  { id: 'own_reminder', on: 'reminder', to: 'contact', channel: 'sms', minutes: 1440, enabled: true, body: "Reminder from {{account.business_name}}: you're booked for {{appointment.start_time}}. Need a different time? Just reply to this text." },
]

/** What a ticked "text them" says when the client moves or cancels one. Never sent without the tick (calendar-notify.ts). */
export const OWN_CHANGE_TEXTS: Record<'rescheduled' | 'cancelled', HlNotification> = {
  rescheduled: { id: 'own_moved', on: 'rescheduled', to: 'contact', channel: 'sms', enabled: true, body: "{{account.business_name}}: your appointment has moved to {{appointment.start_time}}. Doesn't work for you? Just reply to this text." },
  cancelled: { id: 'own_cancelled', on: 'cancelled', to: 'contact', channel: 'sms', enabled: true, body: '{{account.business_name}}: your appointment on {{appointment.start_time}} is cancelled. Questions? Just reply to this text.' },
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
const minutesIn = (t: string): number | null => {
  const m = TIME.exec(t)
  return m ? Number(m[1]) * 60 + Number(m[2]) : null
}
const two = (n: number) => String(n).padStart(2, '0')
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const SHORT = DAY_NAMES.map((d) => d.slice(0, 3))

/** What they picked, checked: or what to fix, in words they can act on. */
export function checkOwnCalendar(raw: unknown): { value: OwnCalendar } | { error: string } {
  const r = (raw && typeof raw === 'object' ? raw : {}) as { days?: unknown; minutes?: unknown }
  const minutes = Number(r.minutes)
  if (!VISIT_LENGTHS.includes(minutes)) return { error: 'Pick how long an estimate takes.' }
  const days: OwnDay[] = []
  for (const d of Array.isArray(r.days) ? r.days.slice(0, 7) : []) {
    const x = (d && typeof d === 'object' ? d : {}) as Record<string, unknown>
    const day = x.day
    if (typeof day !== 'number' || !Number.isInteger(day) || day < 0 || day > 6 || days.some((y) => y.day === day)) return { error: 'Pick the days you work.' }
    const from = typeof x.from === 'string' ? minutesIn(x.from) : null
    const to = typeof x.to === 'string' ? minutesIn(x.to) : null
    if (from === null || to === null) return { error: `${DAY_NAMES[day]}: add a start and an end time.` }
    if (to <= from) return { error: `${DAY_NAMES[day]}: the end time has to be after the start time.` }
    if (to - from < minutes) return { error: `${DAY_NAMES[day]}: those hours are shorter than one estimate.` }
    days.push({ day, from: x.from as string, to: x.to as string })
  }
  if (!days.length) return { error: 'Pick at least one day you work.' }
  return { value: { days: days.sort((a, b) => a.day - b.day), minutes } }
}

const openHours = (c: OwnCalendar): HlOpenHours[] =>
  c.days.map((d) => {
    const from = minutesIn(d.from)!
    const to = minutesIn(d.to)!
    return { daysOfTheWeek: [d.day], hours: [{ openHour: Math.floor(from / 60), openMinute: from % 60, closeHour: Math.floor(to / 60), closeMinute: to % 60 }] }
  })

/** Their days, hours and length on a calendar's settings; everything else on it stays. */
export const withOwnHours = (s: HlCalendarSettings, c: OwnCalendar): HlCalendarSettings => ({
  ...s,
  openHours: openHours(c),
  slotDuration: c.minutes,
  slotDurationUnit: 'mins',
  durationOptions: undefined,
})

/** A new one: theirs to book in, closed to websites and links, with the two texts. `staffKey`: the one person on My Staff, if there's just one. */
export const newOwnSettings = (defaults: HlCalendarSettings, c: OwnCalendar, staffKey: string | null): HlCalendarSettings => ({
  ...withOwnHours(defaults, c),
  ownSetup: true,
  publicBooking: false,
  allowReschedule: false,
  allowCancellation: false,
  // They book at a quarter past as easily as on the hour.
  slotInterval: 15,
  slotIntervalUnit: 'mins',
  teamMembers: staffKey ? [{ userId: staffKey, priority: 1, selected: true, isPrimary: true }] : [],
  hlNotifications: OWN_CALENDAR_TEXTS.map((n) => ({ ...n })),
})

/**
 * What their form shows for a calendar they set up. Null for one Genisys made, and for hours the form can't
 * show (a day in two parts, set by Genisys in Calendar Settings), so saving the form can't flatten them.
 */
export function readOwnCalendar(s: HlCalendarSettings): OwnCalendar | null {
  if (s.ownSetup !== true) return null
  const days: OwnDay[] = []
  for (const o of s.openHours ?? []) {
    const hours = o.hours ?? []
    if (!hours.length) continue
    for (const day of o.daysOfTheWeek ?? []) {
      const h = hours[0]
      if (hours.length > 1 || days.some((d) => d.day === day)) return null
      days.push({ day, from: `${two(h.openHour ?? 0)}:${two(h.openMinute ?? 0)}`, to: `${two(h.closeHour ?? 0)}:${two(h.closeMinute ?? 0)}` })
    }
  }
  const minutes = Number(s.slotDuration) * (s.slotDurationUnit === 'hours' ? 60 : 1)
  const checked = checkOwnCalendar({ days, minutes })
  return 'value' in checked ? checked.value : null
}

/** "Mon–Fri 9:00 AM–5:00 PM, Sat 9:00 AM–12:00 PM" */
export function ownHoursLabel(c: OwnCalendar): string {
  const groups: { first: number; last: number; from: string; to: string }[] = []
  for (const d of c.days) {
    const g = groups[groups.length - 1]
    if (g && g.last === d.day - 1 && g.from === d.from && g.to === d.to) g.last = d.day
    else groups.push({ first: d.day, last: d.day, from: d.from, to: d.to })
  }
  return groups.map((g) => `${g.first === g.last ? SHORT[g.first] : `${SHORT[g.first]}–${SHORT[g.last]}`} ${clock(minutesIn(g.from)!)}–${clock(minutesIn(g.to)!)}`).join(', ')
}

/** "Mon–Fri", "Sat, Sun", "Mon–Thu, Sat": Monday first, three days or more in a row run together. */
function daysInWords(days: number[]): string {
  const week = [1, 2, 3, 4, 5, 6, 0]
  const runs: number[][] = []
  week.forEach((day, i) => {
    if (!days.includes(day)) return
    if (i > 0 && days.includes(week[i - 1])) runs[runs.length - 1].push(day)
    else runs.push([day])
  })
  return runs.map((r) => (r.length > 2 ? `${SHORT[r[0]]}–${SHORT[r[r.length - 1]]}` : r.map((d) => SHORT[d]).join(', '))).join(', ')
}

/** Under the day buttons: what they picked, said back, so a day tapped the wrong way round is seen before it's saved. */
export function daysPicked(on: number[]): string {
  const off = DAY_NAMES.map((_, day) => day).filter((day) => !on.includes(day))
  if (!on.length) return 'No days picked yet. Tap each day you work.'
  if (!off.length) return 'You work every day.'
  return `You work ${daysInWords(on)}. You’re off ${daysInWords(off)}.`
}

const DAY_MS = 86_400_000

export type TextChoice = {
  /** Can a text go at all? If not, `why` says it and the box stays empty. */
  can: boolean
  why: string | null
  /** The box's words. */
  label: string
  /** Ticked before they touch it. */
  on: boolean
  /** Ticking it also says the customer agreed to texts (they haven't on record). */
  records: boolean
}

type Customer = {
  texting: 'live' | 'pending' | 'none'
  phone: string | null | undefined
  agreed: boolean
  stopped: boolean
  /** When the appointment is (a move: the new time). */
  start: Date
  now: Date
}

/** Why no text can go, or null. `instead` is what to do about it. */
function blocked(o: Customer, instead: string): string | null {
  if (o.texting === 'none') return `No texts go out: your business number isn’t set up yet. ${instead}`
  if (o.texting === 'pending') return `No texts go out yet: your business number is still waiting on texting approval. ${instead}`
  if (o.stopped) return `No texts go out: this customer opted out of texts. ${instead}`
  if (!(o.phone ?? '').trim()) return 'No texts go out: add their mobile number to text them.'
  if (o.start <= o.now) return 'No texts go out: this time has already passed.'
  return null
}

/** No box, just why. */
export const cant = (why: string, label = ''): TextChoice => ({ can: false, why, label, on: false, records: false })

/**
 * The "text them" box on a booking, for a calendar they set up. It only promises what will go: nothing
 * before the number may text, to someone who said STOP, or about a time that has passed; the reminder only
 * when it's more than a day away. Without a yes on record the box starts empty, and ticking it is the yes.
 */
export function textChoice(o: Customer & { unconfirmed: boolean }): TextChoice {
  const reminder = o.start.getTime() - o.now.getTime() > DAY_MS
  const what = reminder ? 'a confirmation now and a reminder the day before' : 'a confirmation now'
  const label = o.agreed ? `Text them ${what}` : `They said texts are OK: send ${what}`
  const why = blocked(o, 'Call them to confirm.')
  if (why) return cant(why, label)
  return { can: true, why: null, label, on: o.agreed && !o.unconfirmed, records: !o.agreed }
}

/** The box on a move or a cancellation: always empty until they tick it, whatever was ticked when it was booked. */
export function changeChoice(o: Customer & { change: 'moved' | 'cancelled' }): TextChoice {
  const what = o.change === 'moved' ? 'text them the new time' : 'text them that it’s cancelled'
  const label = o.agreed ? `T${what.slice(1)}` : `They said texts are OK: ${what}`
  const why = blocked(o, 'Call them to let them know.')
  if (why) return cant(why, label)
  return { can: true, why: null, label, on: false, records: !o.agreed }
}

/** When an appointment was last moved (its history in `meta`), or 0. */
export function lastMovedAt(meta: unknown): number {
  const history = (meta as { history?: unknown } | null)?.history
  const moves = (Array.isArray(history) ? history : []).filter((h): h is { at: string; to: string } => !!h && typeof h.at === 'string' && typeof h.to === 'string')
  return Math.max(0, ...moves.map((h) => Date.parse(h.at) || 0))
}

/** Will the customer still get a reminder after a move to `start`? Only if the booking has texts on, and it isn't due already. */
export function reminderAhead(s: HlCalendarSettings, meta: unknown, start: Date, now: Date): boolean {
  if ((meta as { noTexts?: unknown } | null)?.noTexts === true) return false
  return (s.hlNotifications ?? []).some((n) => n.enabled && n.on === 'reminder' && n.to === 'contact' && start.getTime() - (Number(n.minutes) || 0) * 60_000 > now.getTime())
}
