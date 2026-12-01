import { NextRequest, NextResponse } from 'next/server'
import { claimClaudeAccess } from '@/lib/claude-access'
import { cleanClaimCode } from '@/lib/claude-access-plan'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'

/**
 * POST /api/public/claude-access/claim { code } — `node scripts/hub.mjs claim <code>` saving new
 * Claude access (src/lib/claude-access-plan.ts) when the browser it was made in won't let the page
 * copy. Public, because the computer claiming it isn't signed in yet; the code is the key: ~99 bits,
 * five minutes, one claim (the held sign-in is deleted as it's read), rate-limited per address.
 */
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  if (!checkRateLimit(`claude-claim:${clientIp(req)}`, 20, 10 * 60_000).ok || !checkRateLimit('claude-claim:all', 200, 60 * 60_000).ok) {
    return NextResponse.json({ error: 'Too many tries. Wait a few minutes.' }, { status: 429 })
  }
  const body = (await req.json().catch(() => null)) as { code?: unknown } | null
  const code = cleanClaimCode(typeof body?.code === 'string' ? body.code : null)
  if (!code) return NextResponse.json({ error: 'That isn’t a claim code.' }, { status: 400 })
  const cookie = await claimClaudeAccess(code)
  if (!cookie) {
    return NextResponse.json({ error: 'That code is wrong, already used, or older than 5 minutes. Press Create Claude access again.' }, { status: 404 })
  }
  return NextResponse.json({ ok: true, cookie })
}

/** A GET is someone checking the address is live. */
export function GET() {
  return NextResponse.json({ ok: true, endpoint: 'claude-access-claim', accepts: 'POST { code }' })
}
