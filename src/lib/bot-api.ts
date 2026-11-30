import type { NextRequest } from 'next/server'
import { withOwnerApi, type ExternalAuth } from '@/lib/external-api'
import { prisma } from '@/lib/prisma'
import { checkRateLimit } from '@/lib/rate-limit'

/**
 * Guard for machine (bot) endpoints: owner-minted DB token only (the
 * shared env token is refused by withOwnerApi), per-token rate limit,
 * and one audit line per call. These endpoints never return a secret.
 *
 * Mutating calls also write a BotApiAudit row carrying the token's name.
 */
export function withBotApi(
  name: string,
  handler: (req: NextRequest, auth: ExternalAuth) => Promise<unknown>,
  limitPerMinute = 30,
) {
  return withOwnerApi(async (req, auth) => {
    const rl = checkRateLimit(`bot:${name}:${auth.tokenId}`, limitPerMinute, 60_000)
    if (!rl.ok) {
      throw Object.assign(new Error('rate_limited'), { retryAfterMs: rl.retryAfterMs })
    }
    console.info(`[bot-api] ${name} token=${auth.tokenId} (${auth.name}) user=${auth.user?.email ?? '-'} q=${req.nextUrl.search.slice(0, 200)}`)
    const mutating = req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS'
    try {
      const data = await handler(req, auth)
      if (mutating) await writeBotAudit(auth, name, req, null)
      return data
    } catch (err) {
      if (mutating) await writeBotAudit(auth, name, req, err)
      throw err
    }
  })
}

async function writeBotAudit(auth: ExternalAuth, action: string, req: NextRequest, err: unknown): Promise<void> {
  const detail = (err instanceof Error ? err.message : err ? 'error' : 'ok').slice(0, 500)
  try {
    await prisma.botApiAudit.create({
      data: {
        tokenId: auth.tokenId.slice(0, 200),
        tokenName: auth.name.slice(0, 200),
        action: action.slice(0, 80),
        path: req.nextUrl.pathname.slice(0, 300),
        detail,
      },
    })
  } catch (writeErr) {
    console.error('[bot-api] audit log failed', writeErr)
  }
}

export function clampInt(raw: string | null, def: number, min: number, max: number): number {
  const n = Number(raw)
  return Number.isFinite(n) && raw !== null && raw !== '' ? Math.min(max, Math.max(min, Math.trunc(n))) : def
}
