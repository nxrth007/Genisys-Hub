import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/auth-helpers'
import { photoResponse } from '@/lib/support/request'
import { teamPhoto } from '@/lib/support/tickets'

/** GET — staff: a photo on a support ticket, private notes included. */
export async function GET(_req: Request, { params }: { params: Promise<{ photoId: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const p = await teamPhoto((await params).photoId)
  return p ? photoResponse(p) : NextResponse.json({ error: 'Photo not found' }, { status: 404 })
}
