import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/auth-helpers'
import { attachment } from '@/lib/site-changes/board'

/**
 * GET — staff: one of a Changes Board ticket's attachments. An emailed file is read from
 * alex@leadgenisys.com's Gmail (read-only); a texted photo is GHL's own link.
 */
export const dynamic = 'force-dynamic'

const SAFE_INLINE = /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain)$/i

export async function GET(_req: Request, { params }: { params: Promise<{ id: string; n: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id, n } = await params
  const index = Number(n)
  if (!Number.isInteger(index) || index < 0) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const a = await attachment(id, index)
    if (!a) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if ('url' in a) return NextResponse.redirect(a.url)
    // Anything that could run in the Hub's own origin (HTML, SVG) is downloaded, never shown inline.
    const inline = SAFE_INLINE.test(a.mime)
    return new NextResponse(new Uint8Array(a.bytes), {
      headers: {
        'Content-Type': inline ? a.mime : 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${a.name.replace(/[^\w. -]+/g, '_')}"`,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    return NextResponse.json({ error: `Gmail didn’t give the file: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 })
  }
}
