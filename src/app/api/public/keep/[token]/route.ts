import { NextResponse, after } from 'next/server'
import { auth } from '@/auth'
import { answerKeep, noteOpened } from '@/lib/keep/pages'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'

/**
 * POST /api/public/keep/:token — a client's "keep your site" page:
 *   { opened: true }                                counts a visit
 *   { answer: 'yes', name, agreed, termsId }        "I agree, keep it going"
 *   { answer: 'no', note? }
 * Public (no Hub account); the secret token is the access, and it can only answer for its own client. Anyone
 * signed in to the Hub as Genisys is only looking: their visit isn't counted and they can't answer for a client.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const ip = clientIp(req)
  if (!checkRateLimit(`keep:${ip}`, 40, 10 * 60_000).ok) return NextResponse.json({ error: 'Too many tries. Wait a few minutes and try again.' }, { status: 429 })
  const role = ((await auth())?.user as { role?: string } | undefined)?.role
  const staff = role === 'admin' || role === 'member'
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>
  if (body.opened === true) {
    if (!staff) await noteOpened(token)
    return NextResponse.json({ ok: true })
  }
  if (body.answer !== 'yes' && body.answer !== 'no') return NextResponse.json({ error: 'Nothing to save.' }, { status: 400 })
  if (staff) return NextResponse.json({ error: 'You’re signed in as Genisys, so this is only a preview.' }, { status: 403 })
  const r = await answerKeep(token, { yes: body.answer === 'yes', name: body.name, agreed: body.agreed === true, termsId: body.termsId, note: body.note, ip: ip === 'unknown' ? null : ip, userAgent: req.headers.get('user-agent') })
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
  after(() => r.tell().catch((err) => console.error('[keep] team text failed:', err)))
  return NextResponse.json({ ok: true })
}
