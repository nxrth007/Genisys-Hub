import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { firstLoginView, setFirstLogin } from '@/lib/hl/first-login'

/**
 * New clients' first Genisys OS login, right after the onboarding form (src/lib/hl/first-login.ts). Admin only.
 * GET → whether it's on, and the last 30 with how their text and email went.
 * POST { action: 'on' | 'off' } → do it for each new client, or stop. Links already sent keep working.
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied
  return NextResponse.json(await firstLoginView())
}

export async function POST(req: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as { action?: unknown } | null
  if (body?.action !== 'on' && body?.action !== 'off') return NextResponse.json({ error: 'Send { action: "on" | "off" }.' }, { status: 400 })
  await setFirstLogin(body.action === 'on')
  return NextResponse.json({ on: body.action === 'on' })
}
