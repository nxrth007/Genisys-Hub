/**
 * Payments on Tagada, as the rest of the sign-up code reads them (src/lib/tagada-signup.ts does the
 * asking). A Tagada subscription becomes the same shape as a Whop membership (whop-signup-plan.ts), so
 * "may this person onboard", "did they finish" and "have they had their $1 month" have one set of rules.
 *
 * Three things are sold there: the $297 month, the $1 that opens a sign-up's first 30 days (its $297
 * subscription starts on a trial), and Carlos's $60 CRM plan. Test purchases (`draft`) are never
 * customers. Tagada's docs don't list a subscription's fields, so anything may be missing here.
 * Pure: the tests load it.
 */
import { judgeEmail, type NotWhopMember, type WhopMember, type WhopTrialMembership } from './whop-signup-plan'
import { shortDate } from './stripe-onboarding-plan'

export const TAGADA_ORDER_ID = /^order_[A-Za-z0-9]{6,64}$/
/** The $297-a-month price: a pay link charges it today, a sign-up starts it on a 30-day trial. */
export const TAGADA_MONTHLY_PRICE = 'price_b09ec8f29134'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const obj = (v: unknown): Obj => (isObj(v) ? v : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const emailOf = (v: unknown): string | null => {
  const s = str(v)?.toLowerCase()
  return s && EMAIL.test(s) ? s : null
}
/** A Tagada time: ISO, or milliseconds since 1970 as a number or digits. */
const time = (v: unknown): string | null => {
  const t = typeof v === 'number' ? v : typeof v === 'string' ? (/^\d{12,}$/.test(v) ? Number(v) : Date.parse(v)) : NaN
  return Number.isFinite(t) && t > 0 ? new Date(t).toISOString() : null
}

export type TagadaMember = WhopTrialMembership & {
  /** What it charges each time, in cents, when Tagada said. */
  amountCents: number | null
  /** Bought in test mode: no money moved. */
  test: boolean
}

/** Tagada's words for a status, as the sign-up rules know them. */
function statusOf(raw: string, trial: boolean): string {
  const s = raw.toLowerCase().replace(/[\s-]+/g, '_')
  if (s === 'trial' || s === 'intrial' || s === 'in_trial') return 'trialing'
  if (s === 'cancelled') return 'canceled'
  if (s === 'pastdue') return 'past_due'
  return s === 'active' && trial ? 'trialing' : s
}

/** A subscription from a list, from its own page, or inside an order (whose customer is `fallback`). */
export function readTagadaSubscription(raw: unknown, fallback?: unknown, now: number = Date.now()): TagadaMember | null {
  const outer = obj(raw)
  const s = isObj(outer.subscription) ? { ...outer, ...outer.subscription } : outer
  const id = str(s.id)
  if (!id) return null
  const customer = { ...obj(fallback), ...obj(s.customer) }
  const meta = obj(s.metadata)
  const price = obj(s.price)
  const trialEnd = time(s.trialEnd) ?? time(s.trialEndsAt) ?? time(s.trialEndDate)
  const trial = s.trial === true || s.isTrial === true || (!!trialEnd && Date.parse(trialEnd) > now)
  const full = [str(customer.firstName), str(customer.lastName)].filter(Boolean).join(' ')
  const amount = [s.amount, s.unitAmount, obj(obj(price.currencyOptions).USD).amount].find((v) => typeof v === 'number' && v > 0)
  return {
    id,
    status: statusOf(str(s.status) ?? 'unknown', trial),
    email: emailOf(customer.email) ?? emailOf(s.customerEmail),
    name: str(meta.name) ?? str(customer.fullName) ?? (full || str(s.customerName)),
    phone: str(meta.phone) ?? str(customer.phone),
    planId: str(s.priceId) ?? str(price.id),
    signupId: str(meta.signup_id),
    startedAt: time(s.createdAt),
    periodEnd: trialEnd ?? time(s.nextBillingDate) ?? time(s.currentPeriodEnd),
    cancelAtPeriodEnd: s.cancelAtPeriodEnd === true,
    amountCents: typeof amount === 'number' ? amount : null,
    test: s.draft === true || customer.draft === true,
  }
}

/** Whether it's the $1 sign-up (the welcome text and emails are for those), not a pay link's. */
export const isTagadaSignup = (m: TagadaMember): boolean => !!m.signupId || (m.status === 'trialing' && (m.planId === null || m.planId === TAGADA_MONTHLY_PRICE))

/** Whether an order may onboard: paid, for real, with its subscription running. */
export function judgeTagadaOrder(raw: unknown, now: number = Date.now()): WhopMember | NotWhopMember {
  const outer = obj(raw)
  const o = isObj(outer.order) ? outer.order : outer
  if (!str(o.id)) return { valid: false, reason: 'no such order' }
  if (o.draft === true) return { valid: false, reason: 'a test purchase' }
  const status = (str(o.status) ?? 'unknown').toLowerCase()
  if (status !== 'paid') return { valid: false, reason: `order ${status}`, retry: ['open', 'pending', 'processing', 'unknown'].includes(status) }
  const subs = (Array.isArray(o.subscriptions) ? o.subscriptions : []).map((s) => readTagadaSubscription(s, o.customer, now)).filter((s): s is TagadaMember => !!s)
  // Tagada makes the subscription just after the payment.
  if (!subs.length) return { valid: false, reason: 'no subscription on the order yet', retry: true }
  const email = subs.find((s) => s.email)?.email
  return email ? judgeEmail(subs, email) : { valid: false, reason: 'no email on the order' }
}

const dollars = (cents: number) => `$${cents % 100 ? (cents / 100).toFixed(2) : cents / 100}`

/** The team's text about someone new paying on Tagada. */
export function tagadaPaidText(m: TagadaMember, o: { welcomeMissed: string | null; link: string }): string {
  const who = m.name ?? m.email ?? 'Someone'
  const whom = `${who}${m.name && m.email ? ` (${m.email})` : ''}`
  const next = shortDate(m.periodEnd)
  const missed = o.welcomeMissed ? ` Their welcome text didn't go out: ${o.welcomeMissed}.` : ''
  if (isTagadaSignup(m)) return `Genisys: New sign-up! ${whom} paid $1 on Tagada and started their first 30 days${next ? `; the $297 charge is ${next}` : ''}.${missed} ${o.link}`
  return `Genisys: ${whom} paid on Tagada and started a monthly plan${m.amountCents ? ` of ${dollars(m.amountCents)}` : ''}${next ? `; the next charge is ${next}` : ''}. If they were on Stripe or Whop, end that one so they aren't billed twice. ${o.link}`
}
