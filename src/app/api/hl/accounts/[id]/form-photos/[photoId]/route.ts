import { NextResponse } from 'next/server'
import { formPhotoFile } from '@/lib/hl/form-photos'
import { hlAccountGuard } from '@/lib/hl/http'

type Ctx = { params: Promise<{ id: string; photoId: string }> }

/**
 * GET: a photo a visitor sent with a website form or chat, for Genisys and the sub-account's own logins.
 * Its bytes never change, so the browser keeps it, but only that person's browser ("private").
 */
export async function GET(_req: Request, { params }: Ctx) {
  const { id, photoId } = await params
  const guard = await hlAccountGuard(id)
  if (guard instanceof NextResponse) return guard
  const p = await formPhotoFile(id, photoId, { admin: guard.admin })
  if (!p) return NextResponse.json({ error: 'Photo not found' }, { status: 404 })
  return new Response(new Uint8Array(p.content), {
    headers: {
      'content-type': p.mimeType,
      'content-length': String(p.sizeBytes),
      'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  })
}
