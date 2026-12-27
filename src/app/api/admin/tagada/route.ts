import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { getTagadaOrderRaw, getTagadaSubscriptionRaw, listTagadaOrdersRaw, listTagadaSubscriptionsRaw, testTagadaKey } from '@/lib/tagada'

/**
 * What Tagada says about our store, for checking on payments. Admin only, read-only.
 * GET                       does the key work, the newest orders and subscriptions
 * GET ?email=…              the same for one customer
 * GET ?order=… | ?subscription=…   one of them, in full
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** Card tokens and the like never leave the server. */
const HIDDEN = /token|secret|fingerprint|cvc|password/i
function scrub(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(scrub)
  if (!v || typeof v !== 'object') return v
  return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, HIDDEN.test(k) && x != null ? '[hidden]' : scrub(x)]))
}

export async function GET(req: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  const q = req.nextUrl.searchParams
  const order = q.get('order')?.trim()
  const subscription = q.get('subscription')?.trim()
  const email = q.get('email')?.trim().toLowerCase() || undefined
  try {
    if (order) return NextResponse.json({ order: scrub(await getTagadaOrderRaw(order)) })
    if (subscription) return NextResponse.json({ subscription: scrub(await getTagadaSubscriptionRaw(subscription)) })
    const said = (p: Promise<unknown>) => p.then(scrub, (err: unknown) => ({ error: err instanceof Error ? err.message : String(err) }))
    const [key, orders, subscriptions] = await Promise.all([said(testTagadaKey()), said(listTagadaOrdersRaw({ email })), said(listTagadaSubscriptionsRaw({ email }))])
    return NextResponse.json({ key, orders, subscriptions })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 })
  }
}
