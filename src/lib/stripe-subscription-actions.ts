/**
 * Pause, resume and cancel a Stripe subscription from the Clients page's
 * subscriptions table. The read side (stripe-billing.ts) stays read-only;
 * these writes use the same Vault entry win-back uses, "Stripe Billing Write
 * Key" (a restricted key with Subscriptions: Write), so one key unlocks both.
 *
 *   pause         collection paused (pause_collection[behavior]=void): new
 *                 invoices are voided, nothing is charged, until resumed.
 *                 A bill that was already due keeps its retries.
 *   resume        collection back on.
 *   cancel_end    cancels when the current period (or trial) ends.
 *   undo_cancel   takes that back.
 *   cancel_now    cancels today (DELETE), no proration, no final invoice.
 */
import { firstSecret } from '@/lib/stripe-onboarding'
import { invalidateBillingSnapshot } from '@/lib/stripe-billing'
import { WINBACK_WRITE_KEY_ENTRIES } from '@/lib/winback/engine'

export const SUBSCRIPTION_WRITE_KEY_ENTRIES = WINBACK_WRITE_KEY_ENTRIES
export const SUBSCRIPTION_ACTIONS = ['pause', 'resume', 'cancel_end', 'undo_cancel', 'cancel_now'] as const
export type SubscriptionAction = (typeof SUBSCRIPTION_ACTIONS)[number]

export const isSubscriptionAction = (v: unknown): v is SubscriptionAction => typeof v === 'string' && (SUBSCRIPTION_ACTIONS as readonly string[]).includes(v)
export const isSubscriptionId = (v: unknown): v is string => typeof v === 'string' && /^sub_[A-Za-z0-9]{6,}$/.test(v)

const STRIPE = 'https://api.stripe.com/v1'
type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

export async function canChangeSubscriptions(): Promise<boolean> {
  return !!(await firstSecret(SUBSCRIPTION_WRITE_KEY_ENTRIES))
}

export type SubscriptionActionResult = { ok: true; status: string } | { ok: false; httpStatus: number; error: string }

export async function changeSubscription(id: string, action: SubscriptionAction): Promise<SubscriptionActionResult> {
  const key = await firstSecret(SUBSCRIPTION_WRITE_KEY_ENTRIES)
  if (!key) return { ok: false, httpStatus: 409, error: `Add a "${SUBSCRIPTION_WRITE_KEY_ENTRIES[0]}" to the Vault (a Stripe restricted key with Subscriptions: Write) to pause or cancel from here.` }

  const path = `/subscriptions/${encodeURIComponent(id)}`
  let method: 'POST' | 'DELETE' = 'POST'
  let params: Record<string, string> = {}
  if (action === 'pause') params = { 'pause_collection[behavior]': 'void' }
  else if (action === 'resume') params = { pause_collection: '' }
  else if (action === 'cancel_end') params = { cancel_at_period_end: 'true' }
  else if (action === 'undo_cancel') params = { cancel_at_period_end: 'false' }
  else {
    method = 'DELETE'
    params = { invoice_now: 'false', prorate: 'false' }
  }

  try {
    const res = await fetch(`${STRIPE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key.value}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': `hub-sub-${action}-${crypto.randomUUID()}` },
      body: new URLSearchParams(params).toString(),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
    const data: unknown = await res.json().catch(() => ({}))
    if (!res.ok) {
      const msg = isObj(data) && isObj(data.error) && typeof data.error.message === 'string' ? data.error.message.slice(0, 300) : `Stripe answered ${res.status}`
      const denied = res.status === 401 || res.status === 403
      return { ok: false, httpStatus: denied ? 403 : 502, error: denied ? `The "${key.name}" key isn't allowed to change subscriptions — it needs Subscriptions: Write. (${msg})` : msg }
    }
    invalidateBillingSnapshot()
    return { ok: true, status: isObj(data) && typeof data.status === 'string' ? data.status : 'unknown' }
  } catch (err) {
    return { ok: false, httpStatus: 502, error: `Stripe couldn't be reached: ${err instanceof Error ? err.message : String(err)}` }
  }
}
