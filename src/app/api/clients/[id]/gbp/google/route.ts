import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { gbpBoard } from '@/lib/gbp-setup'
import { chooseProfile, connectLink, connectView, disconnectGoogle, syncProfile } from '@/lib/gbp-connect'

/**
 * A client's Google connection (src/lib/gbp-connect.ts), staff only.
 *   GET  → where it stands, what was agreed, what we changed
 *   POST → { action: 'link' }        the owner's connect page
 *          { action: 'preview' }     what an update would do; changes nothing
 *          { action: 'sync' }        update their profile now
 *          { action: 'pick', name }  which profile is theirs
 *          { action: 'disconnect' }  end it
 */
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  return NextResponse.json(await connectView((await params).id), { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  if (!(await gbpBoard(id))) return NextResponse.json({ error: 'client not found' }, { status: 404 })
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; name?: unknown }
  const by = ((await auth())?.user?.email as string | undefined) ?? null
  if (body.action === 'link') return NextResponse.json({ link: await connectLink(id) })
  if (body.action === 'preview') return NextResponse.json(await syncProfile(id, { by, dry: true }))
  if (body.action === 'sync') return NextResponse.json(await syncProfile(id, { by }))
  if (body.action === 'pick') return NextResponse.json(await chooseProfile(id, body.name))
  if (body.action === 'disconnect') return NextResponse.json({ ok: await disconnectGoogle(id) })
  return NextResponse.json({ error: 'unknown action' }, { status: 400 })
}
