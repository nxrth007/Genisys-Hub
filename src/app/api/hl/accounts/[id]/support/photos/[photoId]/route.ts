import { NextResponse } from 'next/server'
import { hlAccountGuard } from '@/lib/hl/http'
import { photoResponse } from '@/lib/support/request'
import { clientPhoto } from '@/lib/support/tickets'

/** GET: a photo on one of this sub-account's support tickets, for its own logins and Genisys. Never one on a private note. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string; photoId: string }> }) {
  const { id, photoId } = await params
  const guard = await hlAccountGuard(id)
  if (guard instanceof NextResponse) return guard
  const p = await clientPhoto(id, photoId)
  return p ? photoResponse(p) : NextResponse.json({ error: 'Photo not found' }, { status: 404 })
}
