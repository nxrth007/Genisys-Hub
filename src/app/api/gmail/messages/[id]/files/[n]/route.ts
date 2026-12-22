import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { readMailAttachment, readMailBody } from '@/lib/gmail'

/** GET — admin: one attached file of an email /api/gmail/search found (`n` = its place in `files`). Read-only. */
export const dynamic = 'force-dynamic'

const SAFE_INLINE = /^(image\/(png|jpe?g|gif|webp)|application\/pdf|text\/plain)$/i

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string; n: string }> }) {
  const denied = await requireAdmin()
  if (denied) return denied
  const { id, n } = await params
  const account = req.nextUrl.searchParams.get('account')?.trim().toLowerCase() || 'alex@leadgenisys.com'
  try {
    const file = /^\d+$/.test(n) ? (await readMailBody(account, id)).files[Number(n)] : undefined
    if (!file) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    // Anything that could run in the Hub's own origin (HTML, SVG) is downloaded, never shown inline.
    const inline = SAFE_INLINE.test(file.mime)
    return new NextResponse(new Uint8Array(await readMailAttachment(account, id, file.attachmentId)), {
      headers: {
        'Content-Type': inline ? file.mime : 'application/octet-stream',
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${file.name.replace(/[^\w. -]+/g, '_')}"`,
        'Cache-Control': 'private, max-age=3600',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    return NextResponse.json({ error: `Gmail didn’t give the file: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 })
  }
}
