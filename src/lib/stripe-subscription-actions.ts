/**
 * Pause, resume and cancel a Stripe subscription from the Clients page's
 * subscriptions table. The read side (stripe-billing.ts) stays read-only.
 *
 * The key: a "Stripe Billing Write Key" in the Vault when there is one (the
 * entry win-back uses), else the Hub's own Stripe key ("Stripe Official
 * Restricted"), which Alex gave Subscriptions: Write in Stripe on 2026-12-19.
 * The buttons unlock only once Stripe confirms the key may write subscriptions.
 *
 *   pause         collection paused (pause_collection[behavior]=void): new
 *                 invoices are voided, nothing is charged, until resumed.
 *                 A bill that was already due keeps its retries.
 *   resume        collection back on.
 *   cancel_end    cancels when the current period (or trial) ends.
 *   undo_cancel   takes that back.
 *   cancel_now    cancels today (DELETE), no proration, no final invoice.
 */
import { createHash } from 'node:crypto'
import { firstSecret, STRIPE_KEY_ENTRIES } from '@/lib/stripe-onboarding'
import { invalidateBillingSnapshot } from '@/lib/stripe-billing'
import { WINBACK_WRITE_KEY_ENTRIES } from '@/lib/winback/engine'

/** A key of its own for writes, when the Vault has one (win-back's). */
export const SUBSCRIPTION_WRITE_KEY_ENTRIES = WINBACK_WRITE_KEY_ENTRIES
/** Else the Hub's main Stripe key, once it has Subscriptions: Write. Win-back never falls back to it. */
export const SUBSCRIPTION_FALLBACK_KEY_ENTRIES = STRIPE_KEY_ENTRIES
export const SUBSCRIPTION_ACTIONS = ['pause', 'resume', 'cancel_end', 'undo_cancel', 'cancel_now'] as const
export type SubscriptionAction = (typeof SUBSCRIPTION_ACTIONS)[number]

export const isSubscriptionAction = (v: unknown): v is SubscriptionAction => typeof v === 'string' && (SUBSCRIPTION_ACTIONS as readonly string[]).includes(v)
export const isSubscriptionId = (v: unknown): v is string => typeof v === 'string' && /^sub_[A-Za-z0-9]{6,}$/.test(v)

const STRIPE = 'https://api.stripe.com/v1'
type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
type Key = { name: string; value: string }

/** The key to pause and cancel with: the write key when the Vault has one, else the main Stripe key (null when neither). */
async function subscriptionKey(): Promise<Key | null> {
  return (await firstSecret(SUBSCRIPTION_WRITE_KEY_ENTRIES)) ?? (await firstSecret(SUBSCRIPTION_FALLBACK_KEY_ENTRIES))
}

const PROBE_TTL_MS = 60_000
let probe: { at: number; fingerprint: string; ok: boolean } | null = null

/**
 * Has this key got Subscriptions: Write? Asks Stripe to update a subscription
 * that can't exist: a key without the permission is refused (403) before the
 * lookup, a key with it gets "no such subscription" (404). Nothing changes.
 * Kept a minute; a Stripe hiccup isn't kept and reads as "not yet".
 */
async function canWriteSubscriptions(key: Key): Promise<boolean> {
  const fingerprint = createHash('sha256').update(key.value).digest('hex')
  if (probe && probe.fingerprint === fingerprint && Date.now() - probe.at < PROBE_TTL_MS) return probe.ok
  try {
    const res = await fetch(`${STRIPE}/subscriptions/sub_HubWriteCheck000000`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key.value}`, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: '',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    })
    await res.arrayBuffer().catch(() => null)
    if (res.status === 404 || res.status === 400) probe = { at: Date.now(), fingerprint, ok: true }
    else if (res.status === 401 || res.status === 403) probe = { at: Date.now(), fingerprint, ok: false }
    else return false
    return probe.ok
  } catch {
    return false
  }
}

export async function canChangeSubscriptions(): Promise<boolean> {
  const own = await firstSecret(SUBSCRIPTION_WRITE_KEY_ENTRIES)
  if (own) return true
  const main = await firstSecret(SUBSCRIPTION_FALLBACK_KEY_ENTRIES)
  return !!main && (await canWriteSubscriptions(main))
}

export type SubscriptionActionResult = { ok: true; status: string } | { ok: false; httpStatus: number; error: string }

export async function changeSubscription(id: string, action: SubscriptionAction): Promise<SubscriptionActionResult> {
  const key = await subscriptionKey()
  if (!key) return { ok: false, httpStatus: 409, error: `The Vault has no Stripe key ("${SUBSCRIPTION_FALLBACK_KEY_ENTRIES[0]}"), so nothing can be paused or cancelled from here.` }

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
      return { ok: false, httpStatus: denied ? 403 : 502, error: denied ? `The "${key.name}" key isn't allowed to change subscriptions — give it Subscriptions: Write in Stripe. (${msg})` : msg }
    }
    invalidateBillingSnapshot()
    return { ok: true, status: isObj(data) && typeof data.status === 'string' ? data.status : 'unknown' }
  } catch (err) {
    return { ok: false, httpStatus: 502, error: `Stripe couldn't be reached: ${err instanceof Error ? err.message : String(err)}` }
  }
}
