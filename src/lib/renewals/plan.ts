/**
 * The $297 invoices (Alex, 2026-12-28): Stripe closed our account, so nobody's plan renews by itself any more.
 * On the day a client's 30 days end, or their paid month does, they get one email and one text with what we've
 * done for them, what Google shows, what comes next, and a link to pay on Whop. Whop then bills every month.
 *
 * Everyone not yet written to gets the New Year's special (Alex, 2026-12-28; it replaced a $200 a month offer that
 * never went out): $297 at checkout covers 3 months, then it's $297 a month. With the early switch on they can hear
 * before their 30 days end, and the 3 months start when those do. Clients whose last payment on Whop failed, and
 * whose site is still up, are asked back the same way.
 *
 * This file is the rules and the words, with no Hub in it (tests/renewals-plan.test.mjs loads it). ./store.ts
 * keeps the list, ./report.ts gathers what we've done, ./email.ts draws the email, ./send.ts sends.
 *
 * Every number is one the Hub can back up. One that's missing or too small to mean anything is left out, and
 * nothing here promises leads or rankings.
 */
import { digits10 } from '../gbp-plan'
import { dayOf, longDay, price } from '../keep/plan'

/** "Lead Genisys Website Services" on Whop, hidden: $297 the day they pay, then every month. */
export const RENEWAL_PLAN = 'plan_tiY8yK8cfk0SG'
export const RENEWAL_CENTS = 29_700
/** The New Year's special: one month's price covers this many. */
export const SPECIAL_MONTHS = 3
const SPECIAL_DAYS = 90

/** Whether a row's invoice is the special. The first four went out before it, with no offer on them. */
export const isSpecial = (r: { offerCents: number | null; sendingAt: Date | null }): boolean => r.offerCents !== null || !r.sendingAt
/** One that went out at the plain price and is waiting to go again as the special (./send.ts offerSpecial). */
export const isAgain = (r: { offerCents: number | null; sendingAt: Date | null }): boolean => r.offerCents !== null && !r.sendingAt
/** Days between paying and the first $297 after the special: the 3 months, and what's left of the days they already have. */
export function coverDays(r: { dueOn: string; kind: string }, today: string): number {
  const start = startsOn(r, today)
  return SPECIAL_DAYS + (start ? Math.round((Date.parse(start) - Date.parse(today)) / 86_400_000) : 0)
}
/** The day their 30 days or paid month end, when that's still ahead, else null. */
export const startsOn = (r: { dueOn: string; kind: string }, today: string): string | null => (r.kind !== 'lapsed' && r.dueOn > today ? r.dueOn : null)
/** Stripe closed the account this day: a trial that ended on or after it was never charged. */
export const STRIPE_CLOSED = '2026-12-22'

/** Whop's checkout with their email already in it. */
export function whopCheckout(planId: string, email: string | null): string {
  const url = new URL(`https://whop.com/checkout/${planId}`)
  if (email) url.searchParams.set('email', email)
  return url.toString()
}

// --- When ----------------------------------------------------------------------

export type StripeDates = { status: string; trialEnd: string | null; periodEnd: string | null; created: string | null }

/** The Eastern day their invoice goes out, and whether it's their 30 days ending or a paid month. Null: no date to go by. */
export function dueOf(s: StripeDates): { dueOn: string; kind: 'trial' | 'renewal' } | null {
  const day = (iso: string | null) => (iso && Number.isFinite(Date.parse(iso)) ? dayOf(new Date(iso)) : null)
  const trial = day(s.trialEnd)
  const period = day(s.periodEnd)
  if (s.status === 'trialing') return trial || period ? { dueOn: (trial ?? period)!, kind: 'trial' } : null
  // Not charged at the end of their 30 days: the card was declined, or Stripe had closed the account.
  if (trial && (['past_due', 'unpaid'].includes(s.status) || trial >= STRIPE_CLOSED)) return { dueOn: trial, kind: 'trial' }
  return period ? { dueOn: period, kind: 'renewal' } : null
}

// --- Who -----------------------------------------------------------------------

export type RenewalFacts = {
  kind: string
  decision: string | null
  paid: boolean
  /** They saved a card for the day their 30 days end. */
  saved: boolean
  sent: boolean
  stripeStatus: string
  stripePaused: boolean
  stripeEnding: boolean
  amountCents: number | null
  email: string | null
  phone: string | null
  client: { left: boolean; siteUrl: string | null } | null
  /** Their memberships' statuses elsewhere, by every email we have for them. */
  whop: string[]
  tagada: string[]
  /** Another of this client's Stripe subscriptions was already invoiced or paid. */
  invoicedTwice: boolean
  /** Something they wrote lately that a person should read first. */
  flag: string | null
}

export type RenewalState = 'paid' | 'saved' | 'sent' | 'ready' | 'check' | 'skipped' | 'no'
export type Judged = { state: RenewalState; why: string | null }

/** scheduled: the card is saved and Whop charges it on a day still ahead. */
export const PAYING = new Set(['active', 'trialing', 'completed', 'scheduled'])

/** Whether their invoice may go: ready, needs a person's yes (check), or can't (no). A person's skip or send beats a check, never a no. */
export function judge(f: RenewalFacts): Judged {
  if (f.paid) return { state: 'paid', why: null }
  if (f.saved) return { state: 'saved', why: null }
  if (f.sent) return { state: 'sent', why: null }
  if (f.decision === 'skip') return { state: 'skipped', why: null }
  const no = whyNot(f)
  if (no) return { state: 'no', why: no }
  const check = f.decision === 'send' ? null : whyCheck(f)
  return check ? { state: 'check', why: check } : { state: 'ready', why: null }
}

function whyNot(f: RenewalFacts): string | null {
  if (f.whop.some((s) => PAYING.has(s))) return 'Already paying on Whop'
  if (f.tagada.some((s) => PAYING.has(s))) return 'Already paying on Tagada'
  if (!f.client) return 'No client in the Hub with this email, so no site or work to show'
  if (f.client.left) return 'They left (churned or archived)'
  if (!f.client.siteUrl?.trim()) return 'Their site isn’t live yet'
  if (f.invoicedTwice) return 'Already invoiced on their other Stripe plan'
  if (f.amountCents !== RENEWAL_CENTS) return `They pay ${f.amountCents ? price(f.amountCents) : 'a custom price'}, not the $297 plan`
  if (!f.email && !digits10(f.phone)) return 'No email or phone number'
  return null
}

function whyCheck(f: RenewalFacts): string | null {
  if (f.flag) return f.flag
  if (['canceled', 'incomplete_expired'].includes(f.stripeStatus)) return 'Their Stripe plan was cancelled'
  if (f.stripeEnding) return 'Set to cancel in Stripe'
  if (f.stripePaused) return 'Paused in Stripe'
  if (f.kind !== 'lapsed' && f.whop.some((s) => ['past_due', 'unresolved'].includes(s))) return 'Also has an unpaid plan on Whop'
  if (['past_due', 'unpaid'].includes(f.stripeStatus)) return 'Their card was declined before Stripe closed'
  return null
}

/** Words in a client's own message that mean a person should read it before billing them. */
const SECOND_THOUGHTS = /\b(cancel\w*|refund\w*|unsubscribe|not interested|(?:do not|don['’]?t|dont) (?:charge|bill|contact|(?:want|need) (?:it|this|your|any|(?:the|a) (?:service|website|site|subscription|plan)|to (?:pay|continue|keep|do this|be (?:charged|billed))))|stop (?:charging|billing|texting|calling|contacting)|scam\w*|lawyer|attorney|charge ?back|dispute|remove me|no longer|not (?:going to|gonna) (?:pay|continue)|report(?:ing)? you)\b/i

/** Their reply without our own email under it, whose footer says "unsubscribe" and "cancel anytime". */
export const ownWords = (s: string): string =>
  s
    .split(/\bOn (?=[^\n]{0,60}\d)[\s\S]{5,250}?\bwrote:|-{2,}\s*Original Message|\n\s*From: |If you no longer wish to receive/i)[0]
    .split('\n')
    .filter((l) => !l.trim().startsWith('>'))
    .join('\n')

export function secondThoughts(text: string | null | undefined): string | null {
  const t = (text ?? '').replace(/\s+/g, ' ').trim()
  const at = t.search(SECOND_THOUGHTS)
  if (at < 0) return null
  const from = Math.max(0, at - 60)
  return `${from ? '…' : ''}${t.slice(from, at + 100).trim()}${t.length > at + 100 ? '…' : ''}`
}

// --- What Google shows ------------------------------------------------------------

/** [query, page, clicks, impressions, average position], as the SEO sweep keeps them. */
export type SearchPair = readonly [query: string, page: string, clicks: number, impressions: number, position: number]
export type Search = { query: string; position: number; impressions: number; clicks: number }

const SMALL = new Set('a an and the of in for near me to my on at with is how much does do best top cheap local company companies service services contractor contractors'.split(' '))
/** Things people look up that aren't a job for them: town rules, dumps, reading. */
const NOT_A_JOB = /\b(permits?|rules?|laws?|codes?|hours|transfer station|landfill|recycling|bulk|blog|types?|ideas|diy|vs|free|jobs|salary|reviews?|20\d\d)\b/
const words = (s: string) => s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1)
const stem = (w: string) => w.replace(/(?:ing|ers?|ies|es|s|y)$/, '')

/**
 * The searches worth showing them: about work or a town their own pages are about, seen a few times, on Google's
 * first two pages. A search for some other business's name isn't in their page addresses, so it stays out.
 */
export function goodSearches(pairs: readonly SearchPair[]): Search[] {
  const known = new Set(pairs.flatMap((p) => words(p[1])).map(stem))
  const by = new Map<string, { i: number; c: number; pos: number }>()
  for (const [q, , c, i, pos] of pairs) {
    const query = q.replace(/[+\s]+/g, ' ').trim().toLowerCase()
    const had = by.get(query) ?? { i: 0, c: 0, pos: 0 }
    by.set(query, { i: had.i + i, c: had.c + c, pos: had.pos + pos * i })
  }
  return [...by]
    .map(([query, v]) => ({ query, impressions: v.i, clicks: v.c, position: v.i ? v.pos / v.i : 99 }))
    .filter((s) => {
      if (s.impressions < 3 || s.position > 20 || s.query.length > 60 || /[":]|https?|\.(?:com|org|net)\b/.test(s.query) || NOT_A_JOB.test(s.query)) return false
      const w = words(s.query).filter((x) => !SMALL.has(x) && !/^\d+$/.test(x))
      return w.length >= 2 && w.every((x) => known.has(stem(x)))
    })
    .sort((a, b) => b.impressions - a.impressions || a.position - b.position)
}

/** For the table: first page first. One lone search says less than none, so it takes two. */
export const topSearches = (all: readonly Search[], n = 5): Search[] => {
  if (all.length < 2) return []
  const first = all.filter((s) => s.position <= 10.5)
  return [...first, ...all.filter((s) => s.position > 10.5)].slice(0, n)
}
export const spot = (position: number): string => (position <= 10.5 ? `Page 1, spot ${Math.max(1, Math.round(position))}` : 'Page 2')

// --- The work, in plain words --------------------------------------------------------

export type LogRow = { title: string; detail: string | null; occurredAt: string }
export type WorkLine = { text: string; on: string }

/** What a work-log entry means to an owner. First match wins; one that matches nothing isn't shown. */
const WORK: { is: RegExp; text: string }[] = [
  { is: /load faster|oversized images/i, text: 'Made your pages load faster' },
  { is: /bing webmaster/i, text: 'Added your site to Bing and sent it your list of pages' },
  { is: /submitted to google/i, text: 'Sent Google the full list of your pages' },
  { is: /google business profile|google profile link/i, text: 'Linked your Google Business Profile to your site' },
  { is: /match(?:es)? the searches|match what people search/i, text: 'Matched your page titles and wording to what customers type into Google' },
  { is: /search titles|page titles|title and description/i, text: 'Rewrote the titles and descriptions people see on Google' },
  { is: /links? to (?:four|every|each)|town pages to each other|more guides/i, text: 'Linked your pages together so Google can find every one' },
  { is: /service-area page|local notes|town page|city page|county pages?|own city|\bpages? opens? with\b/i, text: 'Wrote real local details into your town pages' },
  { is: /service page|fuller .*pages?|\bpage leads with\b/i, text: 'Rewrote your service pages with more detail' },
  { is: /sitemap tells|structured data/i, text: 'Set up the behind-the-scenes details Google reads' },
]

/** "SEO: add Devine, Lytle, Castroville and Hondo service-area pages" → "Devine, Lytle, Castroville and Hondo". */
function newTowns(title: string): string | null {
  const m = title.match(/^(?:SEO[^:]*:\s*)?add(?:ed)? ([A-Z][\w.'’-]*(?:[ ,]+(?:and )?[A-Z][\w.'’-]*)*) service[- ]area pages?$/)
  return m ? m[1] : null
}

/** The work log as a list, newest first, each kind of work once with the last day we did it. */
export function workLines(rows: readonly LogRow[]): WorkLine[] {
  const last = new Map<string, string>()
  for (const r of rows) {
    if (/\bblog posts?\b|^SEO round \d/i.test(r.title)) continue
    const towns = newTowns(r.title)
    const text = towns ? `Added new town pages: ${towns}` : WORK.find((w) => w.is.test(r.title))?.text
    if (text && (last.get(text) ?? '') < r.occurredAt) last.set(text, r.occurredAt)
  }
  return [...last].map(([text, on]) => ({ text, on: dayOf(new Date(on)) })).sort((a, b) => b.on.localeCompare(a.on))
}

/** Every article address in the log with the day it went up, newest first, each once. */
export function articleLinks(rows: readonly LogRow[]): { url: string; on: string }[] {
  const out = new Map<string, string>()
  for (const r of rows) {
    // Only the published ones: the same detail can also list posts that are no longer live.
    const published = (r.detail ?? '').split(' · ').filter((x) => /\bblog posts? published\b/i.test(x)).join(' ')
    for (const m of published.matchAll(/https?:\/\/[^\s,·]+\/blog\/[^\s,·]+/g)) if (!out.has(m[0])) out.set(m[0], dayOf(new Date(r.occurredAt)))
  }
  return [...out].map(([url, on]) => ({ url, on })).sort((a, b) => b.on.localeCompare(a.on))
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: '’', lt: '<', gt: '>', nbsp: ' ', '#39': '’', '#x27': '’' }

/** An article's own headline out of its page, or null when the page has none of its own. */
export function headline(html: string): string | null {
  const raw = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? null
  const text = raw?.replace(/<[^>]+>/g, ' ').replace(/&([a-z]+|#x?\w+);/gi, (_, e: string) => ENTITIES[e.toLowerCase()] ?? ' ').replace(/\s+/g, ' ').replace(/ (?=[,.;:?!])/g, '').trim()
  return text && text.length >= 8 && text.length <= 140 && !/not found|404|error/i.test(text) ? text : null
}

// --- The report ------------------------------------------------------------------------

export type Report = {
  v: 1
  business: string
  firstName: string
  site: { href: string; host: string }
  /** The last 28 days on Google, or null when there's too little to say. */
  google: { shown: number; before: number | null; clicks: number; to: string } | null
  searches: Search[]
  /** Pages on the site, and how many Google has. */
  pages: { total: number; indexed: number | null }
  articles: { title: string; url: string; on: string }[]
  work: WorkLine[]
  /** Customers who really reached out, first names only. */
  customers: { count: number; latest: { name: string; how: string; on: string }[] }
  gbpLinked: boolean
  next: { title: string; text: string }[]
  /** What their Genisys OS does for them, only the parts that are switched on. Not on reports from before the offer. */
  os?: OsFacts | null
}

export type OsFacts = {
  /** "(855) 609-0482", when calls to it ring them. */
  number: string | null
  /** A missed call gets a text back. */
  missed: boolean
  /** Website form and chat messages get an answer by themselves. */
  replies: boolean
  /** Texting is waiting on the phone carriers. */
  waiting: boolean
  login: boolean
}

const n = (x: number) => x.toLocaleString('en-US')
const many = (x: number, one: string, more: string) => `${n(x)} ${x === 1 ? one : more}`
const list = (xs: string[]) => (xs.length < 2 ? (xs[0] ?? '') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`)

/** What we do next month, from where their site stands today. Only things the plan covers; no promised results. */
export function gamePlan(r: Pick<Report, 'searches' | 'pages' | 'gbpLinked'>, all: readonly Search[]): Report['next'] {
  const close = all.length < 2 ? [] : all.filter((s) => s.position > 3.5).slice(0, 3)
  const missing = r.pages.indexed !== null && r.pages.total > 0 ? r.pages.total - r.pages.indexed : 0
  return [
    close.length
      ? { title: 'Push the searches you’re closest on', text: `You already show up for ${list(close.map((s) => `“${s.query}”`))}. We’ll keep improving those pages to move them higher.` }
      : { title: 'Get your pages into more searches', text: 'We’ll keep working on your service and town pages so they match what customers near you type into Google.' },
    { title: 'Write new articles for your area', text: 'More answers to the questions your customers ask, published on your site.' },
    ...(missing > 0 && (r.pages.indexed ?? 0) > 0 ? [{ title: 'Get the rest of your pages on Google', text: `Google has ${n(r.pages.indexed!)} of your ${n(r.pages.total)} pages so far. We’ll keep working on the other ${n(missing)}.` }] : []),
    ...(r.gbpLinked ? [] : [{ title: 'Tie in your Google Business Profile', text: 'If you have one, or want one, we’ll link it to your site so customers find both.' }]),
  ]
}

/** Fewer than this in 4 weeks reads as nothing working, so Google's numbers stay out. */
export const MIN_SHOWN = 100
/** Fewer visitors than this aren't worth a line of their own. */
export const MIN_CLICKS = 3

export function googleNumbers(s: { totals: { impressions: number; clicks: number }; prior: { impressions: number } | null; range: { end: string } } | null): Report['google'] {
  if (!s || s.totals.impressions < MIN_SHOWN) return null
  const before = Math.round(s.prior?.impressions ?? 0)
  return { shown: Math.round(s.totals.impressions), before: before > 0 && before < s.totals.impressions ? before : null, clicks: s.totals.clicks >= MIN_CLICKS ? Math.round(s.totals.clicks) : 0, to: s.range.end }
}

const NO_NAME = /^(?:no|none|n\/?a|idk|tbd|don['’]?t (?:know|have (?:one|a name|any))|not (?:yet|sure))\.?$/i
/** What to call the business: some typed "No" or "Don't have one" on the form. */
export const businessName = (names: (string | null | undefined)[], host: string): string => names.map((x) => (x ?? '').replace(/\s+/g, ' ').trim()).find((x) => x && !NO_NAME.test(x)) ?? host

export type Figure = { figure: string; text: string }

/** The big numbers, what matters most to an owner first. */
export function figures(r: Report): Figure[] {
  const out: Figure[] = []
  if (r.customers.count > 0) out.push({ figure: n(r.customers.count), text: r.customers.count === 1 ? 'customer reached out' : 'customers reached out' })
  if (r.google) {
    out.push({ figure: n(r.google.shown), text: `times you showed up on Google in 4 weeks${r.google.before !== null ? `, up from ${n(r.google.before)}` : ''}` })
    if (r.google.clicks > 0) out.push({ figure: n(r.google.clicks), text: r.google.clicks === 1 ? 'visitor from Google' : 'visitors from Google' })
  }
  if (r.pages.total > 1) out.push({ figure: n(r.pages.total), text: 'pages on your website' })
  if (r.articles.length) out.push({ figure: n(r.articles.length), text: r.articles.length === 1 ? 'article written for you' : 'articles written for you' })
  return out
}

// --- The words -----------------------------------------------------------------------------

export type Invoice = { report: Report; dueOn: string; kind: string; today: string; special: boolean; again?: boolean; pageUrl: string; payUrl: string }
type When = Pick<Invoice, 'dueOn' | 'today' | 'kind'>

/** "ends today" / "ended on December 24" */
const ended = (o: Pick<Invoice, 'dueOn' | 'today'>) => (o.dueOn === o.today ? 'ends today' : o.dueOn > o.today ? `ends on ${shortDay(o.dueOn)}` : `ended on ${shortDay(o.dueOn)}`)
/** "December 24" */
export const shortDay = (day: string) => longDay(day).replace(/, \d{4}$/, '')

export const periodLine = (o: When): string => (o.kind === 'lapsed' ? 'Your last payment didn’t go through' : `Your ${o.kind === 'renewal' ? 'paid month' : '30-day trial'} ${ended(o)}`)

const PRICE = price(RENEWAL_CENTS)
const THEN = `After that it’s ${PRICE} a month until you cancel.`
/** Said to someone who already has the plain invoice. */
export const againLine = `I recently sent you a ${PRICE} invoice for 1 month. I’ve got a better deal for you, so use this one instead: same price, but now it covers ${SPECIAL_MONTHS} months.`
export const subjectOf = (o: Pick<Invoice, 'report' | 'special' | 'again'>): string => (o.again ? `${o.report.business}: your ${PRICE} now covers ${SPECIAL_MONTHS} months` : o.special ? `${o.report.business}: your results so far, and ${SPECIAL_MONTHS} months for the price of 1` : `${o.report.business}: what we’ve done so far, and your ${PRICE} invoice`)

/** Why they have to do something this time. True whatever Stripe does next: it says how to renew, not what won't happen. */
export function whyPayHere(o: When & { special: boolean }): string {
  if (!o.special) return 'We’ve moved our billing to Whop, so your plan doesn’t renew by itself this time. To keep everything running, pay here once and it renews on its own each month.'
  const covers = `Pay ${PRICE} here and you’re covered for ${SPECIAL_MONTHS} months.`
  if (o.kind === 'lapsed') return `Your website is still up. ${covers} ${THEN} This takes the place of your old ${PRICE} plan.`
  const start = startsOn(o, o.today)
  return `We’ve moved our billing to a new company, Whop, so the card you gave us at sign-up doesn’t carry over. ${covers} ${start ? `They start when your ${o.kind === 'renewal' ? 'paid month' : '30 days'} end${o.kind === 'renewal' ? 's' : ''} on ${shortDay(start)}, so you lose nothing by paying now. ` : ''}${THEN}`
}
export const cancelLine = (special: boolean): string => `It’s ${special ? `${PRICE} for ${SPECIAL_MONTHS} months, then ` : ''}${PRICE} a month${special ? ',' : ''} and you can cancel anytime: just reply, or text (603) 803-4828.`
export const payLabel = (special: boolean): string => (special ? `Pay ${PRICE} for ${SPECIAL_MONTHS} months` : `Pay ${PRICE} and keep it going`)

/** The invoice's lines: label, amount. The last one is what they pay today. */
export function invoiceLines(special: boolean): [string, string][] {
  const two = (c: number) => `$${(c / 100).toFixed(2)}`
  if (!special) return [['Website, SEO and Genisys OS', '1 month'], ['Total', two(RENEWAL_CENTS)]]
  return [
    [`Website, SEO and Genisys OS, ${SPECIAL_MONTHS} months`, two(RENEWAL_CENTS * SPECIAL_MONTHS)],
    ['New Year’s special', `-${two(RENEWAL_CENTS * (SPECIAL_MONTHS - 1))}`],
    ['Total today', two(RENEWAL_CENTS)],
  ]
}

/** What the special gets them, said once near the top. */
export const dealLine = `New Year’s special: pay ${PRICE} and you’re covered for ${SPECIAL_MONTHS} months. That’s your website, your SEO, your business line and the app that catches your leads, all for what one month normally costs. It saves you ${price(RENEWAL_CENTS * (SPECIAL_MONTHS - 1))}, and one good job can pay for all of it.`

/** The answer to "I expected leads by now", before it's asked. Google's words: developers.google.com/search/docs/fundamentals/seo-starter-guide. */
export const WHY_KEEP_GOING: readonly { title: string; text: string }[] = [
  { title: 'Getting seen comes first, then the calls', text: 'Google has to find your pages, learn to trust them, then move them up. Google’s own guide says some changes can take several months to show in search.' },
  { title: 'It builds on itself', text: 'Every page, article and fix adds to the ones before it, so each month starts from a better place than the last.' },
  { title: 'Stopping undoes it', text: 'If the plan stops, your site comes down and the progress on Google goes with it. Starting over later means earning much of it again.' },
  { title: 'What we can promise', text: 'Nobody honest can promise you a number of calls. We can promise the work keeps getting done every month, and that you’ll see your real numbers.' },
]

/** What Genisys OS does for them, plainest first. Only what is switched on for this client. */
export function osLines(os: OsFacts | null | undefined): string[] {
  if (!os) return []
  return [
    'Every call, text and website message in one app, on your phone or computer, so no lead gets lost',
    ...(os.number ? [`Your own business line, ${os.number}, that rings your phone`] : []),
    ...(os.missed ? ['Miss a call on a job and the customer gets a text back right away, before they try the next company'] : []),
    ...(os.replies ? ['Someone fills out your website form or starts a chat, and they get an answer right away while you get an alert'] : []),
    ...(os.waiting ? ['Automatic texting is waiting on the phone carriers’ approval, and it turns on by itself after that'] : []),
    os.login ? 'Sign in any time at os.leadgenisys.com/login' : 'Want your login? Reply and I’ll send it over',
  ]
}

const plain = (s: string) => s.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[^\x20-\x7E\n]/g, '')

/** The text: what we've done in their own numbers, then the link. Plain characters, so it stays cheap and arrives whole. */
export function invoiceText(o: Invoice): string {
  const r = o.report
  const done: string[] = []
  if (r.customers.count > 0) done.push(`${many(r.customers.count, 'customer', 'customers')} reached out`)
  if (r.google) done.push(`you showed up on Google ${many(r.google.shown, 'time', 'times')} in the last 4 weeks`)
  const built = [r.pages.total > 1 ? many(r.pages.total, 'page', 'pages') : '', r.articles.length ? many(r.articles.length, 'article', 'articles') : ''].filter(Boolean)
  if (built.length) done.push(`your site has ${list(built)} live`)
  const so = done.length ? `So far: ${list(done)}.` : `${r.site.host} is live.`
  if (o.special) {
    const state = o.again
      ? againLine
      : o.kind === 'lapsed'
        ? `Your last payment for ${r.business} didn’t go through, but your site is still up.`
        : `Your ${o.kind === 'renewal' ? 'paid month' : '30-day trial'} for ${r.business} ${ended(o)}. Your site is still up. We switched payment companies, so the card you gave us at sign-up didn’t carry over.`
    return plain(
      [
        `Hi ${r.firstName || 'there'}, it's Alex with Lead Genisys. ${state} ${so}`,
        `New Year's special: pay ${PRICE} and you're covered for ${SPECIAL_MONTHS} months. That's the website, SEO, business line and Genisys OS app, ${SPECIAL_MONTHS} months for the price of 1.`,
        `See everything we've done and claim it: ${o.pageUrl}`,
        `${THEN} Questions? Just reply. Reply STOP to opt out.`,
      ].join('\n\n'),
    )
  }
  return plain(
    [
      `Hi ${r.firstName || 'there'}, it's Alex with Lead Genisys. Your ${o.kind === 'renewal' ? 'paid month' : '30-day trial'} for ${r.business} ${ended(o)}. ${so}`,
      `Here's everything we've done, our plan for next month, and your $297 invoice to keep it going: ${o.pageUrl}`,
      `It's monthly, cancel anytime. Questions? Just reply. Reply STOP to opt out.`,
    ].join('\n\n'),
  )
}
