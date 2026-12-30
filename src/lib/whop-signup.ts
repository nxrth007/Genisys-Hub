/**
 * Whop sign-ups from free.leadgenisys.com: asking Whop, and keeping what the page sends. The rules
 * are in whop-signup-plan.ts; telling the team and welcoming the person is whop-signup-alerts.ts, and
 * the "didn't finish" texts are whop-signup-texts.ts.
 *
 *   whopSignupMember / whopPaymentMember / whopEmailMember
 *                                         "may this person onboard?" (/api/public/checkout-verify)
 *   startRefused / saveStart              someone pressed the button on the page (/api/public/signup-start)
 *   whopSignupDetails                     who a new membership is: what they typed, their payment, the dates
 *   whopTrialMembers                      everyone in their first 30 days, for the onboarding reminders
 *
 * Read-only on Whop: nothing here charges, refunds or cancels.
 */
import { prisma } from '@/lib/prisma'
import { getWhopCompanyId, getWhopMembershipRaw, getWhopPaymentRaw, listWhopMembershipsRaw, listWhopPaymentsRaw, whopConfigured, WhopError } from '@/lib/whop'
import { emailMember } from '@/lib/stripe-onboarding'
import { tagadaMembers } from '@/lib/tagada-signup'
import {
  ALREADY_A_MEMBER,
  fromSignupPage,
  judgeEmail,
  judgePayment,
  judgeSignup,
  parseStart,
  readMembership,
  readPayment,
  SIGNUP_SESSION_ID,
  signupSessionId,
  startRefusal,
  TRIAL_USED,
  WHOP_PAYMENT_ID,
  type NotWhopMember,
  type SignupStart,
  type WhopMember,
  type WhopTrialMembership,
  type WhopTrialPayment,
} from '@/lib/whop-signup-plan'

/** Whop has no key here, or didn't answer: never the same as "not a member". */
export class WhopUnavailable extends Error {}

/** Every membership the account has had is far under this; the newest come first. */
const MAX_MEMBERSHIPS = 400
const CACHE_MS = 60_000
let cache: { at: number; list: Promise<WhopTrialMembership[]> } | null = null

/** The account's memberships, newest first. `fresh`: not from the last minute's answer. Throws WhopUnavailable. */
export async function whopMemberships(o: { fresh?: boolean } = {}): Promise<WhopTrialMembership[]> {
  if (!o.fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.list
  const list = (async () => {
    try {
      const companyId = (await whopConfigured()) ? await getWhopCompanyId() : null
      if (!companyId) throw new Error('the Vault has no "Whop API Key"')
      return (await listWhopMembershipsRaw(companyId, MAX_MEMBERSHIPS)).map(readMembership).filter((m): m is WhopTrialMembership => !!m)
    } catch (err) {
      throw new WhopUnavailable(err instanceof Error ? err.message : String(err))
    }
  })()
  cache = { at: Date.now(), list }
  list.catch(() => {
    cache = null
  })
  return list
}

const WAIT_MS = 1500

/**
 * Whether a Whop payment id from the page may onboard. The page sends people here the moment the $1
 * goes through, and Whop can take a second or two to show the payment or its membership, so a
 * not-yet is asked again. An id Whop doesn't know is "not a member", like an unpaid one.
 */
export async function whopPaymentMember(paymentId: string, waitMs = WAIT_MS): Promise<WhopMember | NotWhopMember> {
  if (!WHOP_PAYMENT_ID.test(paymentId)) return { valid: false, reason: 'not a payment id' }
  for (let tries = 1; ; tries++) {
    const out = await askPayment(paymentId)
    if (out.valid || !out.retry || tries >= 3) return out
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }
}

async function askPayment(paymentId: string): Promise<WhopMember | NotWhopMember> {
  try {
    const raw = await getWhopPaymentRaw(paymentId)
    const payment = readPayment(raw)
    if (!raw || !payment) return { valid: false, reason: 'no such payment', retry: true }
    // The payment names its membership's status itself, which is enough when the key can't open memberships.
    const named = readMembership(raw.membership)
    const membership = payment.membershipId
      ? await getWhopMembershipRaw(payment.membershipId)
          .then(readMembership)
          .catch((err) => {
            if (err instanceof WhopError && err.isPermission && named) return named
            throw err
          })
      : null
    return judgePayment(payment, membership)
  } catch (err) {
    throw new WhopUnavailable(err instanceof Error ? err.message : String(err))
  }
}

/**
 * Whether a sign-up from the page (signup_…) may onboard: its membership carries the page's id, and is
 * trialing or active. Asked again like a payment, since the page sends people here right away.
 */
export async function whopSignupMember(sessionId: string, waitMs = WAIT_MS): Promise<WhopMember | NotWhopMember> {
  if (!SIGNUP_SESSION_ID.test(sessionId)) return { valid: false, reason: 'not a sign-up id' }
  const signupId = sessionId.slice('signup_'.length)
  for (let tries = 1; ; tries++) {
    const out = judgeSignup(await whopMemberships({ fresh: true }), signupId)
    if (out.valid || !out.retry || tries >= 3) return out
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }
}

/** Whether an email may onboard, for a client who comes back without their link. Throws WhopUnavailable. */
export async function whopEmailMember(email: string): Promise<WhopMember | NotWhopMember> {
  const out = judgeEmail(await whopMemberships(), email)
  // Someone who just paid may not be in the last minute's answer.
  return out.valid ? out : judgeEmail(await whopMemberships({ fresh: true }), email)
}

// --- Starting a sign-up ------------------------------------------------------

const START_PREFIX = 'whop.start:'

/** Anything slower than this doesn't hold a sign-up back. */
const within = <T>(ms: number, p: Promise<T>): Promise<T | null> =>
  Promise.race([p.catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))])

/**
 * Why this email can't start (its words are shown on the page), or null. Asks Whop, Tagada, and Stripe
 * for people from before the switch; one that can't answer in time doesn't stop anyone.
 */
export async function startRefused(email: string): Promise<string | null> {
  const [whop, tagada, stripe] = await Promise.all([within(5000, whopMemberships()), within(5000, tagadaMembers()), within(5000, emailMember(email))])
  const refusal = startRefusal([...(whop ?? []), ...(tagada ?? [])], email)
  if (refusal) return refusal
  if (!stripe) return null
  if (stripe.valid || /^subscription (past_due|unpaid|paused)$/.test(stripe.reason)) return ALREADY_A_MEMBER
  return /^subscription canceled$/.test(stripe.reason) ? TRIAL_USED : null
}

/** Keep what they typed and agreed to. Pressing the button again keeps the first time too. */
export async function saveStart(start: SignupStart): Promise<void> {
  const key = `${START_PREFIX}${start.email}`
  const had = parseStart((await prisma.appSetting.findUnique({ where: { key } }))?.value)
  const value = JSON.stringify({ ...start, firstAt: had?.firstAt ?? start.firstAt })
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

export async function findStart(email: string): Promise<SignupStart | null> {
  return parseStart((await prisma.appSetting.findUnique({ where: { key: `${START_PREFIX}${email.trim().toLowerCase()}` } }))?.value)
}

/** Every start, newest first. */
export async function listStarts(): Promise<SignupStart[]> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: START_PREFIX } }, select: { value: true } })
  return rows.map((r) => parseStart(r.value)).filter((s): s is SignupStart => !!s).sort((a, b) => b.at.localeCompare(a.at))
}

/**
 * Everyone who pays or has paid, on Whop and on Tagada, for "did they finish?": a no needs both to
 * have answered. Throws WhopUnavailable or TagadaUnavailable.
 */
export async function everyMember(): Promise<WhopTrialMembership[]> {
  return (await Promise.all([whopMemberships({ fresh: true }), tagadaMembers({ fresh: true })])).flat()
}

// --- A new membership --------------------------------------------------------

export type WhopSignupDetails = {
  /** They came through free.leadgenisys.com, not a payment link. */
  fromPage: boolean
  email: string | null
  name: string | null
  phone: string | null
  payment: WhopTrialPayment | null
  /** What opens the onboarding form signed in as them: the page's sign-up id, or the payment. */
  sessionId: string | null
  /** The Whop plan they joined. */
  planId: string | null
  /** Where Whop has it: active, scheduled, past_due… */
  status: string | null
  trialEnd: string | null
  startedAt: string | null
}

/**
 * Who a new membership is: what they typed on the page (on the membership, the payment, or the
 * Hub's own record of the start), the id that opens the onboarding form signed in, and when
 * the 30 days end. Whatever can't be found is null. Never throws.
 */
export async function whopSignupDetails(membershipId: string, email: string | null): Promise<WhopSignupDetails> {
  const quiet = <T>(p: Promise<T>): Promise<T | null> =>
    p.catch((err) => {
      console.warn(`[whop-signups] ${membershipId}: ${err instanceof Error ? err.message : String(err)}`)
      return null
    })
  const membership = readMembership(await quiet(getWhopMembershipRaw(membershipId)))
  const companyId = await quiet(getWhopCompanyId())
  const payments = companyId ? ((await quiet(listWhopPaymentsRaw(companyId, 50))) ?? []).map(readPayment).filter((p): p is WhopTrialPayment => !!p) : []
  // The first payment: a renewal is a payment too.
  const payment = payments.filter((p) => p.membershipId === membershipId && p.status === 'paid').sort((a, b) => (a.paidAt ?? '').localeCompare(b.paidAt ?? ''))[0] ?? null
  const who = email ?? payment?.email ?? membership?.email ?? null
  const start = who ? await quiet(findStart(who)) : null
  return {
    fromPage: (!!membership && fromSignupPage(membership)) || (!!payment && fromSignupPage(payment)),
    email: who,
    name: payment?.name ?? membership?.name ?? start?.name ?? null,
    phone: payment?.phone ?? membership?.phone ?? start?.phone ?? null,
    payment,
    sessionId: payment?.id ?? (membership?.signupId ? signupSessionId(membership.signupId) : null),
    status: membership?.status ?? null,
    planId: membership?.planId ?? payment?.planId ?? null,
    trialEnd: membership?.status === 'trialing' ? membership.periodEnd : null,
    startedAt: membership?.startedAt ?? payment?.paidAt ?? null,
  }
}

/** Everyone in their first 30 days from the signup page who hasn't set it to cancel. Throws WhopUnavailable. */
export async function whopTrialMembers(): Promise<WhopTrialMembership[]> {
  return (await whopMemberships({ fresh: true })).filter((m) => m.status === 'trialing' && !m.cancelAtPeriodEnd && fromSignupPage(m))
}
