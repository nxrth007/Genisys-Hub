/**
 * Text Alex and Ethan when someone starts paying on Tagada, and welcome the ones who signed up at
 * free.leadgenisys.com (the free trial, or December 2026's $1 month): the same welcome text and email as a Whop sign-up. A look
 * every five minutes at the newest subscriptions; each is announced once, for good (the same claims
 * as Whop's, by subscription id).
 */
import { freeTrialText } from '@/lib/card-hold-plan'
import { hubLink } from '@/lib/hub-alerts'
import { sendWelcomeEmail } from '@/lib/onboarding-emails'
import { markTrackerStep } from '@/lib/onboarding-tracker'
import { signupPhoneKey } from '@/lib/signup-nudge-plan'
import { rememberSignedUp, welcomeNewMember, WHOP_RUN } from '@/lib/stripe-signup-alerts'
import { TagadaUnavailable } from '@/lib/tagada'
import { tagadaMembers } from '@/lib/tagada-signup'
import { isTagadaSignup, nextChargeWorry, TAGADA_MONTHLY_PRICE, tagadaPaidText, type TagadaMember } from '@/lib/tagada-signup-plan'
import { textTeam } from '@/lib/team-sms'
import { findStart } from '@/lib/whop-signup'
import { claimWhopSignup } from '@/lib/whop-signup-alerts'
import { signupSessionId } from '@/lib/whop-signup-plan'

const EVERY_MS = 5 * 60_000
/** A subscription first seen later than this is old news (the Hub was down, or its key was). */
const NEWS_MS = 2 * 24 * 60 * 60_000
/** Someone who pressed the button on free.leadgenisys.com this recently is that sign-up, whatever Tagada calls it. */
const START_MS = 24 * 60 * 60_000
const STARTED = new Set(['trialing', 'active'])

let lastRun = 0
let inFlight = false

export async function maybeAlertTagadaPayments(now: number = Date.now()): Promise<number> {
  // The scheduler also runs under `next dev`; only the live Hub texts anyone.
  if (process.env.NODE_ENV !== 'production') return 0
  if (inFlight || now - lastRun < EVERY_MS) return 0
  lastRun = now
  inFlight = true
  try {
    const fresh = (await tagadaMembers({ fresh: true })).filter((m) => STARTED.has(m.status) && (!m.startedAt || now - Date.parse(m.startedAt) <= NEWS_MS))
    let announced = 0
    for (const m of fresh.reverse()) if (await announceTagadaPayment(m, now)) announced++
    return announced
  } catch (err) {
    if (!(err instanceof TagadaUnavailable)) throw err
    console.warn(`[tagada] couldn't look for new payments: ${err.message}`)
    return 0
  } finally {
    inFlight = false
  }
}

/** Tell the team, once. True when this call did. */
export async function announceTagadaPayment(found: TagadaMember, now: number = Date.now()): Promise<boolean> {
  if (!(await claimWhopSignup(found.id, 'poll'))) return false
  let m = found
  let welcomeMissed: string | null = null
  // What they typed on the page, for what the checkout didn't pass on.
  const start = found.email ? await findStart(found.email).catch(() => null) : null
  const signup = isTagadaSignup(found) || (!!start && (found.planId === null || found.planId === TAGADA_MONTHLY_PRICE) && now - Date.parse(start.at) <= START_MS)
  if (signup) {
    m = { ...found, name: found.name ?? start?.name ?? null, phone: found.phone ?? start?.phone ?? null }
    await rememberSignedUp({ customerId: m.email ? `${WHOP_RUN}${m.email}` : null, phone: signupPhoneKey(m.phone) }).catch((err) => console.error('[tagada] signed-up record:', err))
    const welcome = await welcomeNewMember({ phone: m.phone, name: m.name, signedUpAt: m.startedAt, now })
    if (!welcome.sent) welcomeMissed = welcome.why
    const mail = await sendWelcomeEmail({ customerId: m.id, email: m.email, name: m.name, sessionId: m.free && m.signupId ? signupSessionId(m.signupId) : null, trialEnd: m.periodEnd, paidTrial: !m.free, now })
    if (!mail.sent) console.warn(`[tagada] ${m.id}: no welcome email: ${mail.why}`)
    const tracked = await markTrackerStep('signup', { emails: [m.email], name: m.name, business: null }, { addIfMissing: true })
    if (!tracked.ok) console.warn(`[tagada] tracker: ${tracked.detail}`)
  }
  const link = hubLink('/payments')
  const text = m.free ? freeTrialText({ name: m.name, email: m.email, nextCharge: m.periodEnd, worry: nextChargeWorry(m), cardUnknown: !!m.cardUnknown, welcomeMissed, link }) : tagadaPaidText(m, { welcomeMissed, link, signup })
  const sent = await textTeam(text, 'Tagada payment')
  console.log(`[tagada] ${m.id}: announced; texted ${sent.filter((s) => s.ok).map((s) => s.name).join(', ') || 'nobody'}`)
  return true
}
