import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { listMailIds, readMailBody, readMailHead } from '@/lib/gmail'
import { driveLinks } from '@/lib/hl/photo-emails-plan'
import { clip, htmlToText } from '@/lib/site-changes/plan'

/**
 * GET /api/gmail/search?q=<Gmail search>&account=alex@leadgenisys.com&limit=10 — admin: a connected
 * mailbox searched live (the /emails page only has the last sync's copy, without attachments). Each
 * message comes with its text, its attached files and its Google Drive links. Read-only: nothing is
 * marked read.
 *   an attached file's bytes: GET /api/gmail/messages/<id>/files/<n>?account=…
 *   a Drive file's bytes:     GET /api/drive/stream?id=<id>&account=…
 */
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  const q = req.nextUrl.searchParams.get('q')?.trim()
  if (!q) return NextResponse.json({ error: 'Send ?q=, a Gmail search such as from:someone@example.com has:attachment' }, { status: 400 })
  const account = req.nextUrl.searchParams.get('account')?.trim().toLowerCase() || 'alex@leadgenisys.com'
  const limit = Math.min(25, Math.max(1, Number(req.nextUrl.searchParams.get('limit')) || 10))
  try {
    const messages = []
    for (const { id } of await listMailIds(account, q, limit)) {
      const [head, body] = await Promise.all([readMailHead(account, id), readMailBody(account, id)])
      messages.push({
        id,
        threadId: head.threadId,
        from: head.from,
        subject: head.subject,
        date: head.date.toISOString(),
        text: clip((body.text || htmlToText(body.html)).trim()),
        files: body.files.map((f, n) => ({ n, name: f.name, mime: f.mime, size: f.size })),
        driveLinks: driveLinks(`${body.text}\n${body.html}`),
      })
    }
    return NextResponse.json({ account, messages })
  } catch (err) {
    return NextResponse.json({ error: `Gmail didn’t answer: ${err instanceof Error ? err.message : String(err)}` }, { status: 502 })
  }
}
