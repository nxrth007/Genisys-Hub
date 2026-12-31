/**
 * Whop sign-ups from free.leadgenisys.com: the rules (src/lib/whop-signup.ts does the asking,
 * saving and texting).
 *
 * The page asks for name, email and phone, and has them tick the Terms. It tells the Hub who's
 * starting (POST /api/public/signup-start), opens Whop's checkout with that email locked in, and
 * sends them to the onboarding form with ?session_id=signup_…, the page's own id for the sign-up,
 * which the Hub looks up on Whop's memberships (/api/public/checkout-verify). Not the payment's id:
 * nothing is due on the free trial, and Whop lists no payment for one until the first $297. (The $1
 * sign-ups of December 2026 came with their payment, pay_…, which still works.) What they typed also
 * rides on the membership as Whop metadata (signup_id, name, phone, terms_version,
 * terms_accepted_at), so a sign-up is matched even when someone signed in to Whop joins under
 * another email.
 *
 * Whop answers in two shapes (src/lib/whop.ts); everything here reads either. Pure: the tests load it.
 */
import { WHOP_DOLLAR_PLAN, WHOP_FREE_PLANS } from './signup-offer'
import { shortDate } from './stripe-onboarding-plan'

export const WHOP_PAYMENT_ID = /^pay_[A-Za-z0-9]{6,64}$/
/** The page's own id for a sign-up, as the onboarding form gets it: signup_<signup_id>. */
export const SIGNUP_SESSION_ID = /^signup_[A-Za-z0-9-]{8,64}$/
export const signupSessionId = (signupId: string): string => `signup_${signupId}`

/** Every plan the page has sold on Whop. */
const PAGE_PLANS = new Set<string>([...WHOP_FREE_PLANS, WHOP_DOLLAR_PLAN])
/** Whether their first 30 days cost $1, so nothing calls them free. */
export const paidDollar = (planId: string | null): boolean => planId === WHOP_DOLLAR_PLAN

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const obj = (v: unknown): Obj => (isObj(v) ? v : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const emailOf = (v: unknown): string | null => {
  const s = str(v)?.toLowerCase()
  return s && EMAIL.test(s) ? s : null
}
/** A Whop time (ISO, or seconds since 1970) as ISO. */
const time = (v: unknown): string | null => {
  const t = typeof v === 'number' ? v * 1000 : typeof v === 'string' ? Date.parse(v) : NaN
  return Number.isFinite(t) ? new Date(t).toISOString() : null
}

/** Memberships that may onboard. */
const MEMBER = new Set(['trialing', 'active'])
/** Memberships that mean the person has an account now. */
const HAS_ACCOUNT = new Set(['trialing', 'active', 'past_due', 'unresolved', 'scheduled'])

export type WhopTrialMembership = {
  id: string
  status: string
  email: string | null
  name: string | null
  phone: string | null
  planId: string | null
  /** The page's id for this sign-up (metadata). */
  signupId: string | null
  startedAt: string | null
  /** When the 30 days (or the paid month) end. */
  periodEnd: string | null
  cancelAtPeriodEnd: boolean
}

/** A membership, whichever shape Whop sent. */
export function readMembership(raw: unknown): WhopTrialMembership | null {
  const m = obj(raw)
  const id = str(m.id)
  if (!id) return null
  const user = obj(m.user)
  const meta = obj(m.metadata)
  return {
    id,
    status: (str(m.status) ?? 'unknown').toLowerCase(),
    email: emailOf(user.email) ?? emailOf(m.customer_email) ?? emailOf(m.email),
    name: str(meta.name) ?? str(user.name),
    phone: str(meta.phone) ?? str(m.phone_number),
    planId: str(obj(m.plan).id) ?? str(m.plan_id) ?? str(m.variant_id) ?? str(obj(m.variant).id),
    signupId: str(meta.signup_id),
    startedAt: time(m.joined_at) ?? time(m.created_at),
    periodEnd: time(m.renewal_period_end) ?? time(m.current_period_end),
    cancelAtPeriodEnd: m.cancel_at_period_end === true,
  }
}

export type WhopTrialPayment = {
  id: string
  status: string
  email: string | null
  name: string | null
  phone: string | null
  membershipId: string | null
  planId: string | null
  signupId: string | null
  termsVersion: string | null
  termsAcceptedAt: string | null
  /** Whether the bank check (3D Secure) was completed; null when Whop didn't say. */
  bankChecked: boolean | null
  paidAt: string | null
}

/** A payment, whichever shape Whop sent. */
export function readPayment(raw: unknown): WhopTrialPayment | null {
  const p = obj(raw)
  const id = str(p.id)
  if (!id) return null
  const user = obj(p.user)
  const meta = obj(p.metadata)
  return {
    id,
    status: (str(p.status) ?? 'unknown').toLowerCase(),
    email: emailOf(p.customer_email) ?? emailOf(user.email),
    name: str(meta.name) ?? str(obj(p.billing_address).name) ?? str(user.name),
    phone: str(meta.phone) ?? str(p.customer_phone),
    membershipId: str(p.membership_id) ?? str(obj(p.membership).id),
    planId: str(obj(p.plan).id) ?? str(p.plan_id) ?? str(p.variant_id) ?? str(obj(p.variant).id),
    signupId: str(meta.signup_id),
    termsVersion: str(meta.terms_version),
    termsAcceptedAt: time(meta.terms_accepted_at),
    bankChecked: typeof p.three_ds_verified === 'boolean' ? p.three_ds_verified : null,
    paidAt: time(p.paid_at) ?? time(p.created_at),
  }
}

/** The same shape checkout-verify gets from Stripe, so the onboarding form can't tell them apart. */
export type WhopMember = {
  valid: true
  email: string | null
  name: string | null
  phone: string | null
  membershipId: string
  subscriptionStatus: string
  trialEnd: string | null
  livemode: true
}
export type NotWhopMember = { valid: false; reason: string; /** Whop may only need another second. */ retry?: boolean }

function memberFrom(m: WhopTrialMembership, extra: { email?: string | null; name?: string | null; phone?: string | null } = {}): WhopMember | NotWhopMember {
  if (!MEMBER.has(m.status)) return { valid: false, reason: `membership ${m.status}`, retry: m.status === 'drafted' || m.status === 'unknown' }
  return {
    valid: true,
    email: extra.email ?? m.email,
    name: extra.name ?? m.name,
    phone: extra.phone ?? m.phone,
    membershipId: m.id,
    subscriptionStatus: m.status,
    trialEnd: m.status === 'trialing' ? m.periodEnd : null,
    livemode: true,
  }
}

/** Whether a finished checkout's payment may onboard: the $1 went through and its membership is running. */
export function judgePayment(payment: WhopTrialPayment, membership: WhopTrialMembership | null): WhopMember | NotWhopMember {
  if (payment.status !== 'paid') return { valid: false, reason: `payment ${payment.status}`, retry: payment.status === 'open' || payment.status === 'pending' }
  if (!membership) return { valid: false, reason: payment.membershipId ? 'Whop has no such membership' : 'no membership on the payment yet', retry: true }
  return memberFrom(membership, { email: payment.email, name: payment.name, phone: payment.phone })
}

/** The membership of one sign-up from the page. Whop can take a second to show it, so a miss is asked again. */
export function judgeSignup(memberships: WhopTrialMembership[], signupId: string): WhopMember | NotWhopMember {
  const theirs = memberships.filter((m) => m.signupId === signupId)
  if (!theirs.length) return { valid: false, reason: 'no Whop membership from this sign-up', retry: true }
  const answers = theirs.map((m) => memberFrom(m))
  return answers.find((a) => a.valid) ?? answers[0]
}

/** The newest running membership under an email, for a client who comes back without their link. */
export function judgeEmail(memberships: WhopTrialMembership[], email: string): WhopMember | NotWhopMember {
  const theirs = memberships.filter((m) => m.email === email.trim().toLowerCase())
  if (!theirs.length) return { valid: false, reason: 'no Whop membership with this email' }
  for (const m of [...theirs].sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''))) {
    const out = memberFrom(m)
    if (out.valid) return out
  }
  return { valid: false, reason: `membership ${theirs[0].status}` }
}

// --- Starting a sign-up ------------------------------------------------------

export const ALREADY_A_MEMBER = 'This email already has an account with us. Check your inbox or contact ethan@leadgenisys.com.'
export const TRIAL_USED = 'This email has already used its trial. Contact ethan@leadgenisys.com to restart.'

/**
 * Why this email can't start the free trial, or null when it can. An account that's running (or
 * behind on a payment) is an account; a trial that ended is used up, whichever of the page's plans it
 * was on. That matters for money: Whop gives each person one trial per plan, and charges someone
 * who had it before the full $297 at checkout. People who left a plan sold elsewhere are welcome.
 */
export function startRefusal(memberships: WhopTrialMembership[], email: string): string | null {
  const theirs = memberships.filter((m) => m.email === email.trim().toLowerCase())
  if (theirs.some((m) => HAS_ACCOUNT.has(m.status))) return ALREADY_A_MEMBER
  if (theirs.some((m) => fromSignupPage(m) && ['canceled', 'expired', 'completed'].includes(m.status))) return TRIAL_USED
  return null
}

/** What the page sent when someone pressed the button (AppSetting whop.start:<email>). Kept for good: it's the record of what they agreed to. */
export type SignupStart = {
  v: 1
  signupId: string
  name: string
  email: string
  /** As typed. */
  phone: string
  /** When they first pressed the button, and the last time. */
  firstAt: string
  at: string
  terms: { version: string; text: string; acceptedAt: string }
  ip: string | null
  userAgent: string | null
  deviceId: string | null
}

const clip = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

/** The page's request, checked. The words of `error` are shown to the person. */
export function readStart(body: unknown, o: { now: number; ip: string | null; userAgent: string | null }): { ok: true; start: SignupStart } | { ok: false; error: string } {
  const b = obj(body)
  const name = clip(b.name, 120).replace(/\s+/g, ' ')
  const email = clip(b.email, 200).toLowerCase()
  const phone = clip(b.phone, 40)
  if (name.length < 2) return { ok: false, error: 'Please enter your full name.' }
  if (!EMAIL.test(email)) return { ok: false, error: 'Please enter a valid email address.' }
  const digits = phone.replace(/\D/g, '')
  if (digits.length < 10 || digits.length > 15) return { ok: false, error: 'Please enter a valid phone number.' }
  const terms = { version: clip(b.terms_version, 40), text: clip(b.terms_text, 2000), acceptedAt: time(b.terms_accepted_at) ?? '' }
  if (!terms.version || !terms.text || !terms.acceptedAt) return { ok: false, error: 'Please agree to the Terms of Service to continue.' }
  const signupId = /^[A-Za-z0-9-]{8,64}$/.test(clip(b.signup_id, 80)) ? clip(b.signup_id, 80) : ''
  if (!signupId) return { ok: false, error: 'Something went wrong. Please refresh the page and try again.' }
  const at = new Date(o.now).toISOString()
  return { ok: true, start: { v: 1, signupId, name, email, phone, firstAt: at, at, terms, ip: o.ip, userAgent: o.userAgent ? o.userAgent.slice(0, 300) : null, deviceId: /^[A-Za-z0-9_-]{8,64}$/.test(clip(b.device_id, 80)) ? clip(b.device_id, 80) : null } }
}

/** A stored start, or null when the row can't be read. */
export function parseStart(raw: string | null | undefined): SignupStart | null {
  if (!raw) return null
  try {
    const s = JSON.parse(raw) as Partial<SignupStart>
    return s && s.v === 1 && typeof s.email === 'string' && typeof s.at === 'string' && typeof s.phone === 'string' && typeof s.name === 'string' && typeof s.signupId === 'string' ? (s as SignupStart) : null
  } catch {
    return null
  }
}

/** Whether someone who started on the page has a membership now, under their email or from that same sign-up. */
export function hasJoined(memberships: WhopTrialMembership[], who: { email: string; signupId: string }): boolean {
  return memberships.some((m) => (HAS_ACCOUNT.has(m.status) || m.status === 'completed') && (m.email === who.email || (!!m.signupId && m.signupId === who.signupId)))
}

/**
 * Starts due a "didn't finish" text: at least `afterMs` and at most `maxAgeMs` since they last
 * pressed the button, with no membership from it.
 */
export function unfinishedStarts(starts: SignupStart[], memberships: WhopTrialMembership[], o: { now: number; afterMs: number; maxAgeMs: number }): SignupStart[] {
  return starts.filter((s) => {
    const age = o.now - Date.parse(s.at)
    return Number.isFinite(age) && age >= o.afterMs && age <= o.maxAgeMs && !hasJoined(memberships, s)
  })
}

/** The team's text about a sign-up from the page. `welcomeMissed`: why the person's own text didn't go, when it didn't. `cardUnknown`: nobody could say if the card is prepaid. */
export function trialSignupText(o: { name: string | null; email: string | null; trialEnd: string | null; paidTrial: boolean; bankChecked: boolean | null; cardUnknown?: boolean; welcomeMissed: string | null; link: string }): string {
  const who = o.name ?? o.email ?? 'Someone'
  const charge = shortDate(o.trialEnd)
  return `Genisys: New sign-up! ${who}${o.name && o.email ? ` (${o.email})` : ''} ${o.paidTrial ? 'paid $1 on Whop and started their first 30 days' : 'started the 30-day free trial on Whop'}${charge ? `; the $297 charge is ${charge}` : ''}.${o.bankChecked === false ? ' Their bank skipped the 3D Secure check.' : ''}${o.cardUnknown ? " Whop didn't say if their card is prepaid." : ''}${o.welcomeMissed ? ` Their welcome text didn't go out: ${o.welcomeMissed}.` : ''} ${o.link}`
}

/** Whether a membership came through free.leadgenisys.com (the welcome text and emails are for those, not for a payment link's). */
export const fromSignupPage = (m: { planId: string | null; signupId: string | null }): boolean => !!m.signupId || (!!m.planId && PAGE_PLANS.has(m.planId))
