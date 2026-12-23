import { NextRequest, NextResponse } from 'next/server'
import { getPublicOrigin } from '@/lib/drive'
import { finishConnect, GOOGLE_CALLBACK, STATE_COOKIE } from '@/lib/gbp-connect'

/**
 * GET: Google's sign-in coming back from Connect Google (src/lib/gbp-connect.ts). Public: the signed state,
 * tied to a cookie in the browser that started it, is the access. Register this address in the Google app.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams
  const to = await finishConnect(getPublicOrigin(req), { code: q.get('code'), state: q.get('state'), error: q.get('error'), cookie: req.cookies.get(STATE_COOKIE)?.value ?? null })
  const res = NextResponse.redirect(to)
  res.cookies.set(STATE_COOKIE, '', { path: GOOGLE_CALLBACK, maxAge: 0 })
  return res
}
