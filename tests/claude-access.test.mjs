import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Claude access (src/lib/claude-access-plan.ts): a Hub sign-in for Claude Code on Alex's computer,
// made in Settings → API tokens, checked against its row on every request, never able to make more.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = (rel) => readFileSync(join(root, rel), 'utf8')

function loadPlan() {
  const { outputText } = ts.transpileModule(source('src/lib/claude-access-plan.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const m = { exports: {} }
  new Function('module', 'exports', outputText)(m, m.exports)
  return m.exports
}
const plan = loadPlan()

test('a Claude access row lets its sign-in in until it is revoked or its year is up', () => {
  const now = new Date('2026-12-01T12:00:00Z')
  const row = (over = {}) => ({ scope: 'claude_cli', revokedAt: null, expiresAt: new Date('2027-12-01T00:00:00Z'), ...over })
  assert.equal(plan.claudeAccessOpen(row(), now), true)
  assert.equal(plan.claudeAccessOpen(row({ revokedAt: new Date('2026-12-01T11:00:00Z') }), now), false, 'revoked')
  assert.equal(plan.claudeAccessOpen(row({ expiresAt: new Date('2026-12-01T11:59:59Z') }), now), false, 'ran out')
  assert.equal(plan.claudeAccessOpen(row({ scope: 'read' }), now), false, 'an ordinary API token row never opens a sign-in')
  assert.equal(plan.claudeAccessOpen(null, now), false, 'the row is gone')
  assert.equal(plan.claudeAccessOpen(undefined, now), false)
})

test('each full-access sign-in is named for its tool, so it can be revoked on its own', () => {
  assert.equal(plan.accessLabel('Grok', 'Alex Hyatt'), 'Grok')
  assert.equal(plan.accessLabel('  Grok   on   xAI ', 'Alex Hyatt'), 'Grok on xAI')
  assert.equal(plan.accessLabel('', 'Alex Hyatt'), "Claude access — Alex Hyatt's computer")
  assert.equal(plan.accessLabel(null, 'alex@leadgenisys.com'), "Claude access — alex@leadgenisys.com's computer")
  assert.equal(plan.accessLabel('x'.repeat(200), 'A').length, 80)
})

test('the sign-in is sealed for the cookie name the Hub actually uses', () => {
  assert.equal(plan.sessionCookieName(['__Secure-authjs.session-token', 'x'], undefined), '__Secure-authjs.session-token')
  assert.equal(plan.sessionCookieName(['authjs.session-token'], 'https://genisys-hub.onrender.com'), 'authjs.session-token')
  assert.equal(plan.sessionCookieName(['__Secure-authjs.session-token.0'], 'https://genisys-hub.onrender.com'), '__Secure-authjs.session-token', 'a split cookie: by the address')
  assert.equal(plan.sessionCookieName([], 'http://localhost:3000'), 'authjs.session-token')
})

test('the save command checks the clipboard, writes the file, and never shows the access', () => {
  const cmd = plan.SAVE_COMMAND
  assert.match(cmd, /Get-Clipboard -Raw/)
  assert.match(cmd, /authjs\\\.session-token=/, 'only a Hub sign-in is saved')
  assert.match(cmd, /Set-Content -NoNewline -Path "\$env:USERPROFILE\\\.genisys\\hub-session" -Value \$c\.Trim\(\)/)
  assert.doesNotMatch(cmd.replace(/-Value \$c\.Trim\(\)/, ''), /\$c(?![\s.]*-match|\s*=)/, '$c is never printed')
  assert.doesNotMatch(cmd, /\r|\n/, 'one line, so the Run button can type it')
})

test('only a browser sign-in of an admin makes Claude access or API tokens; the sign-in check reads the row', () => {
  const mint = source('src/app/api/admin/claude-access/route.ts')
  assert.match(mint, /requireAdmin\(\)/)
  assert.match(mint, /if \(user\.viaClaude\)[\s\S]{0,200}status: 403/)
  const tokens = source('src/app/api/admin/api-tokens/route.ts')
  assert.match(tokens, /viaClaude[\s\S]{0,200}status: 403/)
  const authTs = source('src/auth.ts')
  const jwt = authTs.slice(authTs.indexOf('async jwt('), authTs.indexOf('async session('))
  assert.match(jwt, /if \(token\.claudeAccess\)[\s\S]{0,400}if \(!claudeAccessOpen\(row\)\) return null/)
  assert.ok(jwt.indexOf('token.claudeAccess') < jwt.indexOf('if (token.id)'), 'checked before the user refresh')
  assert.match(authTs, /session\.user\.viaClaude = !!token\.claudeAccess/)
})

test('claim codes: five groups of four unmistakable characters, typed any way', () => {
  assert.equal(plan.cleanClaimCode('ABCD-EFGH-JKMN-PQRS-TUVW'), 'ABCD-EFGH-JKMN-PQRS-TUVW')
  assert.equal(plan.cleanClaimCode(' abcd efgh jkmn pqrs tuvw '), 'ABCD-EFGH-JKMN-PQRS-TUVW')
  assert.equal(plan.cleanClaimCode('ABCDEFGHJKMNPQRSTUVW'), 'ABCD-EFGH-JKMN-PQRS-TUVW')
  assert.equal(plan.cleanClaimCode('ABCD-EFGH-JKMN-PQRS'), null, 'too short')
  assert.equal(plan.cleanClaimCode('ABCD-EFGH-JKMN-PQRS-TUV0'), null, 'zero is never used')
  assert.equal(plan.cleanClaimCode('ABCD-EFGH-JKMN-PQRS-TUVI'), null, 'nor I, L, O or 1')
  assert.equal(plan.cleanClaimCode(null), null)
  for (const ch of plan.CLAIM_ALPHABET) assert.match(`${ch.repeat(4)}-AAAA-AAAA-AAAA-AAAA`, plan.CLAIM_CODE, ch)
  assert.equal(plan.CLAIM_ALPHABET.length, 31)
})

test('a claim is public but rate-limited, kept under a hash, and gone once read', () => {
  const route = source('src/app/api/public/claude-access/claim/route.ts')
  assert.match(route, /checkRateLimit\(`claude-claim:\$\{clientIp\(req\)\}`/)
  assert.match(route, /cleanClaimCode\(/)
  assert.match(route, /status: 404/)
  const lib = source('src/lib/claude-access.ts')
  assert.match(lib, /const claimKey = \(code: string\) => CLAIM_PREFIX \+ createHash\('sha256'\)/, 'the table never holds a usable code')
  assert.match(lib, /prisma\.appSetting\.delete\(\{ where: \{ key: claimKey\(code\) \} \}\)/, 'read by deleting: one claim only')
  assert.match(lib, /randomInt\(CLAIM_ALPHABET\.length\)/, 'codes come from the crypto generator')
  assert.match(source('src/middleware.ts'), /'\/api\/public\/claude-access'/)
})

test('a minted sign-in opens with the Hub secret and cookie name, carrying who it is and its row', async (t) => {
  let jwt
  try {
    jwt = await import('next-auth/jwt')
  } catch {
    t.skip('next-auth is not installed here')
    return
  }
  const secret = 'test-secret-at-least-32-characters-long!!'
  const salt = '__Secure-authjs.session-token'
  const value = await jwt.encode({ token: { sub: 'u1', id: 'u1', email: 'alex@leadgenisys.com', role: 'admin', claudeAccess: 'row1' }, secret, salt, maxAge: 365 * 86_400 })
  const back = await jwt.decode({ token: value, secret, salt })
  assert.equal(back.claudeAccess, 'row1')
  assert.equal(back.email, 'alex@leadgenisys.com')
  assert.ok(back.exp * 1000 > Date.now() + 360 * 86_400_000, 'good for about a year')
  await assert.rejects(jwt.decode({ token: value, secret, salt: 'authjs.session-token' }), undefined, 'sealed for one cookie name only')
})
