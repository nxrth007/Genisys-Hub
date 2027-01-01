import { NextRequest, NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { holdMember } from '@/lib/card-hold'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'
import { hubAlertThrottled } from '@/lib/hub-alerts'
import { checkoutMember, emailMember, firstSecret, noteStripeStatus, STRIPE_KEY_ENTRIES, StripeUnavailable, VERIFY_KEY_ENTRIES } from '@/lib/stripe-onboarding'
import { CHECKOUT_SESSION_ID } from '@/lib/stripe-onboarding-plan'
import { TagadaUnavailable } from '@/lib/tagada'
import { tagadaEmailMember, tagadaOrderMember } from '@/lib/tagada-signup'
import { TAGADA_ORDER_ID } from '@/lib/tagada-signup-plan'
import { tellPrepaidStop, trialCardCheck } from '@/lib/whop-prepaid'
import { whopEmailMember, whopPaymentMember, whopSignupMember, WhopUnavailable } from '@/lib/whop-signup'
import { SIGNUP_SESSION_ID, WHOP_PAYMENT_ID } from '@/lib/whop-signup-plan'

/**
 * POST /api/public/checkout-verify — the onboarding form's question "may this
 * person onboard?" (clientonboarding.leadgenisys.com, repo
 * nxrth007/genisysclientonboarding, src/lib/checkout.server.ts).
 *
 * A client signs up at free.leadgenisys.com and is sent to the form with ?session_id=: the page's id
 * for their free trial (signup_…: on Whop, which lists no payment when nothing is due, or on Tagada after
 * the $1 card check, src/lib/card-hold.ts), of their Stripe
 * checkout (cs_live_…, the same trial), or of a $1 sign-up from December 2026: a Whop payment
 * (pay_…) or a Tagada order (order_…).
 *   { session_id }  → is that sign-up, payment or checkout complete, with a trialing or active subscription?
 *   { email }       → a client who lost the link and confirmed this email instead:
 *                     does someone with it have a trialing or active subscription, on Whop, Tagada or Stripe?
 *
 * Header x-onboarding-key: the Vault's "Official Client Onboarding Verification
 * Key"; the form holds the same value (Lovable → Settings → Secrets →
 * HUB_VERIFICATION_KEY). Server to server, no CORS, rate-limited per caller.
 *
 * Answers the way the signup project's own verify-checkout-session does, so
 * the form treats both alike and asks that one when the Hub can't answer:
 *   200 { valid: true, email, name, subscription_status, trial_end, livemode }
 *   403 { valid: false }   not a member — the same for an unknown id, so ids can't be probed
 *   403 { valid: false, reason: 'prepaid_card', manage_url }   a free trial on a prepaid card: they need another
 *                          card first (src/lib/whop-prepaid.ts), which they change at manage_url
 *   401 / 400              wrong password / bad input
 *   503                    the Vault entry is missing, or Stripe, Whop or Tagada didn't answer
 */

export const dynamic = 'force-dynamic'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

function sameSecret(a: string, b: string): boolean {
  const x = Buffer.from(a)
  const y = Buffer.from(b)
  return x.length === y.length && timingSafeEqual(x, y)
}

export async function POST(req: NextRequest) {
  const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
  // The form's server asks on behalf of every client from a handful of addresses, so the per-address allowance is generous.
  if (!checkRateLimit(`checkout-verify:${clientIp(req)}`, 300, 10 * 60_000).ok || !checkRateLimit('checkout-verify:all', 2000, 60 * 60_000).ok) {
    return json({ valid: false, error: 'Too many requests' }, 429)
  }

  const expected = await firstSecret(VERIFY_KEY_ENTRIES)
  if (!expected) {
    await hubAlertThrottled(
      'checkout-verify:no_key',
      30 * 60_000,
      `:rotating_light: *The onboarding form asked the Hub to verify a sign-up, but the Vault has no "${VERIFY_KEY_ENTRIES[0]}"* — add it with the same value as the form's HUB_VERIFICATION_KEY. Until then the form asks the signup site's own verifier.`,
    )
    return json({ valid: false, error: 'Not configured' }, 503)
  }
  // Trimmed both sides: a password pasted into Lovable with a stray space or newline still matches.
  const provided = (req.headers.get('x-onboarding-key') ?? '').trim()
  if (!provided || !sameSecret(provided, expected.value)) {
    // A header that is there but wrong is a setup problem worth hearing about; scanners send none.
    if (provided) {
      void noteStripeStatus('verify', { at: new Date().toISOString(), outcome: 'unauthorized', asked: 'unknown' })
      await hubAlertThrottled(
        'checkout-verify:bad_key',
        30 * 60_000,
        `:rotating_light: *The onboarding form's password for the Hub doesn't match the Vault entry "${expected.name}"* — the form's HUB_VERIFICATION_KEY (Lovable → Settings → Secrets) must be the same value.`,
      )
    }
    return json({ valid: false, error: 'Unauthorized' }, 401)
  }

  let body: unknown
  try {
    body = await req.json()
  } catch {
    body = {}
  }
  const sessionId = isObj(body) && typeof body.session_id === 'string' ? body.session_id.trim() : ''
  const email = isObj(body) && typeof body.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!sessionId && !email) return json({ valid: false, error: 'session_id or email required' }, 400)
  const onWhop = WHOP_PAYMENT_ID.test(sessionId)
  const fromPage = SIGNUP_SESSION_ID.test(sessionId)
  const onTagada = TAGADA_ORDER_ID.test(sessionId)
  if (sessionId && !onWhop && !fromPage && !onTagada && !CHECKOUT_SESSION_ID.test(sessionId)) return json({ valid: false, error: 'Invalid session_id' }, 400)
  if (!sessionId && !EMAIL.test(email)) return json({ valid: false, error: 'Invalid email' }, 400)

  const asked = sessionId ? 'session' : 'email'
  try {
    const m = fromPage ? ((await holdMember(sessionId)) ?? (await whopSignupMember(sessionId))) : onWhop ? await whopPaymentMember(sessionId) : onTagada ? await tagadaOrderMember(sessionId) : sessionId ? await checkoutMember(sessionId) : await memberByEmail(email)
    if (!m.valid) {
      console.log(`[checkout-verify] ${sessionId || email}: not a member (${m.reason})`)
      void noteStripeStatus('verify', { at: new Date().toISOString(), outcome: 'not_member', asked })
      return json({ valid: false, error: 'Subscription not confirmed' }, 403)
    }
    // Only a Whop membership (mem_…) can be on a card the Hub can look at.
    if ('membershipId' in m && typeof m.membershipId === 'string' && m.membershipId.startsWith('mem_')) {
      const check = await trialCardCheck(m.membershipId)
      if (check.card === 'prepaid') {
        console.log(`[checkout-verify] ${sessionId || email}: stopped, the card is prepaid`)
        void noteStripeStatus('verify', { at: new Date().toISOString(), outcome: 'not_member', asked })
        void tellPrepaidStop({ membershipId: m.membershipId, name: m.name, email: m.email }).catch((err) => console.error('[checkout-verify] the prepaid text failed:', err))
        return json({ valid: false, error: 'Prepaid card', reason: 'prepaid_card', manage_url: check.manageUrl }, 403)
      }
      if (check.card === 'unknown') console.warn(`[checkout-verify] ${sessionId || email}: let in without knowing the card (${check.why})`)
    }
    console.log(`[checkout-verify] ${sessionId || email}: ${m.subscriptionStatus}${m.livemode ? '' : ' (test mode)'}`)
    void noteStripeStatus('verify', { at: new Date().toISOString(), outcome: 'ok', asked })
    return json({ valid: true, email: m.email, name: m.name, subscription_status: m.subscriptionStatus, trial_end: m.trialEnd, livemode: m.livemode })
  } catch (err) {
    if (err instanceof WhopUnavailable) {
      void noteStripeStatus('verify', { at: new Date().toISOString(), outcome: 'unavailable', asked })
      console.error(`[checkout-verify] ${sessionId || email}: Whop couldn't be asked: ${err.message}`)
      await hubAlertThrottled('checkout-verify:whop', 30 * 60_000, `:warning: *The Hub couldn't ask Whop about a sign-up* — ${err.message}. Check the Vault entry "Whop API Key".`)
      return json({ valid: false, error: 'Verification unavailable' }, 503)
    }
    if (err instanceof TagadaUnavailable) {
      void noteStripeStatus('verify', { at: new Date().toISOString(), outcome: 'unavailable', asked })
      console.error(`[checkout-verify] ${sessionId || email}: Tagada couldn't be asked: ${err.message}`)
      await hubAlertThrottled('checkout-verify:tagada', 30 * 60_000, `:warning: *The Hub couldn't ask Tagada about a sign-up* — ${err.message}. Check the Vault entry "Tagada Lead Genisys".`)
      return json({ valid: false, error: 'Verification unavailable' }, 503)
    }
    if (err instanceof StripeUnavailable) {
      void noteStripeStatus('verify', { at: new Date().toISOString(), outcome: 'unavailable', asked })
      await hubAlertThrottled(
        'checkout-verify:stripe',
        30 * 60_000,
        `:warning: *The Hub couldn't ask Stripe about a sign-up* — ${err.message}. Check the Vault entry "${STRIPE_KEY_ENTRIES[0]}" (a restricted key with Checkout Sessions, Customers and Subscriptions read). The form falls back to the signup site's verifier meanwhile.`,
      )
      return json({ valid: false, error: 'Verification unavailable' }, 503)
    }
    console.error('[checkout-verify]', err)
    return json({ valid: false, error: 'Verification failed' }, 500)
  }
}

/**
 * An email alone, asked of all three: Whop, Tagada, then Stripe. A yes from any is a yes; a no needs
 * every answer, so whichever couldn't be asked is thrown.
 */
async function memberByEmail(email: string) {
  let unanswered: WhopUnavailable | TagadaUnavailable | null = null
  for (const ask of [whopEmailMember, tagadaEmailMember]) {
    try {
      const m = await ask(email)
      if (m.valid) return m
    } catch (err) {
      if (!(err instanceof WhopUnavailable || err instanceof TagadaUnavailable)) throw err
      unanswered ??= err
    }
  }
  const stripe = await emailMember(email)
  if (!stripe.valid && unanswered) throw unanswered
  return stripe
}

/** A GET is someone checking the URL is live. */
export function GET() {
  return NextResponse.json({ ok: true, endpoint: 'checkout-verify', accepts: 'POST { session_id | email } with x-onboarding-key' })
}
