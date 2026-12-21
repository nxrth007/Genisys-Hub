/**
 * Win-back (Alex, 2026-12-17; one message since 2026-12-21): when the trial-end
 * $297 charge declines, the Hub sends ONE message: who we are, what we've done
 * for them (their site, the SEO work log, what Google already shows), and
 * $150/month for two months with Stripe's own payment link. Email when we have
 * their address (from alex@, the inbox their onboarding emails came from), else
 * a text from the Lead Genisys GHL line. Google's own numbers (impressions,
 * visitors, the month before) come from the SEO "All sites" sweep when it's
 * recent. About 20 minutes after the failure,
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
 * Google and Bing submissions), and Google's own numbers from the SEO "All
 * sites" sweep. proof.ts reads it; the message only ever says what is in here.
 */
export type WinbackWork = {
  /** "acmeroofing.com" — the site we built, when there is one. */
  domain: string | null
  /** Pages the site's sitemap lists (the latest index sweep, else the work log's "sitemap.xml (N pages)"), or 0 when unknown. */
  sitePages: number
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
  /** Google Search Console, the last 28 days (a recent sweep only; 0 when stale or missing). */
  impressions: number
  /** The same for the 28 days before, or null when unknown. */
  priorImpressions: number | null
  /** Clicks from Google search to the site in the last 28 days. */
  clicks: number
}

export const EMPTY_WORK: WinbackWork = {
  domain: null,
  sitePages: 0,
  blogPosts: 0,
  servicePages: false,
  serviceAreaNotes: false,
  google: false,
  bing: false,
  gbpLinked: false,
  fasterPages: false,
  impressions: 0,
  priorImpressions: null,
  clicks: 0,
}

/** Fewer impressions than this, and no visitor, reads as nothing working: the Google line stays out (Dillons had 2 in its first week). */
export const MIN_IMPRESSIONS_TO_SHOW = 50

/** Whether Google's numbers are worth quoting. */
export const trafficWorthShowing = (w: WinbackWork) => w.impressions > 0 && (w.impressions >= MIN_IMPRESSIONS_TO_SHOW || w.clicks > 0)

/** Google's numbers older than this read as "last month" no longer: the message leaves them out. */
export const SEARCH_FRESH_DAYS = 21

/** The work log's SEO rows, read into facts. Posts counted only when the row says they were published. */
export function workFromLog(rows: Array<{ title: string; detail: string | null }>): Pick<WinbackWork, 'sitePages' | 'blogPosts' | 'servicePages' | 'serviceAreaNotes' | 'google' | 'bing' | 'gbpLinked' | 'fasterPages'> {
  const w = { sitePages: 0, blogPosts: 0, servicePages: false, serviceAreaNotes: false, google: false, bing: false, gbpLinked: false, fasterPages: false }
  for (const r of rows) {
    const t = r.title ?? ''
    const d = r.detail ?? ''
    const posts = d.match(/\b(\d+) blog posts? published\b/i)
    if (posts) w.blogPosts += Number(posts[1])
    if (/service page content|search titles/i.test(t)) w.servicePages = true
    if (/service-area page/i.test(t)) w.serviceAreaNotes = true
    if (/sitemap submitted to google/i.test(t)) {
      w.google = true
      // "https://acme.com/sitemap.xml (30 pages)": sites only grow, so the largest count is the latest.
      const pages = d.match(/sitemap\.xml \((\d+) pages?\)/i)
      if (pages) w.sitePages = Math.max(w.sitePages, Number(pages[1]))
    }
    if (/bing webmaster/i.test(t)) w.bing = true
    if (/google business profile|google profile link/i.test(t)) w.gbpLinked = true
    if (/load faster|oversized images/i.test(t)) w.fasterPages = true
  }
  return w
}

/** 1 Google already shows the site, 2 SEO work done, 3 only the site; null: no site, nothing true to say (a person takes it). */
export function workTier(w: WinbackWork): 1 | 2 | 3 | null {
  if (!w.domain) return null
  if (trafficWorthShowing(w)) return 1
  if (w.blogPosts > 0 || w.servicePages || w.serviceAreaNotes || w.google || w.bing || w.gbpLinked || w.fasterPages) return 2
  return 3
}

const n = (x: number) => x.toLocaleString('en-US')
const plural = (x: number, one: string, many: string) => `${n(x)} ${x === 1 ? one : many}`

function searchEngines(w: WinbackWork): string | null {
  if (w.google && w.bing) return 'Google and Bing'
  if (w.google) return 'Google'
  if (w.bing) return 'Bing'
  return null
}

/** " with 38 pages, including 9 articles written for your area" (the parts we know), after "<domain> is live". */
function siteDetail(w: WinbackWork): string {
  // A sitemap count from before the posts went up would undercount: then just the articles.
  const pages = w.sitePages > 0 && w.sitePages >= w.blogPosts ? ` with ${plural(w.sitePages, 'page', 'pages')}` : ''
  const articles = w.blogPosts > 0 ? `${pages ? ', including' : ', with'} ${plural(w.blogPosts, 'article', 'articles')} written for your area` : ''
  return `${pages}${articles}`
}

/** "Google showed it 3,978 times last month (up from 204) and sent 16 visitors to your site", or null when there's nothing real to say. */
function trafficLine(w: WinbackWork): string | null {
  if (!trafficWorthShowing(w)) return null
  const before = w.priorImpressions === null || w.priorImpressions >= w.impressions ? '' : ` (up from ${n(w.priorImpressions)})`
  const visits = w.clicks > 0 ? ` and sent ${plural(w.clicks, 'visitor', 'visitors')} to your site` : ''
  return `Google showed it ${plural(w.impressions, 'time', 'times')} last month${before}${visits}`
}

/** The email's list: what's already working, then what we did. */
export function workList(w: WinbackWork): string[] {
  if (!w.domain) return []
  const out = [`Your website, ${w.domain}, is live${siteDetail(w)}`]
  const traffic = trafficLine(w)
  if (traffic) out.push(traffic)
  if (w.servicePages) out.push('We rewrote your service pages and the titles Google shows in search results')
  if (w.serviceAreaNotes) out.push('Each of your service-area pages has its own local details')
  if (w.gbpLinked) out.push('Your Google Business Profile is linked to the site')
  if (w.fasterPages) out.push('We made your pages load faster')
  const engines = searchEngines(w)
  if (engines) out.push(`Your site is submitted to ${engines}`)
  return out
}

// --- The message ---------------------------------------------------------------

/** The offer: $297 − $147 = $150/month for two months (a 50% coupon would give $148.50). */
export const OFFER_AMOUNT_OFF_CENTS = 14_700
export const OFFER_MONTHS = 2
/** Appended to SMS only when the Hub setting winback.smsOptOut is on (Alex's call). */
export const SMS_OPTOUT_LINE = 'Reply STOP to opt out'

const SIGN_OFF = 'Alex\nLead Genisys'

/** What the plan includes besides the site (Alex's own list, 2026-12-21). */
const PLAN_INCLUDES = 'hosting, new SEO articles for your area every month, your Google and Bing listings, a business line with texting and missed-call text-back, a website form and chat that reply to customers automatically, and the Genisys OS app to see every lead in one place'

export type WinbackCopyInput = {
  name: string | null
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
 * what we've done for them", in the voice of his recovery text to Fadi). Who we
 * are, what's already working (Google's real numbers when there are any), what
 * the plan covers, and $150/month for two months with Stripe's own payment link.
 * No free month, no dates, no call offers, no lead or ranking promises.
 */
export function winbackMessage(channel: 'sms' | 'email', o: WinbackCopyInput): WinbackCopy {
  const first = firstName(o.name) || 'there'
  const pay = o.payUrl ?? '[pay link]'
  const payment = o.amountDueCents && o.amountDueCents > 0 ? `the ${dollars(o.amountDueCents)} payment` : 'the first payment'
  const offer = `$${(29_700 - OFFER_AMOUNT_OFF_CENTS) / 100}/month for the next two months`
  const opening = `this is Alex with Lead Genisys. Your trial ended and ${payment} didn't go through`
  if (channel === 'sms') {
    const traffic = trafficLine(o.work)
    const working = `${o.work.domain} is live${siteDetail(o.work)}${traffic ? `, and ${traffic}` : ''}`
    const sms = `Hi ${first}, ${opening}, but a lot is already working: ${working}. SEO takes time to build, and I'd hate to lose this momentum, so if you want to keep going I can do ${offer}: ${pay}`
    return { subject: null, body: o.smsOptOut ? `${sms} ${SMS_OPTOUT_LINE}` : sms }
  }
  return {
    subject: 'Your website with Lead Genisys',
    body: [
      `Hi ${first},`,
      `It's Alex with Lead Genisys. Your trial ended and ${payment} didn't go through, but I want you to see how much is already working:`,
      workList(o.work).map((l) => `- ${l}`).join('\n'),
      `Your plan also covers ${PLAN_INCLUDES}. For all we do each month, we're honestly undercutting ourselves.`,
      `SEO takes time to build, but we're confident that as it does, you'll start seeing leads. I'd hate to lose this momentum, so if you want to keep going, I can do ${offer}. You can pay here: ${pay}`,
      `If you have any questions, just reply here.`,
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
