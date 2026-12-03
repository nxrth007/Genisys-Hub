import { createHash, randomBytes, randomInt } from 'node:crypto'
import { encode } from 'next-auth/jwt'
import { prisma } from '@/lib/prisma'
import { CLAIM_ALPHABET, CLAIM_MINUTES, CLAUDE_ACCESS_DAYS, CLAUDE_ACCESS_SCOPE, QUEUE_ACCESS_SCOPE, QUEUE_WORKER_ROLE } from '@/lib/claude-access-plan'

const CLAIM_PREFIX = 'claude.claim:'
/** Claims are kept under a hash of the code, so the table never holds a usable code. */
const claimKey = (code: string) => CLAIM_PREFIX + createHash('sha256').update(code).digest('hex')

function newClaimCode(): string {
  const groups: string[] = []
  for (let g = 0; g < 5; g++) {
    let s = ''
    for (let i = 0; i < 4; i++) s += CLAIM_ALPHABET[randomInt(CLAIM_ALPHABET.length)]
    groups.push(s)
  }
  return groups.join('-')
}

/**
 * Keep a new sign-in for five minutes under a one-time code (src/lib/claude-access-plan.ts), and
 * clear any older claim that ran out unclaimed. Returns the code.
 */
async function holdForClaim(cookie: string): Promise<string> {
  const now = Date.now()
  const old = await prisma.appSetting.findMany({ where: { key: { startsWith: CLAIM_PREFIX } }, select: { key: true, value: true } })
  const stale = old.filter((r) => {
    try {
      return Date.parse((JSON.parse(r.value) as { expiresAt?: string }).expiresAt ?? '') < now
    } catch {
      return true
    }
  })
  if (stale.length) await prisma.appSetting.deleteMany({ where: { key: { in: stale.map((r) => r.key) } } })
  const code = newClaimCode()
  await prisma.appSetting.create({ data: { key: claimKey(code), value: JSON.stringify({ cookie, expiresAt: new Date(now + CLAIM_MINUTES * 60_000).toISOString() }) } })
  return code
}

/**
 * The sign-in held under a claim code, once: the row is deleted as it is read, so a second claim
 * (or a race) gets nothing. Null for a wrong, used or expired code.
 */
export async function claimClaudeAccess(code: string): Promise<string | null> {
  const row = await prisma.appSetting.delete({ where: { key: claimKey(code) } }).catch(() => null)
  if (!row) return null
  try {
    const held = JSON.parse(row.value) as { cookie?: string; expiresAt?: string }
    return held.cookie && Date.parse(held.expiresAt ?? '') >= Date.now() ? held.cookie : null
  } catch {
    return null
  }
}

/**
 * Mint Claude access for the admin asking (src/lib/claude-access-plan.ts says what it is): a row in
 * the API tokens list, and a session token sealed with the Hub's own AUTH_SECRET for `cookieName`,
 * carrying the admin's identity and the row's id (`claudeAccess`). Returned once, as the whole
 * cookie ("name=value") and its value alone; only the row is kept.
 *
 * `kind: 'queue'` is the build worker's queue-only sign-in: its own scope, so the sign-in check gives
 * it QUEUE_WORKER_ROLE on every request whatever the admin's role, and no claim code. A claim saves
 * into the full-access file on Alex's computer, and this one goes into the worker's environment.
 */
export async function mintClaudeAccess(o: {
  user: { id: string; name: string | null; email: string; role: string }
  cookieName: string
  label: string
  kind?: 'full' | 'queue'
}): Promise<{ cookie: string; value: string; claimCode: string | null; id: string; expiresAt: Date }> {
  // Exactly as Auth.js reads it (next-auth/lib/env.js), untrimmed, or the Hub couldn't open its own seal.
  const secret = process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error('The Hub has no AUTH_SECRET, so it cannot make a sign-in.')
  const queue = o.kind === 'queue'
  const expiresAt = new Date(Date.now() + CLAUDE_ACCESS_DAYS * 86_400_000)
  const row = await prisma.apiToken.create({
    data: {
      name: o.label,
      // The row is found by id from inside the sign-in; this hash only fills the unique column (no one holds its plaintext).
      tokenHash: createHash('sha256').update(randomBytes(32)).digest('hex'),
      prefix: queue ? 'queue' : 'claude',
      scope: queue ? QUEUE_ACCESS_SCOPE : CLAUDE_ACCESS_SCOPE,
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
      role: queue ? QUEUE_WORKER_ROLE : o.user.role,
      clientId: null,
      mustChangePassword: false,
      claudeAccess: row.id,
    },
    secret,
    salt: o.cookieName,
    maxAge: CLAUDE_ACCESS_DAYS * 86_400,
  })
  const cookie = `${o.cookieName}=${value}`
  return { cookie, value, claimCode: queue ? null : await holdForClaim(cookie), id: row.id, expiresAt }
}
