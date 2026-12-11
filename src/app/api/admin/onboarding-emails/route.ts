import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { onboardingReminders } from '@/lib/onboarding-emails'

/**
 * The onboarding reminder emails (src/lib/onboarding-emails.ts). Admin only.
 * GET: everyone on a Stripe trial with no onboarding form, and what the reminders would do now
 *   (nothing is sent).
 * POST { send: true, catchUp: true }: send what's due, including the first reminder to the backlog
 *   (people who signed up before the automation started). Without `send: true` it's the same list
 *   as GET, worded as what would go.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied
  return NextResponse.json(await onboardingReminders({ send: false, catchUp: true }))
}

export async function POST(req: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  const session = await auth()
  const body = (await req.json().catch(() => null)) as { send?: unknown; catchUp?: unknown } | null
  const send = body?.send === true
  const out = await onboardingReminders({ send, catchUp: body?.catchUp === true })
  if (send) console.log(`[onboarding-emails] ${session?.user?.email ?? 'an admin'} ran the reminders: ${out.rows.filter((r) => r.status === 'sent').length} sent`)
  return NextResponse.json(out)
}
