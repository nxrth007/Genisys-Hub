import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { SIGNUP_OFFER, WHOP_TRIAL_PLAN } from '@/lib/signup-offer'
import { tagadaMembers } from '@/lib/tagada-signup'
import { listStarts, startRefused, whopEmailMember, whopMemberships, whopPaymentMember } from '@/lib/whop-signup'
import { fromSignupPage, hasJoined } from '@/lib/whop-signup-plan'

/**
 * Sign-ups at free.leadgenisys.com on Whop and Tagada, for checking on them. Admin only, read-only.
 * GET                  who started (what they typed and agreed to, and whether they paid) and who's a member
 * GET ?payment=pay_…   what the onboarding form would be told about this payment
 * GET ?email=…         the same for an email, and whether it could start a new $1 month
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  const q = req.nextUrl.searchParams
  const payment = q.get('payment')?.trim()
  const email = q.get('email')?.trim().toLowerCase()
  try {
    if (payment) return NextResponse.json({ payment, answer: await whopPaymentMember(payment, 200) })
    if (email) return NextResponse.json({ email, answer: await whopEmailMember(email), startRefused: await startRefused(email) })
    const [starts, all, tagada] = await Promise.all([listStarts(), whopMemberships({ fresh: true }), tagadaMembers({ fresh: true })])
    return NextResponse.json({
      offer: SIGNUP_OFFER,
      plan: WHOP_TRIAL_PLAN,
      starts: starts.slice(0, 200).map((s) => ({ ...s, joined: hasJoined([...all, ...tagada], s) })),
      members: all.filter(fromSignupPage),
      membershipsSeen: all.length,
      onTagada: tagada,
    })
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 })
  }
}
