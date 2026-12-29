import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The "onboarded" tag on clients' GHL contacts (src/lib/onboarded-tag{,-plan}.ts): whose contacts get it,
// that nothing else about them changes, and when a new client is tagged.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath, stubs = {}, cache = new Map()) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (Object.hasOwn(stubs, id)) return stubs[id]
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path, stubs, cache) : localRequire(id)
  }
  // No real waiting: what each wait would have been is kept in stubs.waits.
  const setTimeout = (fn, ms) => (stubs.waits?.push(ms), setImmediate(fn))
  new Function('module', 'exports', 'require', 'console', 'setTimeout', outputText)(m, m.exports, req, { ...console, warn() {} }, setTimeout)
  return m.exports
}
const plan = loadTs(join(root, 'src/lib/onboarded-tag-plan.ts'))
process.env.NODE_ENV = 'production'

const person = (id, o = {}) => ({ id, name: id, phone: null, email: null, tags: [], ...o })
const client = (id, o = {}) => ({ id, name: `${id} Roofing`, contactPhone: null, contactEmail: null, intakes: [{ customerPhone: null, businessContact: null, leadEmail: null }], hlAccount: null, ...o })

/** The module on stand-ins: GHL's contacts, and the clients the database would answer with. */
function hub(o = {}) {
  const contacts = new Map((o.contacts ?? []).map((c) => [c.id, c]))
  const settings = new Map(Object.entries(o.settings ?? {}))
  const calls = { added: [], searches: [], where: null, waits: [] }
  const stubs = {
    waits: calls.waits,
    '@/lib/ghl': {
      searchContacts: async (_v, q) => {
        calls.searches.push(q)
        if (o.searchFails?.(q)) throw new Error('GHL API error 500: busy')
        if (o.tooMany > 0 && o.tooMany--) throw new Error('GHL API error 429: {"message":"Too Many Requests"}')
        // As GHL does it: part of any field.
        const bare = q.replace(/^\+1/, '')
        return [...contacts.values()].filter((c) => `${c.phone} ${c.email} ${c.name}`.includes(bare))
      },
      addContactTags: async (vault, id, tags) => {
        calls.added.push({ vault, id, tags })
        contacts.get(id).tags.push(...tags)
      },
      getContact: async (id) => ({ contact: contacts.get(id) }),
      getLocationTags: async () => ['whop-signup', 'Onboarding sent'],
      getLocationWorkflows: async () => {
        if (o.noWorkflows) throw new Error('GHL API error 401: not authorized for this scope')
        return [{ id: 'w1', name: 'Missed call', status: 'published', updatedAt: null }]
      },
    },
    '@/lib/hl/accounts': { readProfile: (v) => v ?? {} },
    '@/lib/team-sms': { TEAM_ALERT_PHONES: [{ name: 'Alex', phone: '+16035550199' }] },
    '@/lib/prisma': {
      prisma: {
        client: { findMany: async ({ where }) => ((calls.where = where), o.clients ?? []) },
        appSetting: {
          findUnique: async ({ where }) => (settings.has(where.key) ? { value: settings.get(where.key) } : null),
          findMany: async ({ where }) => [...settings].filter(([k]) => k.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value })),
          upsert: async ({ where, create }) => void settings.set(where.key, create.value),
        },
      },
    },
  }
  return { ...loadTs(join(root, 'src/lib/onboarded-tag.ts'), stubs), calls, settings, contacts }
}

test('only their own numbers and emails are looked up, and only an exact match is theirs', () => {
  const w = plan.wantedContacts({
    phones: ['(719) 974-4712', '+17199744712', '603-555-0199', '866-555-0100', '+17195550100', 'No', null],
    emails: [' Chris@Example.com ', 'alex@leadgenisys.com', 'none', undefined],
    notTheirs: ['+16035550199', '+17195550100'],
  })
  assert.deepEqual(w, { phones: ['7199744712'], emails: ['chris@example.com'], domain: null })
  const found = [
    person('text', { phone: '+17199744712' }),
    person('mail', { email: 'CHRIS@example.com' }),
    person('text', { phone: '+17199744712' }),
    person('near', { email: 'notchris@example.com' }),
    person('blank'),
  ]
  assert.deepEqual(plan.theirContacts(found, w).map((c) => c.id), ['text', 'mail'], 'both of an owner’s contacts, each once')
  assert.deepEqual(plan.theirContacts([person('blank')], { phones: [], emails: [] }), [], 'nothing known about them matches nobody')
})

test('no exact match: a contact at the business’s own web address is theirs, and a mailbox provider’s never is', async () => {
  const domain = (website) => plan.wantedContacts({ phones: [], emails: [], notTheirs: [], website }).domain
  assert.equal(domain('www.builtbykj.com'), 'builtbykj.com')
  for (const no of ['gmail.com', 'Comcast.net', 'leadgenisys.com', 'none', '', null]) assert.equal(domain(no), null, String(no))
  const at = (n) => Array.from({ length: n }, (_, i) => person(`p${i}`, { email: `p${i}@acme.com` }))
  assert.equal(plan.atTheirDomain([...at(2), person('no', { email: 'x@notacme.com' })], 'acme.com').length, 2)
  assert.equal(plan.atTheirDomain(at(4), 'acme.com').length, 0)

  const kj = client('kj', { contactPhone: '4705550107', contactEmail: 'info@builtbykj.com', website: 'www.builtbykj.com' })
  const h = hub({ clients: [kj], contacts: [person('c1', { phone: '+14045550174', email: 'kevin@builtbykj.com' })] })
  assert.equal((await h.tagOnboarded(null)).tagged, 1)
  // Found by their number: nobody else at the address is looked for.
  const known = hub({ clients: [kj], contacts: [person('c1', { phone: '+14705550107' }), person('c2', { email: 'office@builtbykj.com' })] })
  assert.equal((await known.tagOnboarded(null)).tagged, 1)
  assert.deepEqual(known.calls.added.map((x) => x.id), ['c1'])
})

test('a contact linked by hand is tagged, and a later run keeps it', async () => {
  const h = hub({ clients: [client('fl', { contactPhone: '8775550173' })], contacts: [person('zz', { phone: '+17545550132' })] })
  assert.deepEqual((await h.tagOnboarded(null)).notFound, ['fl Roofing'])
  assert.equal((await h.linkContact('fl', 'zz')).tagged, true)
  assert.equal((await h.linkContact('fl', 'zz')).tagged, false)
  const again = await h.tagOnboarded(null)
  assert.deepEqual([again.already, again.notFound], [1, []])
  assert.deepEqual(h.calls.added.map((x) => x.id), ['zz'])
  await assert.rejects(h.linkContact('someone-else', 'zz'), /isn’t a current client/)
  await assert.rejects(h.linkContact('fl', 'nobody'), /no contact/)
})

test('a new client is tried until their contact is in GHL, then never again', () => {
  const now = Date.parse('2026-12-29T20:00:00Z')
  const rec = (o) => ({ at: '2026-12-29T19:30:00Z', contacts: [], tries: 1, ...o })
  assert.equal(plan.tagDue(null, now), true)
  assert.equal(plan.tagDue(rec({ contacts: ['c1'], at: '2025-01-01T00:00:00Z' }), now), false)
  assert.equal(plan.tagDue(rec(), now), false)
  assert.equal(plan.tagDue(rec({ at: '2026-12-29T18:59:00Z' }), now), true)
  assert.equal(plan.tagDue(rec({ tries: 24, at: '2026-12-29T18:59:00Z' }), now), false, 'daily after the first day')
  assert.equal(plan.tagDue(rec({ tries: 400, at: '2026-12-28T19:59:00Z' }), now), true, 'and for as long as they’re a client')
  assert.equal(plan.readTagRecord('nope'), null)
})

test('the preview changes nothing, and says what GHL wouldn’t answer', async () => {
  const o = { clients: [client('a', { contactPhone: '7199744712' }), client('b', { contactEmail: 'b@example.com' })], contacts: [person('c1', { phone: '+17199744712' })], noWorkflows: true }
  const h = hub(o)
  const p = await h.previewOnboardedTags()
  assert.equal(h.calls.added.length, 0)
  assert.equal(h.settings.size, 0)
  assert.equal(p.on, false)
  assert.deepEqual(p.similarTags, ['Onboarding sent'])
  assert.equal(p.workflows, null)
  assert.match(p.unread[0], /^workflows: .*not authorized/)
  assert.deepEqual(Object.fromEntries(p.clients.map((c) => [c.id, c.contacts.map((x) => x.id)])), { a: ['c1'], b: [] })
  // Current clients with a form: not archived, churned or denied.
  assert.deepEqual(h.calls.where, { archivedAt: null, lifecycle: { notIn: ['churned', 'denied'] }, intakes: { some: {} } })
})

test('the run adds the one tag, once, and keeps the tags they have', async () => {
  const h = hub({
    clients: [client('a', { contactPhone: '7199744712', contactEmail: 'a@example.com' }), client('b', { contactPhone: '7195550122' }), client('gone', { contactPhone: '7195550133' }), client('bad', { contactPhone: '7195550144' })],
    contacts: [person('c1', { phone: '+17199744712', tags: ['whop-signup'] }), person('c2', { email: 'a@example.com' }), person('c3', { phone: '+17195550122', tags: ['Onboarded'] })],
    searchFails: (q) => q.includes('7195550144'),
  })
  const r = await h.tagOnboarded(null)
  assert.deepEqual({ ...r, failed: r.failed.map((f) => f.name) }, { clients: 4, tagged: 2, already: 1, notFound: ['gone Roofing'], failed: ['bad Roofing'] })
  assert.deepEqual(h.contacts.get('c1').tags, ['whop-signup', 'onboarded'])
  assert.ok(h.calls.added.every((x) => x.vault === 'GHL Genisys Token' && x.tags.length === 1 && x.tags[0] === 'onboarded'))
  assert.equal(h.settings.has('ghl.onboardedTag:bad'), false, 'GHL not answering isn’t kept as “no contact”')
  // Again: nothing to add.
  assert.equal((await h.tagOnboarded(null)).tagged, 0)
  // One client picked: only theirs.
  const one = hub({ clients: [client('a', { contactPhone: '7199744712' }), client('b', { contactPhone: '7195550122' })], contacts: [person('c1', { phone: '+17199744712' }), person('c3', { phone: '+17195550122' })] })
  await one.tagOnboarded(['b'])
  assert.deepEqual(one.calls.added.map((x) => x.id), ['c3'])
})

test('GHL is asked slowly, and left alone for a while when it says that’s too many', async () => {
  const many = Array.from({ length: 12 }, (_, i) => client(`c${i}`, { contactPhone: `71955501${String(i + 10)}` }))
  const h = hub({ clients: many, contacts: [person('x', { phone: '+17195550110' })] })
  await h.previewOnboardedTags()
  // Twelve lookups: each a quarter of a second after the one before, however many clients are worked on at once.
  assert.ok(Math.max(...h.calls.waits) > 600, `waits ${h.calls.waits}`)
  const busy = hub({ clients: many.slice(0, 1), contacts: [person('x', { phone: '+17195550110' })], tooMany: 2 })
  const r = await busy.tagOnboarded(null)
  assert.deepEqual([r.tagged, r.failed], [1, []], 'asked again, not given up on')
  assert.ok(busy.calls.waits.filter((ms) => ms > 9000).length >= 2)
  const stuck = hub({ clients: many.slice(0, 1), contacts: [], tooMany: 99 })
  assert.match((await stuck.tagOnboarded(null)).failed[0].why, /429/)
})

test('on its own: nothing while it’s off, then each new onboarding within minutes', async () => {
  const o = { clients: [client('a', { contactPhone: '7199744712' }), client('late', { contactPhone: '7195550122' })], contacts: [person('c1', { phone: '+17199744712' })] }
  const h = hub(o)
  const t0 = Date.now()
  assert.equal(await h.maybeTagOnboarded(t0), 0)
  assert.equal(h.calls.searches.length, 0, 'off')
  await h.setOnboardedTagging(true)
  assert.equal(await h.maybeTagOnboarded(t0 + 60_000), 0, 'at most every five minutes')
  assert.equal(await h.maybeTagOnboarded(t0 + 6 * 60_000), 1)
  // The tagged one is done; the one with no contact yet is tried again later, and tagged once it's there.
  const before = h.calls.searches.length
  assert.equal(await h.maybeTagOnboarded(t0 + 12 * 60_000), 0)
  assert.equal(h.calls.searches.length, before)
  h.contacts.set('c2', person('c2', { phone: '+17195550122' }))
  assert.equal(await h.maybeTagOnboarded(t0 + 80 * 60_000), 1)
  assert.deepEqual(h.calls.added.map((x) => x.id), ['c1', 'c2'])
  process.env.NODE_ENV = 'development'
  assert.equal(await h.maybeTagOnboarded(t0 + 900 * 60_000), 0, 'only the live Hub')
  process.env.NODE_ENV = 'production'
})

test('the route: admin only, and a bad list of clients never means everyone', () => {
  const route = readFileSync(join(root, 'src/app/api/admin/onboarded-tag/route.ts'), 'utf8')
  assert.equal(route.match(/await requireAdmin\(\)/g).length, 2)
  assert.match(route, /clientIds must be a list/)
})
