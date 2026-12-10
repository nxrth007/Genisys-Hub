import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { clearListingByHand, gbpBoard, lookupExistingListing, markVerified, publicSetupLink, saveGbpBoard, sendNowOrQueue, sendVerificationChecklist, setListingByHand } from '@/lib/gbp-setup'

/**
 * The Google Business Profile board for a client (src/lib/gbp-setup.ts).
 *   GET  → kit prefill, saved edits, status, Maps search, texts sent
 *   PUT  → save { values?, status?, remind? }
 *   POST → { action: 'lookup' } search Google Maps for an existing listing (not while one is set by hand)
 *          { action: 'set_listing', placeId?, cid? } set their listing by hand: the setup page shows it, searches leave it
 *          { action: 'clear_listing' } drop the hand-set listing, so Maps is searched again
 *          { action: 'text' } text the owner the verification checklist
 *          { action: 'verified', profileUrl?, reviewUrl? } record it and push the links
 *          { action: 'send_instructions' } text + email the owner their setup page link (queued for the morning at night)
 *          { action: 'public_link' } the client's setup page link (made once)
 * Staff only, like the A2P board.
 */

async function who(): Promise<string | null> {
  const s = await auth()
  return (s?.user?.email as string | undefined) ?? null
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  const board = await gbpBoard(id)
  if (!board) return NextResponse.json({ error: 'client not found' }, { status: 404 })
  return NextResponse.json(board)
}

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as { values?: unknown; status?: unknown; remind?: unknown }
  if (!(await gbpBoard(id))) return NextResponse.json({ error: 'client not found' }, { status: 404 })
  return NextResponse.json({ state: await saveGbpBoard(id, body, await who()) })
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; profileUrl?: unknown; reviewUrl?: unknown; placeId?: unknown; cid?: unknown }
  if (!(await gbpBoard(id))) return NextResponse.json({ error: 'client not found' }, { status: 404 })
  const by = await who()
  if (body.action === 'lookup') return NextResponse.json({ lookup: await lookupExistingListing(id) })
  if (body.action === 'set_listing') {
    const out = await setListingByHand(id, { placeId: body.placeId, cid: body.cid }, by)
    return NextResponse.json(out, { status: out.ok ? 200 : 400 })
  }
  if (body.action === 'clear_listing') return NextResponse.json({ ok: await clearListingByHand(id, by) })
  if (body.action === 'text') return NextResponse.json(await sendVerificationChecklist(id, by))
  if (body.action === 'verified') return NextResponse.json(await markVerified(id, body, by))
  if (body.action === 'send_instructions') return NextResponse.json(await sendNowOrQueue(id, by))
  if (body.action === 'public_link') return NextResponse.json({ link: await publicSetupLink(id) })
  return NextResponse.json({ error: 'unknown action' }, { status: 400 })
}
