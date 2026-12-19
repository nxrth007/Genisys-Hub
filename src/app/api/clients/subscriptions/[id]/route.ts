import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { changeSubscription, isSubscriptionAction, isSubscriptionId } from '@/lib/stripe-subscription-actions'

/**
 * POST /api/clients/subscriptions/<sub_…>  { action }
 *
 * Pause, resume or cancel one Stripe subscription from the Clients page's
 * subscriptions table. action: pause | resume | cancel_end | undo_cancel |
 * cancel_now (see lib/stripe-subscription-actions). Staff only (admin +
 * member). Uses the "Stripe Billing Write Key" when the Vault has one, else
 * the Hub's Stripe key (it needs Subscriptions: Write).
 */

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await ctx.params
  if (!isSubscriptionId(id)) return NextResponse.json({ error: 'Not a Stripe subscription id' }, { status: 400 })
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null
  if (!isSubscriptionAction(body?.action)) return NextResponse.json({ error: 'action must be pause, resume, cancel_end, undo_cancel or cancel_now' }, { status: 400 })

  const session = await auth()
  const who = session?.user?.email ?? session?.user?.id ?? 'unknown'
  const result = await changeSubscription(id, body.action)
  console.info(`[clients/subscriptions] ${who} ${body.action} ${id}: ${result.ok ? `ok (${result.status})` : `failed — ${result.error}`}`)
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.httpStatus })
  return NextResponse.json({ ok: true, status: result.status })
}
