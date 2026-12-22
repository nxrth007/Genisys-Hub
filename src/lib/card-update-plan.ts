/**
 * The card-update text (Ethan's Stripe plan, 2026-12-22): when a client's subscription payment
 * fails, one text with Stripe's own payment page for that invoice, where they can pay with
 * another card. Stripe emails them too; contractors answer texts faster.
 *
 * One text per invoice, not per attempt: Stripe retries up to 8 times and nobody should get 8
 * texts. src/lib/card-update-texts.ts finds the invoices and sends; this file decides whether
 * one gets the text and what it says. Pure: the tests load it.
 */
import { digits10, firstName } from './gbp-plan'
import { splitName } from './hl/phone'
import { moneyLabel } from './stripe-onboarding-plan'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

/** Stripe's own page only: anything else in this text would read as phishing. */
const STRIPE_PAY_PAGE = /^https:\/\/invoice\.stripe\.com\/\S+$/

/** Plain characters only (straight apostrophes), so it stays the cheap SMS encoding. */
export function cardUpdateText(o: { name: string | null; amount: string; url: string }): string {
  return `Hi ${firstName(o.name) || 'there'}, it's Lead Genisys. Your ${o.amount} website payment didn't go through. You can pay with a different card here, on Stripe's secure page, and we'll use that card from then on: ${o.url} Questions? Just reply to this text. Reply STOP to opt out.`
}

/** An open subscription invoice whose payment has failed at least once, as read from Stripe. */
export type FailedInvoice = {
  id: string
  customerId: string | null
  subscriptionId: string | null
  name: string | null
  email: string | null
  phone: string | null
  amount: string
  url: string | null
  createdMs: number
  attempts: number
}

const idOf = (v: unknown): string | null => str(v) ?? (isObj(v) ? str(v.id) : null)

/** The invoice's subscription: the old shape (invoice.subscription) or the new one (parent.subscription_details). */
function subscriptionOf(invoice: Obj): string | null {
  const parent = isObj(invoice.parent) ? invoice.parent : null
  const details = parent && isObj(parent.subscription_details) ? parent.subscription_details : null
  return idOf(invoice.subscription) ?? (details ? idOf(details.subscription) : null)
}

/** A Stripe invoice as a failed subscription payment, or null when it isn't one (test mode, paid, not tried yet, sent by hand). */
export function readFailedInvoice(invoice: unknown): FailedInvoice | null {
  if (!isObj(invoice)) return null
  const id = str(invoice.id)
  const subscriptionId = subscriptionOf(invoice)
  const attempts = typeof invoice.attempt_count === 'number' ? invoice.attempt_count : 0
  const due = typeof invoice.amount_remaining === 'number' ? invoice.amount_remaining : 0
  const created = typeof invoice.created === 'number' ? invoice.created : null
  if (!id || !subscriptionId || created === null || invoice.livemode !== true) return null
  if (invoice.status !== 'open' || invoice.collection_method !== 'charge_automatically') return null
  if (attempts < 1 || due <= 0) return null
  return {
    id,
    customerId: idOf(invoice.customer),
    subscriptionId,
    name: str(invoice.customer_name),
    email: str(invoice.customer_email),
    phone: str(invoice.customer_phone),
    amount: moneyLabel(due, str(invoice.currency) ?? 'USD'),
    url: str(invoice.hosted_invoice_url),
    createdMs: created * 1000,
    attempts,
  }
}

export type CardUpdateFacts = {
  /** What Stripe says the subscription is now; null when it couldn't be read. */
  subscriptionStatus: string | null
  cancelAtPeriodEnd: boolean
  /** The Hub has them as churned: their site already forwards to our sign-up page. */
  churned: boolean
  /** They texted STOP to a win-back. */
  optedOut: boolean
  /** A win-back message (the $150 offer) already went for this invoice: a full-price link after it would contradict it. */
  winbackSent: boolean
}

export type CardUpdatePlan = { send: true; to: string; message: string; firstName: string | null; lastName: string | null } | { send: false; why: string }

/** Whether this failed invoice gets the text. */
export function planCardUpdate(inv: FailedInvoice, f: CardUpdateFacts): CardUpdatePlan {
  if (f.subscriptionStatus !== 'past_due' && f.subscriptionStatus !== 'active') return { send: false, why: `the subscription is ${f.subscriptionStatus ?? 'unreadable'}` }
  if (f.cancelAtPeriodEnd) return { send: false, why: 'they are cancelling' }
  if (f.churned) return { send: false, why: 'the client is churned in the Hub' }
  if (f.optedOut) return { send: false, why: 'they texted STOP' }
  if (f.winbackSent) return { send: false, why: 'a win-back message already went for this invoice' }
  if (!inv.url || !STRIPE_PAY_PAGE.test(inv.url)) return { send: false, why: 'Stripe gave no payment page for the invoice' }
  const ten = digits10(inv.phone)
  if (!ten) return { send: false, why: inv.phone ? "their phone isn't a US number" : 'there is no phone number' }
  const { firstName: first, lastName } = splitName(inv.name)
  return { send: true, to: `+1${ten}`, message: cardUpdateText({ name: inv.name, amount: inv.amount, url: inv.url }), firstName: first, lastName }
}
