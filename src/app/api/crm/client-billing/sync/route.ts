import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { syncClientBilling } from '@/lib/client-billing'

/**
 * POST /api/crm/client-billing/sync — "Sync billing" on /crm/clients.
 * Reads every Whop membership and writes each client's billing status now,
 * instead of waiting for the hourly run. Read-only on Whop.
 */
export async function POST() {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  try {
    const r = await syncClientBilling()
    return NextResponse.json(r, { status: r.ok ? 200 : 503 })
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : 'Billing sync failed' }, { status: 502 })
  }
}
