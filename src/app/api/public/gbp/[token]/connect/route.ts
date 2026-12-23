import { NextRequest, NextResponse } from 'next/server'
import { getPublicOrigin } from '@/lib/drive'
import { GOOGLE_CALLBACK, pageAction, startConnect, STATE_COOKIE } from '@/lib/gbp-connect'

/**
 * POST /api/public/gbp/:token/connect — the owner's Connect Google page (src/lib/gbp-connect.ts).
 *   { action: 'start' }        they agreed: Google's sign-in address
 *   { action: 'pick', name }   which of their profiles is this business
 *   { action: 'disconnect' }   end it now
 * Public (no Hub account): the secret token is the access, for its own client only.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; name?: unknown }
  if (body.action !== 'start') {
    const out = await pageAction(token, body)
    return NextResponse.json(out, { status: out.ok ? 200 : 400 })
  }
  const origin = getPublicOrigin(req)
  const s = await startConnect(token, origin)
  if (!s) return NextResponse.json({ ok: false, error: 'Connecting isn’t open yet.' }, { status: 400 })
  const res = NextResponse.json({ ok: true, url: s.url })
  // Google's answer only counts in the browser that asked.
  res.cookies.set(STATE_COOKIE, s.cookie, { httpOnly: true, sameSite: 'lax', secure: origin.startsWith('https:'), path: GOOGLE_CALLBACK, maxAge: 3600 })
  return res
}
