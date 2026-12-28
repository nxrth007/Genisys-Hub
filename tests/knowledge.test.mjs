import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// The staff Knowledge Base (src/lib/knowledge-plan.ts, /knowledge, /api/knowledge): one dated entry per
// thing we built, staff only, never holding a secret, and never two for the same thing.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel) => readFileSync(join(root, rel), 'utf8')

/** A source file as a module, with its imports answered from `deps`. */
function load(rel, deps = {}) {
  const { outputText } = ts.transpileModule(read(rel), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const m = { exports: {} }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, (name) => {
    if (Object.hasOwn(deps, name)) return deps[name]
    throw new Error(`Unexpected dependency: ${name}`)
  })
  return m.exports
}
const plan = load('src/lib/knowledge-plan.ts')

// ---- The routes, run for real over an in-memory table ----

function hub(user) {
  let rows = []
  let n = 0
  const fail = (code) => Object.assign(new Error(code), { code })
  const table = {
    findMany: async () => [...rows].sort((a, b) => b.day.localeCompare(a.day) || b.createdAt - a.createdAt),
    findUnique: async ({ where }) => rows.find((r) => (where.id ? r.id === where.id : r.titleKey === where.titleKey)) ?? null,
    create: async ({ data }) => {
      if (rows.some((r) => r.titleKey === data.titleKey)) throw fail('P2002')
      const at = new Date(Date.UTC(2026, 11, 28, 12, 0, n))
      const row = { id: `k${++n}`, ...data, createdAt: at, updatedAt: at }
      rows.push(row)
      return row
    },
    update: async ({ where, data }) => {
      const row = rows.find((r) => r.id === where.id)
      if (!row) throw fail('P2025')
      if (data.titleKey && rows.some((r) => r !== row && r.titleKey === data.titleKey)) throw fail('P2002')
      return Object.assign(row, data)
    },
    deleteMany: async ({ where }) => {
      const before = rows.length
      rows = rows.filter((r) => r.id !== where.id)
      return { count: before - rows.length }
    },
  }
  const session = { user }
  const auth = async () => (session.user ? session : null)
  const server = { NextResponse: { json: (body, init) => Response.json(body, init) } }
  const helpers = load('src/lib/auth-helpers.ts', { 'next/server': server, '@/auth': { auth }, '@/lib/claude-access-plan': { QUEUE_WORKER_ROLE: 'pending_builds_worker' } })
  const deps = { 'next/server': server, '@/auth': { auth }, '@/lib/auth-helpers': helpers, '@/lib/knowledge-plan': plan, '@/lib/prisma': { prisma: { knowledgeEntry: table } } }
  const list = load('src/app/api/knowledge/route.ts', deps)
  const one = load('src/app/api/knowledge/[id]/route.ts', deps)
  const json = (body) => ({ json: async () => body })
  const ctx = (id) => ({ params: Promise.resolve({ id }) })
  const out = async (p) => {
    const r = await p
    return { status: r.status, ...(await r.json()) }
  }
  return {
    session,
    rows: () => rows,
    list: (q = '') => out(list.GET({ nextUrl: new URL(`https://hub.test/api/knowledge?q=${encodeURIComponent(q)}`) })),
    add: (body) => out(list.POST(json(body))),
    get: (id) => out(one.GET({}, ctx(id))),
    change: (id, body) => out(one.PATCH(json(body), ctx(id))),
    remove: (id) => out(one.DELETE({}, ctx(id))),
  }
}
const ALEX = { id: 'u1', name: 'Alex', role: 'admin' }
const ENTRY = { title: 'Changes Board', what: 'Finds website changes clients ask for.', place: 'Sites → Changes Board', href: '/sites', why: 'So requests don’t get lost.', day: '2026-12-21' }

test('staff can add, find, change and delete an entry', async () => {
  const h = hub(ALEX)
  const added = await h.add(ENTRY)
  assert.equal(added.status, 201)
  assert.equal(added.entry.createdBy, 'Alex')
  await h.add({ title: 'Older thing', what: 'Built before.', day: '2026-11-01' })

  const all = await h.list()
  assert.deepEqual(all.entries.map((e) => e.title), ['Changes Board', 'Older thing'], 'newest first')
  assert.ok(all.rules.length, 'the rules come with the list')
  assert.deepEqual((await h.list('LOST changes')).entries.map((e) => e.title), ['Changes Board'], 'every word, in any field, any case')
  assert.equal((await h.list('lost giraffe')).count, 0)

  h.session.user = { id: 'u2', name: 'Ethan', role: 'member', viaClaude: false }
  const changed = await h.change(added.entry.id, { what: 'Now sends them to Lovable too.' })
  assert.equal(changed.entry.what, 'Now sends them to Lovable too.')
  assert.equal(changed.entry.why, ENTRY.why, 'a field left out stays')
  assert.deepEqual([changed.entry.createdBy, changed.entry.updatedBy], ['Alex', 'Ethan'])

  assert.equal((await h.remove(added.entry.id)).status, 200)
  assert.equal((await h.get(added.entry.id)).status, 404)
  assert.equal((await h.change(added.entry.id, { why: 'x' })).status, 404)
  assert.equal((await h.remove(added.entry.id)).status, 404)
})

test('nobody but staff gets in: not signed out, not agents, contractors, clients or the queue-only worker', async () => {
  const h = hub(ALEX)
  const { entry } = await h.add(ENTRY)
  for (const user of [null, ...['agent', 'hl_user', 'client_active', 'team_member', 'pending_builds_worker'].map((role) => ({ id: 'x', role }))]) {
    h.session.user = user
    const want = user ? 403 : 401
    for (const r of [await h.list(), await h.add({ title: 'New', what: 'New' }), await h.get(entry.id), await h.change(entry.id, { what: 'Changed' }), await h.remove(entry.id)]) {
      assert.equal(r.status, want, user?.role ?? 'signed out')
      assert.equal(r.entries ?? r.entry, undefined)
    }
  }
  assert.equal(h.rows().length, 1)
  assert.equal(h.rows()[0].what, ENTRY.what)
  assert.doesNotMatch(read('src/middleware.ts'), /'\/(?:api\/)?knowledge/, 'on no public or outsider list')
})

test('one entry per thing: the same title is refused and the existing entry handed back', async () => {
  const h = hub(ALEX)
  const { entry } = await h.add(ENTRY)
  const again = await h.add({ ...ENTRY, title: '  changes   BOARD! ' })
  assert.equal(again.status, 409)
  assert.equal(again.entry.id, entry.id)
  const other = await h.add({ title: 'Churn', what: 'x' })
  assert.equal((await h.change(other.entry.id, { title: 'Changes board' })).status, 409)
  assert.equal((await h.change(entry.id, { title: 'Changes Board' })).status, 200, 'its own title is fine')
})

test('an entry an AI writes says so', async () => {
  const h = hub({ ...ALEX, viaClaude: true })
  assert.equal((await h.add(ENTRY)).entry.createdBy, 'AI, signed in as Alex')
})

test('secrets are refused in every field, on adding and on changing', async () => {
  // Joined at run time, so GitHub's own scan never sees a key-shaped string here.
  const key = ['sk', 'live', 'abcDEF123456789'].join('_')
  const h = hub(ALEX)
  const { entry } = await h.add(ENTRY)
  for (const f of ['title', 'what', 'place', 'why']) {
    const r = await h.add({ title: 'T', what: 'W', [f]: `Uses ${key} here` })
    assert.equal(r.status, 400, f)
    assert.match(r.error, /key or token/)
    assert.doesNotMatch(r.error, /abcDEF/, 'the answer never repeats it')
    assert.equal((await h.change(entry.id, { [f]: key })).status, 400, f)
  }
  assert.equal((await h.add({ title: 'T', what: 'W', href: `/x?k=${key}` })).status, 400)
  assert.equal(h.rows().length, 1)
})

test('what counts as a secret, and what doesn’t', () => {
  const is = {
    'a key or token': [['ghp', 'a1b2c3d4e5f6g7h8'].join('_'), ['sk', 'ant-api03-abcdefghij1234'].join('-'), 'Twilio 0123456789abcdef0123456789abcdef', 'postgres://hub:pw123@db.host/x', 'Authorization: Bearer abc123def456ghi'],
    'a password': ['password: hunter2', 'The password is Summer2026!', 'API key = abc123', 'pin: 4821'],
    'a card number': ['4242 4242 4242 4242', '5555-5555-5555-4444', '378282246310005'],
    'a Social Security number': ['078-05-1120'],
  }
  for (const [kind, texts] of Object.entries(is)) for (const t of texts) assert.equal(plan.secretIn(t), kind, t)
  for (const t of [
    'The password is saved in the Vault',
    'Password: in the Vault',
    'The key is called "Render API Key" in the Vault.',
    'Basic automations and the $297 renewal, live 2026-12-28',
    'Shipped in 13dba8f0c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6',
    'Call 617-555-0134',
    'Ticket 1234567890123',
    'https://os.leadgenisys.com/payments',
  ])
    assert.equal(plan.secretIn(t), null, t)
})

test('fields are checked: required ones, real dates, lengths, Hub-only links, no unknown names', () => {
  const err = (body) => {
    const r = plan.parseNew(body)
    assert.equal(r.ok, false, JSON.stringify(body))
    return r.error
  }
  const base = { title: 'T', what: 'W' }
  assert.match(err(null), /JSON/)
  assert.match(err([]), /JSON/)
  assert.match(err({ what: 'W' }), /title/)
  assert.match(err({ title: 'T' }), /what/)
  assert.match(err({ title: '!!!', what: 'W' }), /letters or numbers/)
  assert.match(err({ ...base, title: 5 }), /must be text/)
  assert.match(err({ ...base, reason: 'x' }), /Unknown field: reason/)
  assert.match(err({ ...base, what: 'x'.repeat(plan.LIMITS.what + 1) }), /too long/)
  for (const day of ['2026-02-30', '12/28/2026', '']) assert.match(err({ ...base, day }), /date/i)
  for (const href of ['https://example.com', '//example.com', '/\\example.com', 'javascript:alert(1)', '/a b']) assert.match(err({ ...base, href }), /page in the Hub/)

  // 11:30 PM in Boston on the 28th is already the 29th in UTC.
  const r = plan.parseNew({ ...base, why: '  ' }, new Date('2026-12-29T04:30:00Z'))
  assert.deepEqual(r.data, { title: 'T', what: 'W', day: '2026-12-28', place: null, href: null, why: null })
  assert.match(plan.parseChanges({}).error, /Nothing to change/)
  assert.match(plan.parseChanges({ title: '' }).error, /empty/)
  assert.deepEqual(plan.parseChanges({ why: '' }).data, { why: null }, 'an optional field can be cleared')
})

test('it’s in the sidebar for all Hub staff and in ⌘K, and every Claude session is told to use it', () => {
  assert.equal(read('src/components/layout/sidebar.tsx').match(/href: '\/knowledge'/g)?.length, 2, 'Alex’s menu and everyone else’s')
  assert.match(read('src/components/layout/use-search-index.ts'), /href: '\/knowledge'/)
  assert.match(read('CLAUDE.md'), /\/api\/knowledge/)
})
