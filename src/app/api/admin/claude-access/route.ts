import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { mintClaudeAccess } from '@/lib/claude-access'
import { sessionCookieName } from '@/lib/claude-access-plan'

/**
 * POST /api/admin/claude-access — Settings → API tokens → "Create Claude access"
 * (src/lib/claude-access-plan.ts). Admin only, from a browser sign-in: a Claude
 * sign-in can't make another one, so a copied one can't renew itself. Returns
 * the sign-in once, as the whole cookie; revoke it in the same list.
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
  const minted = await mintClaudeAccess({
    user: { id: user.id, name: user.name ?? null, email: user.email, role: user.role },
    cookieName,
    label: `Claude access — ${user.name || user.email}'s computer`,
  })
  return NextResponse.json({ ok: true, cookie: minted.cookie, claimCode: minted.claimCode, id: minted.id, expiresAt: minted.expiresAt.toISOString() })
}
