import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { completedCheckoutsSince, StripeUnavailable } from '@/lib/stripe-onboarding'
import { checkoutConsentReport } from '@/lib/stripe-onboarding-plan'

/**
 * GET /api/admin/stripe/checkout-consent?since=YYYY-MM-DD
 *
 * Whether each completed sign-up checkout at free.leadgenisys.com showed the Terms of Service box
 * and whether Stripe saved the tick (Alex, 2026-11-30: prove the box the checkout has asked for
 * since 2026-11-20 is really recorded, since a dispute packet relies on it). Read-only, admin only.
 * `since` defaults to 2026-11-16, when the signup went live, so the change shows.
 */
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  const raw = new URL(req.url).searchParams.get('since') ?? '2026-11-16'
  const since = Date.parse(raw)
  if (!Number.isFinite(since)) return NextResponse.json({ error: 'since must be a date, like 2026-11-20' }, { status: 400 })
  try {
    return NextResponse.json(checkoutConsentReport(await completedCheckoutsSince(since), new Date(since).toISOString()))
  } catch (err) {
    if (err instanceof StripeUnavailable) return NextResponse.json({ error: err.message }, { status: 503 })
    throw err
  }
}
