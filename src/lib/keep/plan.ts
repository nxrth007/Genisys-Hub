/**
 * A client's private "keep your site" page: what it says and what a yes agrees to (/keep/<token>).
 * The database half is ./pages.ts. Pure, so tests can load it.
 *
 * Every number on the page is one the Hub can back up: the work log, Google's own figures, and customers
 * who really reached out (../hl/lead-plan.ts). A number that's missing or too small to mean anything is
 * left off; the page never says "none".
 */
import type { WinbackWork } from '../winback/plan'

/** The Growth plan, when Stripe has no monthly price for them. */
export const KEEP_PRICE_CENTS = 29_700
export const KEEP_TZ = 'America/New_York'

/** What the plan covers: Alex's own list (2026-12-21, winback/plan.ts PLAN_INCLUDES), one line each. */
export const KEEP_INCLUDES: readonly string[] = [
  'Your website, hosted and looked after',
  'New articles for your area every month',
  'Your Google and Bing listings',
  'A business line with texting, and a text back when you miss a call',
  'A website form and chat that reply to customers for you',
  'The Genisys OS app, with every lead in one place',
]

/** How to cancel, as the sign-up site's own terms put it (free.leadgenisys.com/terms-of-service, section 10). */
export const KEEP_CANCEL = 'You can cancel at any time. Email ethan@leadgenisys.com or text (603) 803-4828, and you won’t be charged again after that.'
export const KEEP_TERMS_URL = 'https://free.leadgenisys.com/terms-of-service'

export const price = (cents: number): string => `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`

/** "2027-01-04" in Eastern time. */
export const dayOf = (d: Date): string => new Intl.DateTimeFormat('en-CA', { timeZone: KEEP_TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)

/** A real calendar day written "2027-01-04", else null. */
export function readDay(s: unknown): string | null {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null
  const d = new Date(`${s}T12:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : s
}

/** "January 4, 2027" */
export const longDay = (day: string): string => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(`${day}T12:00:00Z`))

/** "December 24, 2026 at 2:14 PM Eastern" */
export const longMoment = (d: Date): string =>
  `${new Intl.DateTimeFormat('en-US', { timeZone: KEEP_TZ, month: 'long', day: 'numeric', year: 'numeric' }).format(d)} at ${new Intl.DateTimeFormat('en-US', { timeZone: KEEP_TZ, hour: 'numeric', minute: '2-digit' }).format(d)} Eastern`

export type KeepOffer = { business: string; amountCents: number; startsOn: string | null }

/** Free until a day that's still ahead, or the first payment starts it. */
export const startsLine = (o: KeepOffer, today: string): string =>
  o.startsOn && o.startsOn > today ? `It’s free until ${longDay(o.startsOn)}. The monthly price starts that day.` : 'The monthly price starts on the day you make your first payment.'

/** The words right above the button, in full. Changing one changes every new yes; old ones keep the text they saw. */
export function keepTerms(o: KeepOffer, today: string): string[] {
  return [
    `${o.business} pays Lead Genisys LLC ${price(o.amountCents)} a month for everything listed here.`,
    startsLine(o, today),
    'Pressing the button doesn’t charge you. We’ll send you a separate, secure link to pay.',
    `It renews every month until you cancel. ${KEEP_CANCEL}`,
    'Payments already made aren’t refunded.',
  ]
}

/** Exactly what a yes agrees to, kept with it word for word. */
export const agreementText = (o: KeepOffer, today: string): string =>
  [`${price(o.amountCents)} a month includes:`, ...KEEP_INCLUDES.map((i) => `- ${i}`), '', ...keepTerms(o, today)].join('\n')

export type KeepFigure = { figure: string; text: string }

const count = (n: number) => n.toLocaleString('en-US')

/** The big numbers, the ones that matter most to an owner first. */
export function keepFigures(w: WinbackWork, customers: number, showTraffic: boolean): KeepFigure[] {
  const out: KeepFigure[] = []
  if (customers > 0) out.push({ figure: count(customers), text: customers === 1 ? 'customer reached out' : 'customers reached out' })
  if (showTraffic) out.push({ figure: count(w.impressions), text: `times you came up on Google in the last 4 weeks${w.clicks > 0 ? `, and ${count(w.clicks)} ${w.clicks === 1 ? 'person' : 'people'} clicked` : ''}` })
  if (w.sitePages > 1) out.push({ figure: count(w.sitePages), text: 'pages on your website' })
  if (w.blogPosts > 0) out.push({ figure: count(w.blogPosts), text: w.blogPosts === 1 ? 'article written for your area' : 'articles written for your area' })
  return out
}

/** The rest of the work, one line each. */
export function keepWork(w: WinbackWork): string[] {
  const engines = [w.google && 'Google', w.bing && 'Bing'].filter(Boolean).join(' and ')
  return [
    w.servicePages && 'Rewrote your service pages and the titles people see on Google',
    w.serviceAreaNotes && 'Gave each town you serve its own local details',
    engines && `Sent your site to ${engines}`,
    w.gbpLinked && 'Linked your Google Business Profile to the site',
    w.fasterPages && 'Made your pages load faster',
  ].filter((x): x is string => !!x)
}

const HOW: Record<string, string> = { form: 'Website form', chat: 'Website chat', booking: 'Booked online', call: 'Called', sms: 'Texted', email: 'Emailed' }
export const howTheyCame = (source: string | null): string => HOW[source ?? ''] ?? 'Reached out'

/** What the client typed as their name: at least a first and a last name's worth of letters. */
export function readName(s: unknown): string | null {
  const name = typeof s === 'string' ? s.replace(/\s+/g, ' ').trim().slice(0, 120) : ''
  return /\p{L}{2,}/u.test(name) ? name : null
}

export type KeepStatus = { key: 'yes' | 'no' | 'opened' | 'new'; text: string }

export function keepStatus(p: { answer: string | null; opens: number }): KeepStatus {
  if (p.answer === 'yes') return { key: 'yes', text: 'Said yes' }
  if (p.answer === 'no') return { key: 'no', text: 'Said no' }
  return p.opens > 0 ? { key: 'opened', text: 'Opened' } : { key: 'new', text: 'Not opened' }
}

/** Whose page "Make the missing pages" makes: a site of ours that's live, on a trial or with a payment that failed. */
export function wantsKeepPage(c: { siteUrl: string | null; archived: boolean; lifecycle: string; billing: string | null }): boolean {
  return !!c.siteUrl?.trim() && !c.archived && !['churned', 'denied'].includes(c.lifecycle) && ['trialing', 'problem'].includes(c.billing ?? '')
}

/** The price and free-until day a new page starts with, from their Stripe plan. */
export function offerFrom(s: { status: string; amountCents: number | null; currency: string; interval: string | null; intervalCount: number; trialEnd: string | null; periodEnd: string | null } | null): { amountCents: number; startsOn: string | null } {
  const monthly = !!s?.amountCents && s.currency.toLowerCase() === 'usd' && s.interval === 'month' && s.intervalCount === 1
  const until = s?.status === 'trialing' ? (s.trialEnd ?? s.periodEnd) : null
  return { amountCents: monthly && s?.amountCents ? s.amountCents : KEEP_PRICE_CENTS, startsOn: until ? dayOf(new Date(until)) : null }
}
