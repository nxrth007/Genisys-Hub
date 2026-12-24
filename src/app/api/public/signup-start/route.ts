import { NextRequest, NextResponse } from 'next/server'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'
import { saveStart, startRefused } from '@/lib/whop-signup'
import { readStart } from '@/lib/whop-signup-plan'

/**
 * POST /api/public/signup-start: free.leadgenisys.com (nxrth007/freesysystems, src/lib/whop-signup.ts)
 * says who just pressed the button, before Whop's checkout opens:
 *
 *   { name, email, phone, signup_id, terms_accepted_at, terms_version, terms_text, device_id? }
 *
 *   200 { ok: true }     carry on to the checkout
 *   409 { error }        this email has an account, or used its trial: the page shows the words
 *   400 { error }        something's missing: the page shows the words
 *
 * The Hub keeps what they agreed to (words, version, time, address, browser) for good, as proof in a
 * dispute, and texts them if they never finish (src/lib/whop-signup-texts.ts). Any other answer, or none,
 * and the page opens the checkout anyway: a sign-up is never lost to the Hub being down. Public,
 * since the page's visitors have no login: it answers only the page's own origins and is
 * rate-limited.
 */

export const dynamic = 'force-dynamic'

const ORIGINS = [/^https:\/\/free\.leadgenisys\.com$/, /^https:\/\/[a-z0-9-]+\.lovable\.app$/, /^https:\/\/[a-z0-9-]+\.lovableproject\.com$/]
if (process.env.NODE_ENV !== 'production') ORIGINS.push(/^http:\/\/localhost(:\d+)?$/)

const allowedOrigin = (req: NextRequest) => {
  const origin = req.headers.get('origin')
  return origin && ORIGINS.some((re) => re.test(origin)) ? origin : null
}
const cors = (origin: string | null): Record<string, string> =>
  origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {}

export function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: cors(allowedOrigin(req)) })
}

export async function POST(req: NextRequest) {
  const origin = allowedOrigin(req)
  const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { ...cors(origin), 'Cache-Control': 'no-store' } })
  if (!origin) return json({ error: 'forbidden' }, 403)
  const ip = clientIp(req)
  if (!checkRateLimit(`signup-start:${ip}`, 20, 10 * 60_000).ok || !checkRateLimit('signup-start:all', 600, 60 * 60_000).ok) return json({ busy: true }, 429)

  const read = readStart(await req.json().catch(() => null), { now: Date.now(), ip, userAgent: req.headers.get('user-agent') })
  if (!read.ok) return json({ error: read.error }, 400)
  try {
    const refused = await startRefused(read.start.email)
    if (refused) {
      console.log(`[signup-start] ${read.start.email}: refused (${refused})`)
      return json({ error: refused }, 409)
    }
    await saveStart(read.start)
    return json({ ok: true })
  } catch (err) {
    console.error('[signup-start]', err)
    return json({ busy: true }, 503)
  }
}
