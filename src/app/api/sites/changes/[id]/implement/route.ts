import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin, requireStaff } from '@/lib/auth-helpers'
import { checkTicket, draftForLovable, publishTicket, sendToLovable } from '@/lib/site-changes/implement'

/**
 * POST — a Changes Board ticket's Implement (src/lib/site-changes/implement.ts):
 *   { action: 'draft' } — staff: Claude writes the instruction for Lovable (cents of Claude, nothing sent).
 *   { action: 'send', instruction } — admin: send it to the client's Lovable project (costs Lovable
 *     credits; nothing goes live). The ticket moves to Lovable working.
 *   { action: 'check' } — staff: ask Lovable now instead of waiting for the next minute's check.
 *   { action: 'publish' } — admin: put the project's latest version live, as Publish → Update in Lovable.
 * Answers the ticket as the board shows it.
 */
export const dynamic = 'force-dynamic'
// A publish follows Lovable's deployment for its first ~20 seconds; a send checks the live site first.
export const maxDuration = 300

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null
  const action = body?.action
  if (action !== 'draft' && action !== 'send' && action !== 'check' && action !== 'publish') {
    return NextResponse.json({ error: 'send { "action": "draft" | "send" | "check" | "publish" }' }, { status: 400 })
  }
  // Lovable credits and going live are admin presses, as on the live-site edit route.
  const denied = action === 'send' || action === 'publish' ? await requireAdmin() : await requireStaff()
  if (denied) return denied
  const { id } = await params
  const session = await auth()
  const by = session?.user?.name || session?.user?.email || 'staff'
  const res =
    action === 'draft' ? await draftForLovable(id, by) : action === 'send' ? await sendToLovable(id, body!, by) : action === 'check' ? await checkTicket(id, by) : await publishTicket(id, by)
  return res.ok ? NextResponse.json(res.ticket) : NextResponse.json({ error: res.error }, { status: res.status })
}
