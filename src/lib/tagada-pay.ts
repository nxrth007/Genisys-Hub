/**
 * Tagada's Payments API, for one job: have a card's bank approve $1, then cancel it, so the 30-day free
 * trial starts on a card that works (Alex, 2026-12-31). src/lib/card-hold.ts runs the steps.
 *
 * NOTHING HERE CAN COLLECT MONEY, AND NOTHING MAY BE ADDED THAT DOES. The $1 is approved and cancelled,
 * never captured, never refunded, and the $297 is never taken against it. tests/card-hold.test.mjs reads this
 * folder's code and fails if a way to capture appears.
 *
 * The account's own key (the Vault's "Tagada Lead Genisys") reaches this API through Tagada's door for it, the
 * one their Node SDK uses; `mode: 'test'` is said per call, so the store itself stays live for the pay links.
 * Docs: https://docs.tagada.io/developers/payments-api
 */
import { firstSecret } from '@/lib/stripe-onboarding'
import { TAGADA_KEY_ENTRIES, TAGADA_STORE, TagadaUnavailable } from '@/lib/tagada'

const COMMERCE = 'https://api.tagada.io/api/public/v1'
const PAYMENTS = `${COMMERCE}/payments-v3`
const VERSION = '2026-11-01'
const TIMEOUT_MS = 15_000

export type PayMode = 'live' | 'test'

/** Tagada answered, and the answer is no: `code` is theirs (resource_not_found, store_not_enabled…). */
export class TagadaRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
  ) {
    super(message)
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

async function call(method: 'GET' | 'POST', url: string, o: { mode?: PayMode; body?: unknown; key?: string } = {}): Promise<Obj> {
  const secret = await firstSecret(TAGADA_KEY_ENTRIES)
  if (!secret) throw new TagadaUnavailable(`the Vault has no "${TAGADA_KEY_ENTRIES[0]}"`)
  let res: Response
  try {
    res = await fetch(url, {
      method,
      headers: {
        Authorization: `Bearer ${secret.value}`,
        Accept: 'application/json',
        ...(url.startsWith(PAYMENTS) ? { 'Payments-Version': VERSION } : {}),
        ...(o.mode === 'test' ? { 'Tagada-Payments-Mode': 'test' } : {}),
        // The same key for the same step: asking twice after a lost answer does it once.
        ...(o.key ? { 'Idempotency-Key': o.key } : {}),
        ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      body: method === 'POST' ? JSON.stringify(o.body ?? {}) : undefined,
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    throw new TagadaUnavailable(err instanceof Error && err.name === 'TimeoutError' ? "Tagada didn't answer in time" : "Tagada couldn't be reached")
  }
  const data: unknown = await res.json().catch(() => null)
  if (res.ok && isObj(data)) return data
  const error = isObj(data) && isObj(data.error) ? data.error : isObj(data) ? data : {}
  const code = typeof error.code === 'string' ? error.code : `http_${res.status}`
  const said = typeof error.message === 'string' ? error.message.slice(0, 200) : 'no explanation'
  const words = `Tagada answered ${res.status} (${code}): ${said}`
  if (res.ok || res.status === 429 || res.status >= 500 || code === 'idempotency_key_in_progress') throw new TagadaUnavailable(words)
  throw new TagadaRefused(words, res.status, code)
}

const path = (id: string): string => {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(id)) throw new TypeError('not a Tagada id')
  return id
}

export const createCustomer = (o: { mode: PayMode; email: string; firstName: string; lastName: string; key: string; metadata?: Record<string, string> }): Promise<Obj> =>
  call('POST', `${PAYMENTS}/customers`, { mode: o.mode, key: o.key, body: { store: TAGADA_STORE, email: o.email, first_name: o.firstName, ...(o.lastName ? { last_name: o.lastName } : {}), metadata: o.metadata ?? {} } })

/** The $1 the bank is asked to approve. `manual`: approved only. Nothing is collected unless someone captures it, and nobody can from here. */
export const createHold = (o: { mode: PayMode; cents: number; customer: string; reference: string; returnUrl: string; key: string; metadata?: Record<string, string>; shopper?: { ip?: string; user_agent?: string } }): Promise<Obj> =>
  call('POST', `${PAYMENTS}/payments`, {
    mode: o.mode,
    key: o.key,
    body: {
      amount: o.cents,
      currency: 'USD',
      store: TAGADA_STORE,
      customer: o.customer,
      purpose: 'signup',
      initiator: 'customer',
      capture_method: 'manual',
      // The same card pays the $297 when the 30 days end, without them there.
      future_usage: 'off_session',
      save_payment_method: true,
      merchant_reference: o.reference,
      description: 'Card check for the free trial. Cancelled right away, never collected.',
      return_url: o.returnUrl,
      ...(o.metadata ? { metadata: o.metadata } : {}),
      ...(o.shopper && (o.shopper.ip || o.shopper.user_agent) ? { shopper: o.shopper } : {}),
    },
  })

export const getPayment = (id: string, mode: PayMode): Promise<Obj> => call('GET', `${PAYMENTS}/payments/${path(id)}`, { mode })

/** Let the $1 go. */
export const cancelHold = (id: string, mode: PayMode, key: string): Promise<Obj> => call('POST', `${PAYMENTS}/payments/${path(id)}/cancel`, { mode, key })

export const getPaymentMethod = (id: string, mode: PayMode): Promise<Obj> => call('GET', `${PAYMENTS}/payment-methods/${path(id)}`, { mode })

/** Reads for the admin check: whether the key gets in, and which payment flow is on. */
export const listPayments = (mode: PayMode): Promise<Obj> => call('GET', `${PAYMENTS}/payments?store=${TAGADA_STORE}&limit=1`, { mode })
export const listPolicies = (mode: PayMode): Promise<Obj> => call('GET', `${PAYMENTS}/payment-policies?store=${TAGADA_STORE}`, { mode })

/** The $297 a month on the card the bank just approved, with its first charge when the free days end. */
export const createTrial = (o: { customer: string; priceId: string; days: number; instrument: string; key: string; metadata: Record<string, string> }): Promise<Obj> =>
  call('POST', `${COMMERCE}/subscriptions/create`, {
    key: o.key,
    body: {
      customerId: o.customer,
      priceId: o.priceId,
      storeId: TAGADA_STORE,
      currency: 'USD',
      quantity: 1,
      trialSettings: { trialPeriodDuration: o.days, trialPeriodDurationType: 'day' },
      defaultPaymentInstrumentId: o.instrument,
      metadata: o.metadata,
    },
  })
