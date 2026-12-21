import { NextResponse } from 'next/server'
import { attachment } from '@/lib/site-changes/board'
import { LINKABLE_MIME, verifyFileLink } from '@/lib/site-changes/implement-plan'
import { linkSecret } from '@/lib/tracker/token'

/**
 * GET ?e=<expiry>&s=<signature> — no sign-in: a photo a client emailed with a website change, for
 * Lovable's agent to download when the Changes Board sends it the change. The signed link names one
 * ticket and one file and works for 3 days (src/lib/site-changes/implement-plan.ts). Pictures only
 * (PNG, JPEG, GIF, WebP), never a document; read from alex@leadgenisys.com's Gmail, read-only.
 */
export const dynamic = 'force-dynamic'

const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export async function GET(req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const { id, n } = await params
  const index = Number(n)
  if (!Number.isInteger(index) || index < 0 || index > 50) return notFound()
  const q = new URL(req.url).searchParams
  if (!verifyFileLink(id, index, q.get('e'), q.get('s'), Date.now(), linkSecret())) return notFound()
  try {
    const a = await attachment(id, index)
    if (!a || 'url' in a || !LINKABLE_MIME.test(a.mime)) return notFound()
    return new NextResponse(new Uint8Array(a.bytes), {
      headers: {
        'Content-Type': a.mime,
        'Content-Disposition': `inline; filename="${a.name.replace(/[^\w. -]+/g, '_')}"`,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
        'X-Robots-Tag': 'noindex',
      },
    })
  } catch {
    return NextResponse.json({ error: 'The file couldn’t be read.' }, { status: 502 })
  }
}
