import { createHash, randomBytes } from 'node:crypto'
import { encode } from 'next-auth/jwt'
import { prisma } from '@/lib/prisma'
import { CLAUDE_ACCESS_DAYS, CLAUDE_ACCESS_SCOPE } from '@/lib/claude-access-plan'

/**
 * Mint Claude access for the admin asking (src/lib/claude-access-plan.ts says what it is): a row in
 * the API tokens list, and a session token sealed with the Hub's own AUTH_SECRET for `cookieName`,
 * carrying the admin's identity and the row's id (`claudeAccess`). Returned once, as the whole
 * cookie ("name=value"); only the row is kept.
 */
export async function mintClaudeAccess(o: {
  user: { id: string; name: string | null; email: string; role: string }
  cookieName: string
  label: string
}): Promise<{ cookie: string; id: string; expiresAt: Date }> {
  // Exactly as Auth.js reads it (next-auth/lib/env.js), untrimmed, or the Hub couldn't open its own seal.
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error('The Hub has no AUTH_SECRET, so it cannot make a sign-in.')
  const expiresAt = new Date(Date.now() + CLAUDE_ACCESS_DAYS * 86_400_000)
  const row = await prisma.apiToken.create({
    data: {
      name: o.label,
      // The row is found by id from inside the sign-in; this hash only fills the unique column (no one holds its plaintext).
      tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
      prefix: 'claude',
      scope: CLAUDE_ACCESS_SCOPE,
      createdById: o.user.id,
      expiresAt,
    },
  })
  const value = await encode({
    token: {
      sub: o.user.id,
      id: o.user.id,
      name: o.user.name,
      email: o.user.email,
      role: o.user.role,
      clientId: null,
      mustChangePassword: false,
      claudeAccess: row.id,
    },
    secret,
    salt: o.cookieName,
    maxAge: CLAUDE_ACCESS_DAYS * 86_400,
  })
  return { cookie: `${o.cookieName}=${value}`, id: row.id, expiresAt }
}
