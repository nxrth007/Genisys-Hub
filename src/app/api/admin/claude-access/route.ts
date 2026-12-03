import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { mintClaudeAccess } from '@/lib/claude-access'
import { accessLabel, queueAccessLabel, sessionCookieName } from '@/lib/claude-access-plan'

/**
 * POST /api/admin/claude-access — Settings → API tokens → "Create full access", or with
 * { kind: "queue" } "Create queue-only access" for Claude's build worker (src/lib/claude-access-plan.ts).
 * Admin only, from a browser sign-in: a Claude sign-in can't make another one, so a copied one can't
 * renew itself. Returns the sign-in once, as the whole cookie and its value alone; revoke it in the
 * same list. Full access also gets a one-time claim code; queue-only access doesn't.
 */
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const denied = await requireAdmin()
  if (denied) return denied
  const session = await auth()
  const user = session?.user
  if (!user?.id || !user.email) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  if (user.viaClaude) {
    return NextResponse.json({ error: 'Claude access can’t make more Claude access. Make it from a browser sign-in.' }, { status: 403 })
  }
  const cookieName = sessionCookieName(
    req.cookies.getAll().map((c) => c.name),
    process.env.AUTH_URL,
  )
  // Named for the tool it's for ("Grok"), so each can be revoked on its own.
  const body = (await req.json().catch(() => null)) as { name?: unknown; kind?: unknown } | null
  const typed = typeof body?.name === 'string' ? body.name : null
  const queue = body?.kind === 'queue'
  const minted = await mintClaudeAccess({
    user: { id: user.id, name: user.name ?? null, email: user.email, role: user.role },
    cookieName,
    label: queue ? queueAccessLabel(typed) : accessLabel(typed, user.name || user.email),
    kind: queue ? 'queue' : 'full',
  })
  console.info(`[claude-access] ${queue ? 'queue-only' : 'full'} access made (${minted.id})`)
  return NextResponse.json({
    ok: true,
    kind: queue ? 'queue' : 'full',
    cookieName,
    cookie: minted.cookie,
    value: minted.value,
    claimCode: minted.claimCode,
    id: minted.id,
    expiresAt: minted.expiresAt.toISOString(),
  })
}
