/**
 * Tagada's Commerce API, read-only: orders and subscriptions on our store ("Lead Genisys"), which
 * takes the cards since 2026-12-27.
 *
 * The key is a Vault entry, sent as a Bearer token. Its role in Tagada is Admin, so it could also
 * refund and cancel: keep this file to reads. It never appears in an error or a log. Docs: https://docs.tagada.io/developers/commerce-api
 */
import { firstSecret } from '@/lib/stripe-onboarding'

export const TAGADA_KEY_ENTRIES = ['Tagada Lead Genisys', 'Tagada API Key']
export const TAGADA_STORE = 'store_b8157330bf18'
const BASE = 'https://api.tagada.io/api/public/v1'
const TIMEOUT_MS = 12_000

/** The Vault has no key, or Tagada didn't answer: never the same as "not a customer". */
export class TagadaUnavailable extends Error {}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

export async function tagadaConfigured(): Promise<boolean> {
  return !!(await firstSecret(TAGADA_KEY_ENTRIES))
}

/** Tagada asked for something. A 404 is null; anything else that isn't an answer throws TagadaUnavailable. */
async function ask(method: 'GET' | 'POST', path: string, body?: unknown): Promise<unknown> {
  const key = await firstSecret(TAGADA_KEY_ENTRIES)
  if (!key) throw new TagadaUnavailable(`the Vault has no "${TAGADA_KEY_ENTRIES[0]}"`)
  let res: Response
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { Authorization: `Bearer ${key.value}`, Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    throw new TagadaUnavailable(err instanceof Error && err.name === 'TimeoutError' ? "Tagada didn't answer in time" : "Tagada couldn't be reached")
  }
  if (res.status === 404) return null
  const data: unknown = await res.json().catch(() => null)
  if (!res.ok) {
    const said = isObj(data) && typeof data.message === 'string' ? `: ${data.message.slice(0, 200)}` : ''
    throw new TagadaUnavailable(`Tagada answered ${res.status}${said}`)
  }
  return data
}

/** The rows of a list answer, whichever name they came under. */
function rows(data: unknown): unknown[] {
  if (Array.isArray(data)) return data
  if (!isObj(data)) return []
  for (const k of ['items', 'data', 'orders', 'subscriptions', 'results']) {
    if (Array.isArray(data[k])) return data[k] as unknown[]
    if (isObj(data[k])) return rows(data[k])
  }
  return []
}

/** Whether the key works, without reading anyone's details. */
export const testTagadaKey = (): Promise<unknown> => ask('POST', '/auth/test', {})

/** One order as Tagada sends it, or null when it has no such order. */
export async function getTagadaOrderRaw(orderId: string): Promise<unknown> {
  return ask('GET', `/orders/${encodeURIComponent(orderId)}`)
}

/** The store's newest orders, or those of one email. */
export async function listTagadaOrdersRaw(o: { email?: string; pageSize?: number } = {}): Promise<unknown[]> {
  return rows(
    await ask('POST', '/orders/list', {
      sortBy: { field: 'orders.createdAt', direction: 'desc' },
      pagination: { page: 1, pageSize: o.pageSize ?? 50 },
      filters: { 'stores.id': [TAGADA_STORE], ...(o.email ? { 'customer.email': { condition: 'equals', value: o.email } } : {}) },
    }),
  )
}

export async function getTagadaSubscriptionRaw(subscriptionId: string): Promise<unknown> {
  return ask('GET', `/subscriptions/${encodeURIComponent(subscriptionId)}`)
}

/** The store's newest subscriptions, or those whose email contains `email` (Tagada has no "equals" here). */
export async function listTagadaSubscriptionsRaw(o: { email?: string; perPage?: number } = {}): Promise<unknown[]> {
  return rows(
    await ask('POST', '/subscriptions/list', {
      page: 1,
      per_page: o.perPage ?? 100,
      sort: 'subscriptions.createdAt',
      sort_order: 'desc',
      filters: { storeIds: [TAGADA_STORE], ...(o.email ? { customerEmail: { condition: 'contains', value: o.email } } : {}) },
    }),
  )
}
