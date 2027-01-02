import { NextResponse } from 'next/server'
import { openFirstLogin } from '@/lib/hl/first-login'
import { hlError } from '@/lib/hl/http'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'

/**
 * POST { token }: a new client opened the link to their first login (/login/start/<token>). Answers whether
 * their account is still being set up, and what to show once it is. The page asks every few seconds until then.
 */
export async function POST(req: Request) {
  if (!checkRateLimit(`hl-start:${clientIp(req)}`, 150, 15 * 60_000).ok) return NextResponse.json({ error: 'Too many tries. Wait a few minutes and try again.' }, { status: 429 })
  const body = (await req.json().catch(() => null)) as { token?: unknown } | null
  try {
    return NextResponse.json(await openFirstLogin(typeof body?.token === 'string' ? body.token : ''))
  } catch (err) {
    return hlError(err, 'open a first login')
  }
}
