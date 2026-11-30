import { prisma } from '@/lib/prisma'
import { sendSmsToPhone } from '@/lib/ghl'
import { hubAlert, hubLink } from '@/lib/hub-alerts'
import { recordJourney, setJourneyStage } from '@/lib/client-journey'
import { markTrackerStep } from '@/lib/onboarding-tracker'
import { textTeam } from '@/lib/team-sms'
import { planSignupWelcome } from '@/lib/signup-welcome-plan'
import { checkoutMember, claimStripeSignup, noteStripeStatus, recentCheckoutSessions, rememberMember, stripeCustomer, StripeUnavailable } from '@/lib/stripe-onboarding'
import { shortDate, signupIsLate, signupMoment, signupsFromSessions, stripeSignupText, type StripeNews } from '@/lib/stripe-onboarding-plan'

/**
 * Telling the team about a new Stripe trial, whichever door it comes through,
 * and welcoming the person who signed up.
 *
 * The person gets their text first (Alex, 2026-11-30): thanks for signing up,
 * we're looking forward to onboarding you, and the onboarding form's link for
 * coming back later (src/lib/signup-welcome-plan.ts). It goes from Lead
 * Genisys's GHL line to the phone they typed on the signup page, once per
 * checkout like the team's text; when it can't go, the team's text says why.
 *
 * The webhook (/api/webhooks/stripe) hears about a checkout seconds after it
 * completes. When Stripe can't get through, it retries on its own schedule,
 * hours and then a day apart: from 2026-11-17 to 11-19 the Hub's login check
 * refused every delivery, and the texts came in one to two days late, worded
 * as if the sign-ups were new. So the scheduler also asks Stripe for its newest
 * checkouts every five minutes (maybePollStripeSignups). Whichever door sees a
 * checkout first claims it (AppSetting stripe.signup:<session id>) and
 * announces it; the other only refreshes the member record. A sign-up announced
 * more than 15 minutes after it happened says when it happened.
 */

export type SignupNews = Extract<StripeNews, { kind: 'signup' }>

const clientsLink = () => hubLink('/clients')

/** Record a new trial and, if no one has yet, tell the team. True when this call announced it. */
export async function announceSignup(n: SignupNews, source: 'webhook' | 'poll'): Promise<boolean> {
  // The checkout doesn't carry the subscription: ask Stripe for the trial's dates and price.
  const looked = n.sessionId ? await checkoutMember(n.sessionId).catch(() => null) : null
  const m = looked && looked.valid ? looked : null
  const email = m?.email ?? n.email
  const name = m?.name ?? n.name
  const customerId = m?.customerId ?? n.customerId
  // What they typed on the signup page: its create-checkout-session saves their full name and phone on
  // the Stripe customer. The checkout itself has a phone only when Stripe's page asks for one, and its
  // name is the one on the card.
  const typed = customerId ? await stripeCustomer(customerId) : null
  const phone = m?.phone ?? n.phone ?? typed?.phone ?? null
  if (customerId) {
    await rememberMember({ customerId, subscriptionId: m?.subscriptionId ?? n.subscriptionId, email, name, phone, status: m?.subscriptionStatus ?? 'trialing', trialEnd: m?.trialEnd ?? null, periodEnd: m?.periodEnd ?? null, price: m?.price ?? null, livemode: n.livemode }).catch((err) => console.error(`[stripe-signups] remember (${source}):`, err))
  }
  // Once per checkout: the webhook and the poll can both get here.
  if (n.sessionId && !(await claimStripeSignup(n.sessionId))) return false

  const who = name ?? email ?? 'someone'
  const signedUpAt = m?.startedAt ?? n.at ?? null
  const late = signupIsLate(signedUpAt) ? signupMoment(signedUpAt) : null
  // Only the live Hub texts anyone, and only about real money.
  const texting = process.env.NODE_ENV === 'production' && n.livemode
  // The person who signed up hears first: thanks, and the onboarding form's link for later.
  const welcome = texting ? await welcomeNewMember({ phone, name: typed?.name ?? name, signedUpAt }) : null
  if (welcome && !welcome.sent) console.warn(`[stripe-signups] ${n.sessionId}: no welcome text: ${welcome.why}`)
  await noteStripeStatus('signup', { at: new Date().toISOString(), who, email, price: m?.price ?? null, trialEnd: m?.trialEnd ?? null, livemode: n.livemode, welcome: welcome && { sent: welcome.sent, why: welcome.sent ? null : welcome.why } })

  // The team's text goes before the Slack post, which has no timeout.
  if (texting) {
    try {
      await textTeam(stripeSignupText({ name, email, price: m?.price ?? null, trialEnd: m?.trialEnd ?? null, link: clientsLink(), signedUpAt, welcomeMissed: welcome && !welcome.sent ? welcome.why : null }), 'Stripe sign-up')
      const tracked = await markTrackerStep('signup', { emails: email ? [email] : [], name }, { addIfMissing: true })
      if (!tracked.ok) console.warn(`[stripe-signups] tracker: ${tracked.detail}`)
    } catch (err) {
      console.error(`[stripe-signups] ${n.sessionId} (${source}): announce failed:`, err)
    }
  }
  const charge = shortDate(m?.trialEnd ?? null)
  await hubAlert(`:moneybag: *New sign-up* — ${who}${name && email ? ` (${email})` : ''} started the free trial${m?.price ? ` of *${m.price}*` : ''}${charge ? `; first charge ${charge}` : ''}${late ? ` _(signed up ${late} ET; this alert is late)_` : ''}${n.livemode ? '' : ' _(Stripe test mode)_'}${source === 'poll' ? ' _(found by the Hub’s own check of Stripe; the webhook hadn’t delivered it)_' : ''}. <${clientsLink()}|Clients>`).catch(() => {})

  // Journey: tick sign-up for a client already on file with this email (most sign-ups have no Client yet; the intake makes it).
  if (email) {
    await recordJourney(`stripe signup ${n.subscriptionId ?? n.sessionId}`, async () => {
      const client = await prisma.client.findFirst({ where: { contactEmail: { equals: email, mode: 'insensitive' } }, select: { id: true } })
      if (client) await setJourneyStage(client.id, 'signup', 'done', { note: `Stripe trial ${m?.subscriptionId ?? n.subscriptionId ?? ''}`.trim(), actor: source === 'poll' ? 'stripe-poll' : 'stripe-webhook' })
    })
  }
  return true
}

/** Lead Genisys's GHL sub-account: the line the team's texts to clients go out on (Send Site Update, the Google profile setup texts). */
const SMS_VAULT_ENTRY = 'GHL Genisys Token'

type Welcome = { sent: true } | { sent: false; why: string }

/**
 * The welcome text to the person who just signed up, from the reminders' sender number like the
 * team's texts; when GHL refuses that number outright, from the sub-account's default. Anything
 * else isn't tried again: GHL may have sent it. Never throws.
 */
async function welcomeNewMember(o: { phone: string | null; name: string | null; signedUpAt: string | null }): Promise<Welcome> {
  const plan = planSignupWelcome(o)
  if (!plan.send) return { sent: false, why: plan.why }
  const config = await prisma.remindersConfig.findUnique({ where: { id: 'singleton' }, select: { senderPhone: true } }).catch(() => null)
  const sender = config?.senderPhone?.trim() || null
  const send = async (fromNumber: string | null) => {
    try {
      await sendSmsToPhone(SMS_VAULT_ENTRY, { phone: plan.to, message: plan.message, firstName: plan.firstName ?? undefined, lastName: plan.lastName ?? undefined, fromNumber: fromNumber ?? undefined })
      return null
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      // "GHL API error 400: …" is a no; a timeout, a 5xx or an unreadable answer isn't.
      return { why, refused: /GHL API error 4(?!08)\d\d/.test(why) }
    }
  }
  let bad = await send(sender)
  if (bad?.refused && sender) bad = await send(null)
  if (!bad) return { sent: true }
  const detail = bad.why.replace(/\s+/g, ' ').slice(0, 120)
  return { sent: false, why: bad.refused ? `GHL refused it (${detail})` : `GHL gave no clear answer, so it may have gone out (${detail})` }
}

const POLL_KEY = 'stripe.signupPoll'
const POLL_EVERY_MS = 5 * 60_000
let lastPoll = 0
let polling = false

/**
 * The net under the webhook: every five minutes, ask Stripe for its newest
 * checkouts and announce any completed live trial nobody has announced yet.
 * The first run only notes the time (AppSetting stripe.signupPoll); checkouts
 * opened before it stay the webhook's, so turning this on never re-texts a
 * sign-up. One Stripe request per run. Returns how many it announced.
 */
export async function maybePollStripeSignups(o: { force?: boolean } = {}): Promise<number> {
  // The scheduler also runs under `next dev`; only the live Hub texts anyone.
  if (process.env.NODE_ENV !== 'production') return 0
  const now = Date.now()
  if (polling || (!o.force && now - lastPoll < POLL_EVERY_MS)) return 0
  lastPoll = now
  polling = true
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: POLL_KEY } })
    let since = NaN
    try {
      since = row ? Date.parse((JSON.parse(row.value) as { since?: string }).since ?? '') : NaN
    } catch {
      since = NaN
    }
    if (!Number.isFinite(since)) {
      const value = JSON.stringify({ since: new Date(now).toISOString() })
      await prisma.appSetting.upsert({ where: { key: POLL_KEY }, create: { key: POLL_KEY, value }, update: { value } })
      console.log('[stripe-signups] poll started: checkouts from now on are checked every 5 minutes')
      return 0
    }
    const news = signupsFromSessions(await recentCheckoutSessions(50), since)
    if (!news.length) return 0
    // Nearly always the webhook got there first: one query for all of them.
    const keys = news.map((n) => `stripe.signup:${n.sessionId}`)
    const done = new Set((await prisma.appSetting.findMany({ where: { key: { in: keys } }, select: { key: true } })).map((r) => r.key))
    let announced = 0
    for (const n of news) {
      if (done.has(`stripe.signup:${n.sessionId}`)) continue
      if (await announceSignup(n, 'poll')) {
        announced++
        console.log(`[stripe-signups] ${n.sessionId}: announced by the poll; the webhook hadn't delivered it`)
      }
    }
    return announced
  } catch (err) {
    if (err instanceof StripeUnavailable) console.warn(`[stripe-signups] poll: ${err.message}`)
    else console.error('[stripe-signups] poll failed:', err)
    return 0
  } finally {
    polling = false
  }
}
