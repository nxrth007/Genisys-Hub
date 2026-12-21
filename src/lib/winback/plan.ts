/**
 * Win-back (Alex, 2026-12-17; one message since 2026-12-21): when the trial-end
 * $297 charge declines, the Hub sends ONE message: who we are, what we've done
 * for them (their site, the SEO work log, what Google already shows), and
 * $150/month for two months with Stripe's own payment link. Email when we have
 * their address (from alex@, the inbox their onboarding emails came from), else
 * a text from the Lead Genisys GHL line. About 20 minutes after the failure,
 * inside the 9 AM–7 PM Eastern window.
 *
 * Everything sends through the gate in decideSend: kill switch, master switch,
 * dry run, stop signals, a churned client (their site redirects), the offer
 * already applied in Stripe, Alex's approval.
 *
 * This file is the rules and the words, with no Hub in it
 * (tests/winback-plan.test.mjs loads it). src/lib/winback/engine.ts enrolls
 * and stops campaigns, proof.ts reads the work done, dispatch.ts sends.
 */
import { firstName } from '../gbp-plan'

// --- The send window ---------------------------------------------------------

export const WINBACK_TZ = 'America/New_York'
/** Messages go out 9:00 AM to 7:00 PM Eastern (clients have no timezone field; Eastern is the default). */
export const SEND_START_HOUR = 9
export const SEND_END_HOUR = 19

function hourIn(tz: string, at: number): number {
  return Number(new Date(at).toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }))
}

export function inSendWindow(now: number = Date.now()): boolean {
  const h = hourIn(WINBACK_TZ, now)
  return h >= SEND_START_HOUR && h < SEND_END_HOUR
}

/**
 * When a message due at `dueMs` may actually go: `dueMs` itself inside the
 * window, else the next morning (stepped in 5-minute increments so daylight
 * saving never trips the math; a failure at 2 AM sends at ~9:00 AM).
 */
export function nextSendTime(dueMs: number): number {
  if (inSendWindow(dueMs)) return dueMs
  const STEP = 5 * 60_000
  let t = dueMs
  for (let i = 0; i < 400; i++) {
    t += STEP
    if (inSendWindow(t)) return t
  }
  return t // unreachable: 400 steps cover well over a day
}

// --- The message timing ---------------------------------------------------------

/** The one message goes this long after the failure (then waits for the window). */
export const MESSAGE_DELAY_MS = 20 * 60_000

/** One message per client: email when we have their address (room for the work list, from the inbox their onboarding emails came from), else a text. */
export function winbackChannel(hasEmail: boolean, hasPhone: boolean): 'email' | 'sms' | null {
  if (hasEmail) return 'email'
  if (hasPhone) return 'sms'
  return null
}

// --- Which failures qualify ----------------------------------------------------

export type FailedInvoiceFacts = {
  livemode: boolean
  /** Stripe's billing_reason: the conversion invoice is "subscription_cycle". */
  billingReason: string | null
  /** The subscription's trial end (ms), null when it never trialed. */
  trialEndMs: number | null
  /** The invoice's period_start (ms) when known: the conversion invoice starts at trial end. */
  periodStartMs: number | null
  /** When the payment failed (ms). */
  failedAtMs: number
}

/**
 * Only the trial-end conversion invoice starts a campaign: a mid-life renewal
 * failure, a test-mode event, or a subscription that never trialed does not.
 */
export function qualifyTrialConversionFailure(f: FailedInvoiceFacts): { ok: true } | { ok: false; reason: string } {
  if (!f.livemode) return { ok: false, reason: 'test mode' }
  if (f.billingReason !== 'subscription_cycle') return { ok: false, reason: `billing_reason ${f.billingReason ?? 'unknown'} (not a cycle invoice)` }
  if (f.trialEndMs === null) return { ok: false, reason: 'the subscription never had a trial' }
  if (f.periodStartMs !== null) {
    if (Math.abs(f.periodStartMs - f.trialEndMs) > 48 * 3600_000) return { ok: false, reason: 'a later renewal, not the trial-end conversion' }
  } else if (f.failedAtMs - f.trialEndMs > 35 * 86_400_000) {
    return { ok: false, reason: 'failed long after the trial ended; not the conversion invoice' }
  }
  return { ok: true }
}

// --- What we've done for them ---------------------------------------------------

/**
 * The work a win-back message may list, for one client: their site, the SEO
 * work log (ServiceLedgerEntry kind "seo": hand-written posts, page rewrites,
 * Google and Bing submissions), and what Google already shows. proof.ts reads
 * it; the message only ever says what is in here.
 */
export type WinbackWork = {
  /** "acmeroofing.com" — the site we built, when there is one. */
  domain: string | null
  /** Blog posts published on the live site (the work log's "N blog posts published", or the engine's live posts, whichever is more). */
  blogPosts: number
  /** Service pages + the titles and descriptions Google shows were rewritten. */
  servicePages: boolean
  /** Each service-area page got its own local notes. */
  serviceAreaNotes: boolean
  /** Sitemap submitted to Google Search Console. */
  google: boolean
  /** Added to Bing Webmaster Tools. */
  bing: boolean
  /** The Google Business Profile is linked from the site. */
  gbpLinked: boolean
  /** Images shrunk so pages load faster. */
  fasterPages: boolean
  /** Up to 2 searches Google already shows the site for (impressions > 0), from the latest Search Console snapshot. */
  topQueries: string[]
  totalImpressions: number
}

export const EMPTY_WORK: WinbackWork = {
  domain: null,
  blogPosts: 0,
  servicePages: false,
  serviceAreaNotes: false,
  google: false,
  bing: false,
  gbpLinked: false,
  fasterPages: false,
  topQueries: [],
  totalImpressions: 0,
}

/** The work log's SEO rows, read into facts. Posts counted only when the row says they were published. */
export function workFromLog(rows: Array<{ title: string; detail: string | null }>): Omit<WinbackWork, 'domain' | 'topQueries' | 'totalImpressions'> {
  const w = { blogPosts: 0, servicePages: false, serviceAreaNotes: false, google: false, bing: false, gbpLinked: false, fasterPages: false }
  for (const r of rows) {
    const t = r.title ?? ''
    const d = r.detail ?? ''
    const posts = d.match(/\b(\d+) blog posts? published\b/i)
    if (posts) w.blogPosts += Number(posts[1])
    if (/service page content|search titles/i.test(t)) w.servicePages = true
    if (/service-area page/i.test(t)) w.serviceAreaNotes = true
    if (/sitemap submitted to google/i.test(t)) w.google = true
    if (/bing webmaster/i.test(t)) w.bing = true
    if (/google business profile|google profile link/i.test(t)) w.gbpLinked = true
    if (/load faster|oversized images/i.test(t)) w.fasterPages = true
  }
  return w
}

/** 1 Google already shows the site, 2 SEO work done, 3 only the site; null: no site, nothing true to say (a person takes it). */
export function workTier(w: WinbackWork): 1 | 2 | 3 | null {
  if (!w.domain) return null
  if (w.totalImpressions > 0 && w.topQueries.length > 0) return 1
  if (w.blogPosts > 0 || w.servicePages || w.serviceAreaNotes || w.google || w.bing || w.gbpLinked || w.fasterPages) return 2
  return 3
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const quoted = (qs: string[]) => qs.map((q) => `"${q}"`).join(' and ')

function searchEngines(w: WinbackWork): string | null {
  if (w.google && w.bing) return 'Google and Bing'
  if (w.google) return 'Google'
  if (w.bing) return 'Bing'
  return null
}

/** The email's list, one line per thing done, in the order a contractor cares about. */
export function workList(w: WinbackWork): string[] {
  if (!w.domain) return []
  const out = [`Built your website, ${w.domain}`]
  if (w.blogPosts > 0) out.push(`Wrote and published ${plural(w.blogPosts, 'blog post', 'blog posts')} aimed at searches in your service area`)
  if (w.servicePages) out.push('Rewrote your service pages and the titles Google shows in search results')
  if (w.serviceAreaNotes) out.push('Added local details to each of your service-area pages')
  if (w.gbpLinked) out.push('Linked your Google Business Profile to the site')
  if (w.fasterPages) out.push('Made your pages load faster')
  const engines = searchEngines(w)
  if (engines) out.push(`Submitted your site to ${engines} so ${engines.includes(' and ') ? 'they index' : 'it indexes'} it`)
  if (w.totalImpressions > 0 && w.topQueries.length > 0) out.push(`Google has already shown your site ${plural(w.totalImpressions, 'time', 'times')} in search, for things like ${quoted(w.topQueries.slice(0, 2))}`)
  return out
}

/** The text's version: the three biggest things, in one sentence. */
function workClause(w: WinbackWork): string {
  const parts = [`built ${w.domain}`]
  if (w.blogPosts > 0) parts.push(`published ${plural(w.blogPosts, 'blog post', 'blog posts')} for local searches`)
  else if (w.servicePages) parts.push('rewrote your service pages for Google')
  const engines = searchEngines(w)
  if (engines) parts.push(`submitted it to ${engines}`)
  return parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')}${parts.length > 2 ? ',' : ''} and ${parts[parts.length - 1]}`
}

// --- The message ---------------------------------------------------------------

/** The offer: $297 − $147 = $150/month for two months (a 50% coupon would give $148.50). */
export const OFFER_AMOUNT_OFF_CENTS = 14_700
export const OFFER_MONTHS = 2
/** Appended to SMS only when the Hub setting winback.smsOptOut is on (Alex's call). */
export const SMS_OPTOUT_LINE = 'Reply STOP to opt out'

const SIGN_OFF = 'Alex\nLead Genisys'

export type WinbackCopyInput = {
  name: string | null
  business: string | null
  work: WinbackWork
  /** Stripe's own payment page for the open invoice (invoice.stripe.com): it reads $150 once the offer is applied. */
  payUrl: string | null
  /** What the failed charge was for, e.g. 29700. */
  amountDueCents: number | null
  smsOptOut?: boolean
}

export type WinbackCopy = { subject: string | null; body: string }

const dollars = (cents: number) => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`

/**
 * The one win-back message (Alex, 2026-12-21: "one concise message ... including
 * what we've done for them"). It says who we are and that they signed up with
 * us, lists the real work, and makes the $150/month offer with Stripe's own
 * payment link. No dates, no call offers, no lead or ranking promises.
 */
export function winbackMessage(channel: 'sms' | 'email', o: WinbackCopyInput): WinbackCopy {
  const first = firstName(o.name) || 'there'
  const business = o.business?.trim() || 'your business'
  const pay = o.payUrl ?? '[pay link]'
  const payment = o.amountDueCents && o.amountDueCents > 0 ? `the ${dollars(o.amountDueCents)} payment` : 'the first payment'
  const offer = `$${(29_700 - OFFER_AMOUNT_OFF_CENTS) / 100}/month for the next two months`
  if (channel === 'sms') {
    const sms = `Hey ${first}, it's Alex from Lead Genisys. Your trial ended and ${payment} for ${business} didn't go through. So far we've ${workClause(o.work)}. I'd hate for you to lose that progress, so if you want to keep going I can do ${offer}: ${pay}`
    return { subject: null, body: o.smsOptOut ? `${sms} ${SMS_OPTOUT_LINE}` : sms }
  }
  return {
    subject: 'Your website with Lead Genisys',
    body: [
      `Hey ${first},`,
      `It's Alex from Lead Genisys. Your trial ended and ${payment} for ${business} didn't go through, so here's what we've done for you so far:`,
      workList(o.work).map((l) => `- ${l}`).join('\n'),
      `SEO builds up over a few months, and I'd hate for you to lose this progress. If you want to keep going, I can do ${offer}. You can pay here: ${pay}`,
      `If you'd rather not continue, just reply and let me know.`,
      SIGN_OFF,
    ].join('\n\n'),
  }
}

/** A render that must never reach a client: an unfilled token, a null, a zero metric. */
export function brokenRender(body: string | null | undefined): boolean {
  if (!body || !body.trim()) return true
  return /\[[a-z _-]+\]|\bnull\b|\bundefined\b|\bNaN\b|\b0 (clicks|impressions|pages|queries)\b|""/i.test(body)
}

// --- Stop signals ----------------------------------------------------------------

const OPTOUT_WORDS = new Set(['stop', 'unsubscribe', 'cancel', 'end', 'quit', 'stopall', 'stop all'])

/** An inbound text that means "never contact me again" (any reply at all stops the sequence anyway). */
export function isOptOut(text: string | null | undefined): boolean {
  const t = (text ?? '').trim().toLowerCase().replace(/[.!,]+$/, '')
  return OPTOUT_WORDS.has(t) || t.startsWith('stop ')
}

// --- The send gate -----------------------------------------------------------------

export type SendGate = {
  killEnv: boolean
  killDb: boolean
  /** WINBACK_ENABLED=true: the master switch. */
  enabled: boolean
  /** WINBACK_DRY_RUN anything but "false": log, never send. */
  dryRun: boolean
  campaignStatus: string
  campaignApproved: boolean
  messageApproved: boolean
  /** Why the campaign must stop (they paid, canceled, replied, opted out), or null. */
  stopSignal: string | null
  /** The client is churned in the Hub: their site redirects to our sign-up page, so "we built your site" would be a lie until they're un-churned. */
  clientChurned: boolean
  channel: 'sms' | 'email'
  /** The message promises $150/month: the discount must be applied in Stripe first. */
  offerApplied: boolean
  renderedBody: string | null
  /** An SMS already went to this client in the last 24 h. */
  smsSentToday: boolean
  now: number
}

export type SendDecision =
  | { action: 'send' }
  | { action: 'dry_run' }
  | { action: 'defer'; reason: 'outside_window' | 'sms_daily_cap' }
  | { action: 'hold'; reason: 'awaiting_approval' | 'offer_not_applied' | 'broken_render' | 'client_churned' }
  | { action: 'block'; reason: string }

/** Every rule between a due message and a client, in order. Evaluated right before every send. */
export function decideSend(g: SendGate): SendDecision {
  if (g.killEnv) return { action: 'block', reason: 'kill_env' }
  if (g.killDb) return { action: 'block', reason: 'kill_db' }
  if (!g.enabled) return { action: 'block', reason: 'disabled' }
  if (g.campaignStatus !== 'active') return { action: 'block', reason: `campaign ${g.campaignStatus}` }
  if (g.stopSignal) return { action: 'block', reason: g.stopSignal }
  if (brokenRender(g.renderedBody)) return { action: 'hold', reason: 'broken_render' }
  if (g.clientChurned) return { action: 'hold', reason: 'client_churned' }
  if (!inSendWindow(g.now)) return { action: 'defer', reason: 'outside_window' }
  if (g.channel === 'sms' && g.smsSentToday) return { action: 'defer', reason: 'sms_daily_cap' }
  if (g.dryRun) return { action: 'dry_run' }
  if (!g.campaignApproved && !g.messageApproved) return { action: 'hold', reason: 'awaiting_approval' }
  if (!g.offerApplied) return { action: 'hold', reason: 'offer_not_applied' }
  return { action: 'send' }
}

/** At most this many real sends per scheduler tick, across all campaigns. */
export const SENDS_PER_TICK = 5
