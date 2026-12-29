/**
 * The follow-ups on an unpaid $297 invoice (Ethan, 2026-12-29): two the day after it went out (a text, then an email
 * that afternoon), and a last one the day after that, by both, with a date three days ahead to pay by or the account
 * is cancelled. Nobody is cancelled by the Hub: once that date passes the team is told who's left, and does it.
 *
 * Any reply holds the rest until a person has read it. Rules and words only, no Hub in here (./chase.ts sends).
 */
import { dayOf, longDay, price } from '../keep/plan'
import { periodLine, RENEWAL_CENTS, SPECIAL_MONTHS, type Report } from './plan'

const DAY = 86_400_000
/** Two on one day are never closer than this. */
const GAP = 3 * 3_600_000
/** Days between the last one and the date they have to pay by. */
export const PAY_WITHIN_DAYS = 3
export const LAST_STEP = 3
/** After the last one: the team has been told their date passed. */
export const TOLD = 4

const plusDays = (day: string, n: number) => new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY).toISOString().slice(0, 10)
const hourOf = (ms: number) => Number(new Date(ms).toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }))

/** Which follow-up is next and when: an Eastern day, and the hour it can go from. Null once all three are out. */
export function nextChase(o: { sentAt: Date; step: number; lastAt: Date | null }): { step: number; day: string; hour: number } | null {
  if (o.step <= 0 || !o.lastAt) return { step: 1, day: plusDays(dayOf(o.sentAt), 1), hour: 11 }
  if (o.step === 1) return { step: 2, day: dayOf(o.lastAt), hour: 16 }
  if (o.step === 2) return { step: 3, day: plusDays(dayOf(o.lastAt), 1), hour: 11 }
  return null
}

export function chaseDue(o: { sentAt: Date; step: number; lastAt: Date | null }, now: number): number | null {
  const next = nextChase(o)
  if (!next || (o.lastAt && now - o.lastAt.getTime() < GAP)) return null
  const today = dayOf(new Date(now))
  return today > next.day || (today === next.day && hourOf(now) >= next.hour) ? next.step : null
}

/** The day a last notice sent now gives them to pay by. */
export const payByFrom = (now: number): string => plusDays(dayOf(new Date(now)), PAY_WITHIN_DAYS)

// --- The words -----------------------------------------------------------------------------

export type Chase = { report: Report; dueOn: string; kind: string; today: string; payBy: string; pageUrl: string }
export type ChaseMessage = { text: string | null; subject: string | null; email: string | null }

const PRICE = price(RENEWAL_CENTS)
const plain = (s: string) => s.replace(/[’‘]/g, "'").replace(/[^\x20-\x7E\n]/g, '')
const payDay = (day: string) => `${new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })}, ${longDay(day).replace(/, \d{4}$/, '')}`

/** What they'd lose, in their own numbers. Leads aren't counted here: one can turn out to be a friend testing the form. */
function momentum(r: Report): string {
  if (r.google) return `You showed up on Google ${r.google.shown.toLocaleString('en-US')} times in 4 weeks`
  return r.pages.total > 1 ? `Your site has ${r.pages.total} pages live` : `${r.site.host} is live`
}

export function chaseMessage(step: number, o: Chase): ChaseMessage {
  const r = o.report
  const hi = `Hi ${r.firstName || 'there'}`
  const over = periodLine(o)
  if (step === 1)
    return {
      text: plain(`${hi}, it's Alex with Lead Genisys. Making sure you saw your New Year's special for ${r.business}: ${PRICE} covers your next ${SPECIAL_MONTHS} months of the website, SEO, business line and app.\n\n${momentum(r)}, and I don't want you to lose that momentum. Claim it here: ${o.pageUrl}\n\nAfter that it's ${PRICE} a month until you cancel. Questions? Just reply. Reply STOP to opt out.`),
      subject: null,
      email: null,
    }
  if (step === 2)
    return {
      text: null,
      subject: `Are we keeping ${r.business} going?`,
      email: `${hi},\n\nIt’s Alex with Lead Genisys. ${over}, and we haven’t received a payment to keep it going.\n\n${momentum(r)}, and I don’t want you to lose that momentum.\n\nThe New Year’s special is still open to you: ${PRICE} covers the next ${SPECIAL_MONTHS} months of your website, SEO, business line and app. After that it’s ${PRICE} a month until you cancel.\n\nSee everything we’ve done and pay here:\n${o.pageUrl}\n\nIf something is holding you back, reply and tell me. It comes straight to me.\n\nAlex\nLead Genisys`,
    }
  const stop = `If it isn't paid by ${payDay(o.payBy)}, we'll cancel your account, and your website, SEO and business line will stop.`
  return {
    text: plain(`${hi}, it's Alex with Lead Genisys. This is the last notice for ${r.business}. ${over}, and we haven't received your ${PRICE}. ${stop}\n\nWe don't want to lose the momentum. Pay ${PRICE} and you're covered for ${SPECIAL_MONTHS} months, then it's ${PRICE} a month until you cancel: ${o.pageUrl}\n\nNot continuing? Just reply and tell me. Reply STOP to opt out.`),
    subject: `Last notice: ${r.business} will be cancelled after ${longDay(o.payBy).replace(/, \d{4}$/, '')}`,
    email: `${hi},\n\nIt’s Alex with Lead Genisys. This is the last notice for ${r.business}.\n\n${over}, and we haven’t received your ${PRICE}. ${stop.replace(/'/g, '’')}\n\n${momentum(r)}, and we don’t want to lose the momentum. ${PRICE} covers your next ${SPECIAL_MONTHS} months, then it’s ${PRICE} a month until you cancel.\n\nPay here to keep everything running:\n${o.pageUrl}\n\nIf you don’t want to continue, just reply and tell me.\n\nAlex\nLead Genisys`,
  }
}
