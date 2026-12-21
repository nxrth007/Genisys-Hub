import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { addTicket, board } from '@/lib/site-changes/board'

/**
 * Sites → Changes Board (src/lib/site-changes). Staff only.
 *
 * GET [?clientId=] — the tickets (open ones, and done or parked ones from the last 45 days), the
 * clients for the pickers, the last scan and whether one is running.
 *
 * POST { clientId, summary, details?, page?, quote? } — add a ticket by hand. It goes to To do.
 */
export const dynamic = 'force-dynamic'

export async function GET(req: Request) {
  const denied = await requireStaff()
  if (denied) return denied
  const clientId = new URL(req.url).searchParams.get('clientId')
  return NextResponse.json(await board({ clientId }))
}

export async function POST(req: Request) {
  const denied = await requireStaff()
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'send { "clientId": "…", "summary": "…" }' }, { status: 400 })
  const session = await auth()
  const res = await addTicket(body, session?.user?.name || session?.user?.email || 'staff')
  return res.ok ? NextResponse.json(res.ticket) : NextResponse.json({ error: res.error }, { status: res.status })
}
