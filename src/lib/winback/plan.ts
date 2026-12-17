/**
 * Win-back (Alex, 2026-12-17): every trial-end $297 charge so far has declined
 * card-side (insufficient funds, expired cards), and the only thing that
 * happened was a team alert nobody acts on. So when the trial-end conversion
 * invoice fails, the Hub runs a three-message recovery sequence — Alex's own
 * wording, a line of real SEO proof for that client, and a $150/month
 * two-month case-study offer — over SMS (the Lead Genisys GHL line) and email.
 *
 *   1  15–30 min after the failure, inside the send window: SMS + email
 *   2  24 h after message 1 went: email
 *   3  72 h after message 2 went: SMS + email
 *
 * Follow-ups anchor on the real send time of the message before, so one that
 * waited overnight never compresses the gap. Everything sends through the
 * gate in decideSend: kill switch, master switch, dry run, stop signals,
 * Alex's approval, the 9 AM–7 PM Eastern window, one SMS per client per day.
 *
 * This file is the rules and the words, with no Hub in it
 * (tests/winback-plan.test.mjs loads it). src/lib/winback/engine.ts enrolls
 * and stops campaigns, proof.ts reads the SEO facts, dispatch.ts sends.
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

// --- The sequence ------------------------------------------------------------

/** Message 1 goes this long after the failure (then waits for the window). */
export const STEP1_DELAY_MS = 20 * 60_000
/** Message 2 follows 24 h after message 1 went; message 3, 72 h after message 2. */
export const STEP_GAP_MS: Record<2 | 3, number> = { 2: 24 * 3600_000, 3: 72 * 3600_000 }
/** Which channels each step uses. */
export const STEP_CHANNELS: Record<1 | 2 | 3, Array<'sms' | 'email'>> = { 1: ['sms', 'email'], 2: ['email'], 3: ['sms', 'email'] }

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

// --- The SEO proof -------------------------------------------------------------

/** The facts about a client's SEO the messages may cite (src/lib/winback/proof.ts reads them). */
export type WinbackSeoProof = {
  /** "acmeroofing.com" — the live site's domain, when there is one. */
  domain: string | null
  /** Up to 3 top queries by impressions (impressions > 0), from the latest GSC snapshot. */
  topQueries: string[]
  pagesWithImpressions: number
  totalImpressions: number
  totalClicks: number
  priorImpressions: number | null
  /** Live posts/pages the engine or the team built (SeoPost status "live"). */
  builtPages: number
  /** SEO work entries in the service ledger (kind "seo"). */
  seoLedgerEntries: number
  foundationInstalled: boolean
}

export type ProofRender = { tier: 1 | 2 | 3; line: string }

const quoteList = (qs: string[]) => qs.map((q) => `"${q}"`).join(qs.length === 3 ? ', ' : ' and ').replace(/, ("[^"]+")$/, ' and $1')

/**
 * The proof line, by tier: 1 real Google Search Console visibility, 2 pages
 * built, 3 a live site. Null means there is nothing true to say (no site at
 * all): don't enroll, flag it for a person. Never an empty token, a zero, or
 * a date.
 */
export function renderProofLine(p: WinbackSeoProof): ProofRender | null {
  if (p.topQueries.length > 0) {
    const pages = p.pagesWithImpressions > 0 ? `, and ${p.pagesWithImpressions} of your ${p.pagesWithImpressions === 1 ? 'page is' : 'pages are'} getting impressions` : ''
    const gain = p.priorImpressions !== null && p.priorImpressions > 0 && p.totalImpressions > p.priorImpressions ? ', with impressions up on the month before' : ''
    return { tier: 1, line: `So far your site is showing up on Google for ${quoteList(p.topQueries.slice(0, 3))}${pages}${gain}.` }
  }
  if (p.builtPages > 0 && p.domain) {
    const foundation = p.foundationInstalled ? ', with the technical SEO foundation in place' : ''
    return { tier: 2, line: `So far we've built out ${p.builtPages} ${p.builtPages === 1 ? 'page' : 'pages'} on ${p.domain} targeting your services and service areas${foundation}.` }
  }
  if (p.domain && (p.seoLedgerEntries > 0 || p.foundationInstalled)) {
    return { tier: 2, line: `So far we've set up the technical SEO foundation on ${p.domain} and are building out your service pages.` }
  }
  if (p.domain) {
    return { tier: 3, line: `Your custom site is live at ${p.domain}, and we're building out its local search presence in your service area.` }
  }
  return null
}

// --- The messages ---------------------------------------------------------------

export const SEJ_URL = 'https://www.searchenginejournal.com/seo/how-long-seo-takes/'
/** The offer: $297 − $147 = $150/month for two months (a 50% coupon would give $148.50). */
export const OFFER_AMOUNT_OFF_CENTS = 14_700
export const OFFER_MONTHS = 2
export const OFFER_PROMO_EXPIRES_DAYS = 7
/** Appended to SMS only when the Hub setting winback.smsOptOut is on (Alex's call). */
export const SMS_OPTOUT_LINE = 'Reply STOP to opt out'

const SIGN_OFF = 'Alex\nLead Genisys'

export type WinbackCopyInput = {
  name: string | null
  business: string | null
  /** From renderProofLine. */
  proofLine: string
  /** The campaign's public offer redirect; steps 2 and 3 need it. */
  offerUrl: string | null
  smsOptOut?: boolean
}

export type WinbackCopy = { subject: string | null; body: string }

/**
 * The words of each message. Steps 1 and 3 are Alex's wording kept intact
 * (the proof slots in after the first sentence); step 2 is the draft for his
 * review. No dates, no call offers, no lead or ranking promises.
 */
export function winbackMessage(step: 1 | 2 | 3, channel: 'sms' | 'email', o: WinbackCopyInput): WinbackCopy {
  const first = firstName(o.name) || 'there'
  const business = o.business?.trim() || 'your business'
  const offer = o.offerUrl ?? '[offer link]'
  if (step === 1) {
    const sms = `Hey ${first}, your site has a lot of potential. ${o.proofLine} I'd like to do a case study on your brand. There's not much competition in your area for the search terms we're indexing for.`
    if (channel === 'sms') return { subject: null, body: o.smsOptOut ? `${sms} ${SMS_OPTOUT_LINE}` : sms }
    return {
      subject: `A case study on ${business}`,
      body: [`Hey ${first},`, `Your site has a lot of potential. ${o.proofLine}`, `I'd like to do a case study on your brand. There's not much competition in your area for the search terms we're indexing for.`, SIGN_OFF].join('\n\n'),
    }
  }
  if (step === 2) {
    const core = `I'd still like to feature ${business} as a case study. For case-study partners we're offering half off for the next two months, $150/month. This isn't something we offer to anyone else; it covers our working costs while we keep indexing your pages.`
    if (channel === 'sms') {
      const sms = `Hey ${first}, ${core} ${o.proofLine} Here's why SEO takes a few months to compound: ${SEJ_URL} You can lock in $150/month here: ${offer}`
      return { subject: null, body: o.smsOptOut ? `${sms} ${SMS_OPTOUT_LINE}` : sms }
    }
    return {
      subject: '$150/month for the next two months',
      body: [`Hey ${first},`, core, o.proofLine, `Here's why SEO takes a few months to compound: ${SEJ_URL}`, `You can lock in $150/month here: ${offer}`, SIGN_OFF].join('\n\n'),
    }
  }
  const closer = `It would be a shame to lose all this progress — building an online presence is a necessary and crucial part of building a business nowadays.`
  if (channel === 'sms') {
    const sms = `Hey ${first}, ${o.proofLine} ${closer} The $150/month case-study rate is still open here: ${offer}`
    return { subject: null, body: o.smsOptOut ? `${sms} ${SMS_OPTOUT_LINE}` : sms }
  }
  return {
    subject: 'The progress on your site',
    body: [`Hey ${first},`, `${o.proofLine} ${closer}`, `The $150/month case-study rate is still open here: ${offer}`, SIGN_OFF].join('\n\n'),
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
  step: number
  channel: 'sms' | 'email'
  /** Steps 2–3 promise $150/month: the discount must be applied in Stripe first. */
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
  | { action: 'hold'; reason: 'awaiting_approval' | 'offer_not_applied' | 'broken_render' }
  | { action: 'block'; reason: string }

/** Every rule between a due message and a client's phone, in order. Evaluated right before every send. */
export function decideSend(g: SendGate): SendDecision {
  if (g.killEnv) return { action: 'block', reason: 'kill_env' }
  if (g.killDb) return { action: 'block', reason: 'kill_db' }
  if (!g.enabled) return { action: 'block', reason: 'disabled' }
  if (g.campaignStatus !== 'active') return { action: 'block', reason: `campaign ${g.campaignStatus}` }
  if (g.stopSignal) return { action: 'block', reason: g.stopSignal }
  if (brokenRender(g.renderedBody)) return { action: 'hold', reason: 'broken_render' }
  if (g.step >= 2 && !g.offerApplied) return { action: 'hold', reason: 'offer_not_applied' }
  if (!inSendWindow(g.now)) return { action: 'defer', reason: 'outside_window' }
  if (g.channel === 'sms' && g.smsSentToday) return { action: 'defer', reason: 'sms_daily_cap' }
  if (g.dryRun) return { action: 'dry_run' }
  if (!g.campaignApproved && !g.messageApproved) return { action: 'hold', reason: 'awaiting_approval' }
  return { action: 'send' }
}

/** At most this many real sends per scheduler tick, across all campaigns. */
export const SENDS_PER_TICK = 5
