/**
 * Support tickets: the rules, kept pure so they're tested without a database, Gmail or GHL
 * (tests/support.test.mjs). A client sends one from Support in Genisys OS (pick what it's about, then
 * write), and Genisys answers it on the Hub's Tickets page. ./tickets.ts keeps them, ./notify.ts tells
 * people. No imports: the browser loads this too.
 */

// ---------------------------------------------------------------------------
// What a ticket is about, and where it stands
// ---------------------------------------------------------------------------

/** The three choices a client makes before writing (Alex, 2026-12-31: his words, in his order). */
export const CATEGORIES = [
  { key: 'crm', label: 'CRM / OS Question', hint: 'How something in Genisys OS works: leads, calendar, texts, your number.', ask: 'What would you like to know?' },
  { key: 'site', label: 'Site Update / Requests', hint: 'A change to your website: wording, photos, services, hours.', ask: 'What should we change? Say which page, and add photos if you have them.' },
  { key: 'other', label: 'Other', hint: 'Billing, your account, or anything else.', ask: 'How can we help?' },
] as const
export type Category = (typeof CATEGORIES)[number]['key']
export const isCategory = (v: unknown): v is Category => CATEGORIES.some((c) => c.key === v)
export const categoryLabel = (key: string): string => CATEGORIES.find((c) => c.key === key)?.label ?? 'Other'

/** new: they wrote and nobody has started. need_reply: we asked them something. */
export const STATUSES = ['new', 'working', 'need_reply', 'done'] as const
export type Status = (typeof STATUSES)[number]
export const isStatus = (v: unknown): v is Status => (STATUSES as readonly unknown[]).includes(v)

/** The same four, in the client's words and in ours. */
export const CLIENT_STATUS: Record<Status, string> = { new: 'Sent', working: 'Working on it', need_reply: 'Need your reply', done: 'Done' }
export const TEAM_STATUS: Record<Status, string> = { new: 'New', working: 'Working on it', need_reply: 'Waiting on client', done: 'Done' }

/** What a reply of ours may leave the ticket as. "New" only ever comes from the client. */
export const TEAM_MOVES = ['working', 'need_reply', 'done'] as const
export type TeamMove = (typeof TEAM_MOVES)[number]
export const isTeamMove = (v: unknown): v is TeamMove => (TEAM_MOVES as readonly unknown[]).includes(v)

// ---------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------

export const MAX_BODY = 4000
/** Per sub-account in 24 hours: far above any real client, and a stop for a stuck button or a script. */
export const MAX_TICKETS_A_DAY = 10
export const MAX_MESSAGES_A_DAY = 60

/** A message as typed, tidied; or what's wrong with it. Photos alone are fine on a reply, not to start a ticket. */
export function checkBody(raw: unknown, o: { photos: number; starting: boolean }): { body: string } | { error: string } {
  const body = (typeof raw === 'string' ? raw : '').replace(/\r\n?/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim()
  if (!body && (o.starting || !o.photos)) return { error: 'Write your message first.' }
  if (body.length > MAX_BODY) return { error: `That’s ${body.length.toLocaleString('en-US')} characters; the most is ${MAX_BODY.toLocaleString('en-US')}. Send the rest as a reply on the same ticket.` }
  return { body }
}

/** The browser's own key for one press of Send, so a send tried twice is kept once. Null when it isn't one. */
export const requestKey = (raw: unknown): string | null => (typeof raw === 'string' && /^[\w-]{16,64}$/.test(raw) ? raw : null)

/** The ticket's first words, for a list. */
export function snippet(body: string, max = 120): string {
  const s = body.replace(/\s+/g, ' ').trim()
  return s.length <= max ? s : `${s.slice(0, max - 1).replace(/\s+\S*$/, '').trimEnd()}…`
}

// ---------------------------------------------------------------------------
// What each event does to a ticket
// ---------------------------------------------------------------------------

export type Standing = { status: Status; waitingSince: Date | null; doneAt: Date | null }

/** They wrote: they're waiting from now (or still since before), and a finished or answered ticket opens again. */
export function afterClientMessage(t: Standing, now: Date): Standing {
  return { status: t.status === 'working' ? 'working' : 'new', waitingSince: t.waitingSince ?? now, doneAt: null }
}

/** We answered them, and left it as `to`: nobody is waiting on us. */
export function afterTeamReply(to: TeamMove, now: Date): Standing {
  return { status: to, waitingSince: null, doneAt: to === 'done' ? now : null }
}

/** Moved without a word to them. Only "working" keeps the clock running: they still have no answer. */
export function afterMove(t: Standing, to: TeamMove, now: Date): Standing {
  return { status: to, waitingSince: to === 'working' ? t.waitingSince : null, doneAt: to === 'done' ? (t.doneAt ?? now) : null }
}

/** Waiting for an answer from us: what the menu counts. */
export const isWaiting = (t: { status: string; waitingSince: unknown }): boolean => t.status !== 'done' && !!t.waitingSince

/** The list's order: who has waited longest, then what we're working on, then what waits on them, then finished (newest first). */
export function byWait<T extends { status: string; waitingSince: string | null; updatedAt: string }>(list: T[]): T[] {
  const rank = (t: T) => (isWaiting(t) ? 0 : t.status === 'need_reply' ? 2 : t.status === 'done' ? 3 : 1)
  return [...list].sort((a, b) => {
    const r = rank(a) - rank(b)
    if (r) return r
    return rank(a) === 0 ? a.waitingSince!.localeCompare(b.waitingSince!) : b.updatedAt.localeCompare(a.updatedAt)
  })
}

/** "12 min", "3 hours", "2 days". */
export function waited(since: string | Date, now: number = Date.now()): string {
  const min = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60_000))
  if (min < 60) return `${Math.max(1, min)} min`
  const hours = Math.floor(min / 60)
  if (hours < 24) return hours === 1 ? '1 hour' : `${hours} hours`
  const days = Math.floor(hours / 24)
  return days === 1 ? '1 day' : `${days} days`
}

// ---------------------------------------------------------------------------
// Clocks
// ---------------------------------------------------------------------------

const TEAM_ZONE = 'America/New_York'

function clock(at: Date, timeZone: string): { weekend: boolean; hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(at)
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ''
  return { weekend: ['Sat', 'Sun'].includes(get('weekday')), hour: Number(get('hour')), minute: Number(get('minute')) }
}

const HOUR = 3_600_000
const BUSINESS_DAY_MS = 24 * HOUR

/** Time passed that wasn't a Saturday or Sunday in the team's zone, counted by the quarter hour. */
export function weekdayMs(from: Date, to: Date): number {
  const step = HOUR / 4
  let ms = 0
  for (let t = from.getTime(); t < to.getTime(); t += step) if (!clock(new Date(t), TEAM_ZONE).weekend) ms += Math.min(step, to.getTime() - t)
  return ms
}

/**
 * Time to remind Alex and Ethan: they've waited a full business day (a Friday 4 PM ticket is due Monday
 * 4 PM), it's a weekday between 9 AM and 6 PM Eastern, and this wait hasn't been reminded about yet.
 */
export function reminderDue(t: { status: string; waitingSince: Date | null; remindedAt: Date | null }, now: Date): boolean {
  if (!isWaiting(t) || !t.waitingSince) return false
  if (t.remindedAt && t.remindedAt >= t.waitingSince) return false
  const c = clock(now, TEAM_ZONE)
  if (c.weekend || c.hour < 9 || c.hour >= 18) return false
  // A ticket left for weeks (the Hub was down, say) is due without counting every hour of it.
  if (now.getTime() - t.waitingSince.getTime() > 7 * BUSINESS_DAY_MS) return true
  return weekdayMs(t.waitingSince, now) >= BUSINESS_DAY_MS
}

/** A client is texted between 8 AM and 8 PM where they are; a reply sent later waits for their morning. */
export function clientTextHours(now: Date, timeZone: string | null | undefined): boolean {
  let c: ReturnType<typeof clock>
  try {
    c = clock(now, timeZone || TEAM_ZONE)
  } catch {
    c = clock(now, TEAM_ZONE) // a time zone the sub-account has wrong
  }
  return c.hour >= 8 && c.hour < 20
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** Plain characters only, so a text stays one cheap SMS encoding. */
export const plainSms = (s: string): string =>
  s
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/\s+/g, ' ')
    .trim()

/** To Alex and Ethan, once per new ticket. */
export function newTicketText(t: { number: number; business: string; category: string; body: string; photos: number; link: string }): string {
  const photos = t.photos ? ` (${t.photos} ${t.photos === 1 ? 'photo' : 'photos'})` : ''
  return `Genisys: New support ticket #${t.number} from ${plainSms(t.business)}, ${categoryLabel(t.category)}: "${plainSms(snippet(t.body, 140))}"${photos} ${t.link}`
}

/** To Alex and Ethan, once per wait, all the overdue ones in one text. */
export function reminderText(list: { number: number; business: string; waitingSince: Date }[], o: { now: Date; link: string }): string {
  const one = (t: (typeof list)[number]) => `#${t.number} ${plainSms(t.business)} (${waited(t.waitingSince, o.now.getTime())})`
  const more = list.length - 5
  const names = list.slice(0, 5).map(one).join(', ')
  return `Genisys: ${list.length === 1 ? 'A support ticket has' : `${list.length} support tickets have`} waited over a business day for an answer: ${names}${more > 0 ? ` and ${more} more` : ''}. ${o.link}`
}

/** To the client when we answer. It never carries the answer itself: a shared phone shouldn't show it. */
export function replyText(t: { number: number; firstName: string; status: string; link: string }): string {
  const hi = plainSms(t.firstName)
  const what = t.status === 'need_reply' ? `we have a question about your support ticket #${t.number}` : t.status === 'done' ? `your support ticket #${t.number} is done` : `we answered your support ticket #${t.number}`
  return `${hi ? `Hi ${hi}, it's` : "It's"} Genisys: ${what}. Read it and write back here: ${t.link}`
}

export const replySubject = (t: { number: number; status: string }): string =>
  t.status === 'need_reply' ? `We have a question about your support ticket #${t.number}` : t.status === 'done' ? `Your support ticket #${t.number} is done` : `We answered your support ticket #${t.number}`

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** The email when we answer: our words, and the button to the ticket. An email written back doesn't reach the ticket, so it says so. */
export function replyEmail(t: { number: number; firstName: string; category: string; body: string; photos: number; link: string }): string {
  const words = t.body ? esc(t.body).replace(/\n/g, '<br>') : ''
  const photos = t.photos ? `<p style="margin:0 0 16px;color:#555">${t.photos === 1 ? 'There’s a photo' : `There are ${t.photos} photos`} with it on the ticket.</p>` : ''
  return `<!DOCTYPE html><html><body style="margin:0;padding:24px;background:#fff;font:15px/1.55 -apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#111"><div style="max-width:560px">
<p style="margin:0 0 16px">Hi ${esc(t.firstName || 'there')},</p>
<p style="margin:0 0 8px;color:#555">Here’s our answer on ticket #${t.number} (${esc(categoryLabel(t.category))}):</p>
${words ? `<div style="margin:0 0 16px;padding:12px 16px;border-left:3px solid #111;background:#f6f6f6">${words}</div>` : ''}${photos}
<p style="margin:0 0 20px"><a href="${esc(t.link)}" style="display:inline-block;padding:10px 18px;background:#111;color:#fff;text-decoration:none;border-radius:6px">Open the ticket</a></p>
<p style="margin:0;color:#555">To write back, open the ticket: a reply to this email won’t be added to it.</p>
<p style="margin:16px 0 0">Genisys</p>
</div></body></html>`
}

// ---------------------------------------------------------------------------
// The Changes Board
// ---------------------------------------------------------------------------

/** A Site Update ticket's card on Sites → Changes Board: its title is the first line, or as much as fits. */
export function boardSummary(body: string): string {
  const first = body.split('\n').map((l) => l.trim()).find(Boolean) ?? ''
  return snippet(first, 110) || 'Website change'
}
