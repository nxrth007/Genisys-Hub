import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { editTicket } from '@/lib/site-changes/board'

/**
 * PATCH { status?, parkReason?, summary?, details?, page?, clientId? } — staff: move a Changes
 * Board ticket (parking needs a parkReason: needs_info | not_a_change | duplicate | other),
 * reword it, or say whose it is. Every edit is kept in the ticket's history.
 */
export const dynamic = 'force-dynamic'

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  if (!body) return NextResponse.json({ error: 'send { "status": "todo" }' }, { status: 400 })
  const session = await auth()
  const res = await editTicket(id, body, session?.user?.name || session?.user?.email || 'staff')
  return res.ok ? NextResponse.json(res.ticket) : NextResponse.json({ error: res.error }, { status: res.status })
}
