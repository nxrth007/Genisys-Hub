import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { beforeEach, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Connect Google (src/lib/gbp-connect.ts and gbp-connect-plan.ts) against a pretend Google and a database in
// memory: nothing without the owner's yes, each edit once, their own changes left alone. Reaches nothing real.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
process.env.NODE_ENV = 'production'
process.env.AUTH_SECRET = 'test-secret'
process.env.GBP_GOOGLE_CLIENT_ID = 'app-id'
process.env.GBP_GOOGLE_CLIENT_SECRET = 'app-secret'
const TOKEN = 'tok_aaaaaaaaaaaaaaaaaaaaaa'
const HUB = 'https://hub.example'

function makeDb() {
  const settings = new Map()
  const prisma = {
    appSetting: {
      findUnique: async ({ where }) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
      findMany: async ({ where }) => [...settings].map(([key, value]) => ({ key, value })).filter((r) => r.key.startsWith(where.key.startsWith) && (!where.value || r.value.includes(where.value.contains))),
      create: async ({ data }) => {
        if (settings.has(data.key)) throw Object.assign(new Error('unique'), { code: 'P2002' })
        settings.set(data.key, data.value)
      },
      upsert: async ({ where, create, update }) => settings.set(where.key, settings.has(where.key) ? update.value : create.value),
      updateMany: async ({ where, data }) => {
        if (settings.get(where.key) !== where.value) return { count: 0 }
        settings.set(where.key, data.value)
        return { count: 1 }
      },
    },
    hlAccount: { findUnique: async () => ({ id: 'acct' }) },
    hlRecord: { findMany: async () => [{ data: { mediaId: 'm1' } }, { data: { mediaId: 'tiny' } }, { data: { mediaId: 'hidden', shown: false } }] },
    hlMedia: { findMany: async ({ where }) => [{ id: 'm1', mimeType: 'image/jpeg', sizeBytes: 90_000 }, { id: 'tiny', mimeType: 'image/jpeg', sizeBytes: 900 }].filter((m) => where.id.in.includes(m.id) && m.sizeBytes >= where.sizeBytes.gte) },
  }
  return { prisma, settings }
}

const profile = (o = {}) => ({
  name: 'locations/1',
  title: 'Acme Roofing',
  phoneNumbers: { primaryPhone: '(603) 555-0142' },
  storefrontAddress: undefined,
  websiteUri: 'https://facebook.com/acme',
  categories: { primaryCategory: { name: 'categories/gcid:roofing_contractor' } },
  serviceArea: { businessType: 'CUSTOMER_LOCATION_ONLY', places: { placeInfos: [{ placeId: 'p-boston', placeName: 'Boston, MA, USA' }] } },
  serviceItems: [{ structuredServiceItem: { serviceTypeId: 'job_type_id:roof_repair' }, price: { units: '5' } }],
  metadata: { canModifyServiceList: true, hasVoiceOfMerchant: true },
  ...o,
})
const GUIDE_HTML = '<title>When to replace a roof | Acme</title><meta name="description" content="Five signs a New England roof is near its end, and what to look at first from the ground."/><meta property="og:image" content="/a/roof.jpg"/>'

/** A pretend Google: profiles by account, every call kept. */
function makeWorld() {
  const w = { calls: [], locations: { 'accounts/1': [profile()] }, fail: () => null, scope: 'openid email https://www.googleapis.com/auth/business.manage', siteUp: true, updated: {}, guides: ['roof-signs'], html: GUIDE_HTML }
  const reply = (status, body) => ({ ok: status < 400, status, url: '', text: async () => (typeof body === 'string' ? body : JSON.stringify(body)), json: async () => body })
  w.fetch = async (url, init = {}) => {
    const u = new URL(url)
    const call = { method: init.method ?? 'GET', host: u.host, path: u.pathname, q: Object.fromEntries(u.searchParams), body: init.body?.startsWith?.('{') ? JSON.parse(init.body) : init.body }
    w.calls.push(call)
    const bad = w.fail(call)
    if (bad) return reply(bad[0], bad[1])
    if (u.host === 'oauth2.googleapis.com') return u.pathname === '/token' ? reply(200, { access_token: 'at', ...(call.body.includes('authorization_code') ? { refresh_token: 'rt' } : {}), scope: w.scope }) : reply(200, {})
    if (u.host === 'openidconnect.googleapis.com') return reply(200, { email: 'sam@example.com' })
    if (u.host === 'mybusinessaccountmanagement.googleapis.com') return reply(200, { accounts: Object.keys(w.locations).map((name) => ({ name })) })
    if (u.host === 'mybusinessbusinessinformation.googleapis.com') {
      const p = u.pathname.slice(4)
      if (p.endsWith('/locations')) return reply(200, { locations: w.locations[p.replace('/locations', '')] })
      if (p.endsWith(':getGoogleUpdated')) return reply(200, w.updated)
      const l = Object.values(w.locations).flat().find((x) => x.name === p)
      if (call.method === 'PATCH' && call.q.validateOnly !== 'true') Object.assign(l, call.body)
      return reply(200, l)
    }
    if (u.host === 'places.googleapis.com') {
      const [town, state] = call.body.textQuery.split(', ')
      return reply(200, { places: town === 'Nowhere' ? [{ id: 'x', displayName: { text: 'Nowhere Cafe' }, formattedAddress: 'MA, USA', types: ['cafe'] }] : [{ id: 'wrong', displayName: { text: town }, formattedAddress: `${town}, CA, USA`, types: ['locality'] }, { id: `p-${town.toLowerCase()}`, displayName: { text: town }, formattedAddress: `${town}, ${state}, USA`, types: ['locality'] }] })
    }
    if (u.host === 'mybusiness.googleapis.com') return reply(200, { name: 'made' })
    if (u.host === 'acmeroof.com') {
      if (!w.siteUp) return reply(503, '')
      if (u.pathname === '/sitemap.xml') return reply(200, w.guides.map((g) => `<url><loc>https://acmeroof.com/blog/${g}</loc><lastmod>2026-12-01</lastmod></url>`).join(''))
      return reply(200, u.pathname.startsWith('/blog/') ? w.html : '<h1>Acme</h1>')
    }
    throw new Error(`unexpected call: ${url}`)
  }
  w.edits = () => w.calls.filter((c) => c.method === 'PATCH' && c.q.validateOnly !== 'true')
  w.made = (what) => w.calls.filter((c) => c.host === 'mybusiness.googleapis.com' && c.path.endsWith(what))
  return w
}

function board(id) {
  return {
    client: { id, name: 'Acme Roofing', siteUrl: 'https://www.acmeroof.com/' },
    prefill: { businessName: 'Acme Roofing', phone: '(603) 555-0142', ownerPhone: '', ownerFirstName: 'Sam', address: '1 Main St, Boston, MA 02108', services: 'Roof repairs\nGutter cleaning\nLicensed and insured roofing', serviceAreas: 'Boston\nQuincy\nNowhere' },
    state: { values: {}, lookup: null },
    places: [],
    intake: { says: 'yes' },
    active: true,
  }
}

function hub(db, world, boards) {
  const mail = []
  const cache = new Map()
  const o = { mailFails: false }
  const stubs = {
    '@/lib/prisma': { prisma: db.prisma },
    '@/lib/crypto': { encryptSecret: (s) => ({ ciphertext: Buffer.from(`x${s}`), nonce: Buffer.from('n') }), decryptSecret: (c) => Buffer.from(c).toString().slice(1) },
    '@/lib/drive': { getWriterAccountEmail: async () => 'hub@example.com' },
    '@/lib/gmail': {
      sendEmail: async (m) => {
        if (o.mailFails) throw new Error('no')
        mail.push(m)
      },
    },
    '@/lib/gbp-setup': { gbpBoard: async (id) => boards[id] ?? null, idForToken: async (t) => (t === TOKEN ? 'c1' : null), publicSetupLink: async () => `${HUB}/gbp-setup/${TOKEN}` },
    '@/lib/hl/work-photos': { WORK_PHOTO_KIND: 'work_photo' },
    '@/lib/hl/media': { mediaUrl: (m) => `${HUB}/hl/media/${m.id}.jpg` },
    '@/lib/places-key': { placesApiKey: async () => 'key' },
  }
  function load(abs) {
    if (cache.has(abs)) return cache.get(abs)
    const { outputText } = ts.transpileModule(readFileSync(abs, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
    const m = { exports: {} }
    cache.set(abs, m.exports)
    const real = createRequire(pathToFileURL(abs))
    const req = (id) => {
      if (stubs[id]) return stubs[id]
      const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(abs), `${id}.ts`) : null
      return path && existsSync(path) ? load(path) : real(id)
    }
    new Function('module', 'exports', 'require', 'fetch', 'console', outputText)(m, m.exports, req, world.fetch, { log() {}, warn() {}, error() {} })
    return m.exports
  }
  return { ...load(join(root, 'src/lib/gbp-connect.ts')), plan: load(join(root, 'src/lib/gbp-connect-plan.ts')), mail, o }
}

let db, world, boards, h
beforeEach(async () => {
  db = makeDb()
  world = makeWorld()
  boards = { c1: board('c1') }
  h = hub(db, world, boards)
  await h.setConnectMode('test', 'alex@x')
})
const saved = (id = 'c1') => JSON.parse(db.settings.get(`gbp.google.${id}`) ?? 'null')
const stateOf = (s) => new URL(s.url).searchParams.get('state')
async function connect() {
  const s = await h.startConnect(TOKEN, HUB)
  return h.finishConnect(HUB, { code: 'code', state: stateOf(s), error: null, cookie: s.cookie })
}
const PAGE = `${HUB}/gbp-setup/${TOKEN}/connect`

test('switched off: no sign-in starts, nothing is connected, nothing is changed', async () => {
  await connect()
  await h.setConnectMode('off', 'alex@x')
  assert.equal(await h.startConnect(TOKEN, HUB), null)
  const before = world.calls.length
  assert.match((await h.syncProfile('c1', { by: null })).error, /switched off/)
  await h.maybeSyncGoogleProfiles(Date.now() + 86_400_000)
  assert.equal(world.calls.length, before)
  assert.equal(await h.connectLinkForNewIntake('c1'), null)
})

test('the owner agrees, signs in and is connected to their own profile; the sign-in is stored encrypted', async () => {
  assert.equal((await h.connectPage(TOKEN)).view, 'ready')
  const s = await h.startConnect(TOKEN, HUB)
  const url = new URL(s.url)
  assert.equal(url.host, 'accounts.google.com')
  assert.equal(url.searchParams.get('access_type'), 'offline')
  assert.equal(url.searchParams.get('redirect_uri'), `${HUB}/api/public/gbp/callback`)
  assert.equal(await h.finishConnect(HUB, { code: 'code', state: stateOf(s), error: null, cookie: s.cookie }), PAGE)
  const c = saved()
  assert.equal(c.status, 'connected')
  assert.equal(c.location.name, 'locations/1')
  assert.equal(c.location.account, 'accounts/1')
  assert.ok(!JSON.stringify(c).includes('"rt"'))
  assert.equal(c.consent.version, h.plan.CONSENT_VERSION)
  assert.match(c.consent.items.join(' '), /acmeroof\.com/)
  const page = await h.connectPage(TOKEN)
  assert.equal(page.view, 'connected')
  assert.ok(!page.email.includes('sam@'))
  const view = await h.connectView('c1')
  assert.ok(!('refresh' in view) && !('nonce' in view))
})

test('a sign-in from another browser, a changed state or an unticked box connects nothing', async () => {
  const s = await h.startConnect(TOKEN, HUB)
  const q = { code: 'code', state: stateOf(s), error: null }
  assert.equal(await h.finishConnect(HUB, { ...q, cookie: null }), `${PAGE}?e=expired`)
  assert.equal(await h.finishConnect(HUB, { ...q, cookie: 'someone-else' }), `${PAGE}?e=expired`)
  assert.equal(await h.finishConnect(HUB, { ...q, state: `${q.state}x`, cookie: s.cookie }), `${PAGE}?e=expired`)
  assert.equal(await h.finishConnect(HUB, { ...q, state: 'junk', cookie: s.cookie }), `${HUB}/gbp-setup/expired/connect`)
  assert.equal(world.calls.length, 0)
  assert.equal(await h.finishConnect(HUB, { ...q, error: 'access_denied', cookie: s.cookie }), `${PAGE}?e=cancelled`)
  world.scope = 'openid email'
  assert.equal(await h.finishConnect(HUB, { ...q, cookie: s.cookie }), `${PAGE}?e=permission`)
  assert.equal(world.calls.at(-1).path, '/revoke')
  assert.equal(saved(), null)
})

test('an account with no profile is let go; one with several is asked which', async () => {
  world.locations = { 'accounts/1': [] }
  assert.equal(await connect(), `${PAGE}?e=noprofile`)
  assert.equal(world.calls.at(-1).path, '/revoke')
  assert.equal(saved(), null)
  const other = { phoneNumbers: {}, websiteUri: undefined }
  world.locations = { 'accounts/1': [profile({ ...other, name: 'locations/7', title: 'Sam Cuts Hair' }), profile({ ...other, name: 'locations/8', title: 'Beach House' })] }
  assert.equal(await connect(), PAGE)
  assert.equal(saved().status, 'pick')
  assert.match((await h.syncProfile('c1', { by: null })).error, /pick/)
  assert.equal(world.edits().length, 0)
  assert.equal((await h.pageAction(TOKEN, { action: 'pick', name: 'locations/99' })).ok, false)
  assert.equal((await h.pageAction(TOKEN, { action: 'pick', name: 'locations/8' })).ok, true)
  assert.equal(saved().location.name, 'locations/8')
})

test('one profile that looks nothing like them is asked about, never assumed', () => {
  const b = { name: 'Acme Roofing', phones: ['6035550142'], site: 'https://acmeroof.com', placeIds: [] }
  const f = (o) => ({ account: 'accounts/1', location: profile(o) })
  assert.equal(h.plan.pickLocation([f({ title: 'Beach House', phoneNumbers: {} })], b).kind, 'ask')
  assert.equal(h.plan.pickLocation([f({}), { ...f({}), account: 'accounts/2' }], b).kind, 'one')
  assert.equal(h.plan.pickLocation([f({}), f({ name: 'locations/2' })], b).kind, 'ask')
})

test('a profile another client has connected can’t be connected twice', async () => {
  db.settings.set('gbp.google.other', JSON.stringify({ status: 'connected', location: { account: 'accounts/1', name: 'locations/1', title: 'Acme', town: '' } }))
  assert.equal(await connect(), `${PAGE}?e=taken`)
  assert.equal(saved(), null)
})

test('an update sets the website, adds what’s missing, posts a photo and a guide, and tells the owner', async () => {
  await connect()
  const r = await h.syncProfile('c1', { by: 'alex@x' })
  assert.equal(r.error, null)
  assert.deepEqual(world.edits().map((c) => c.q.updateMask), ['websiteUri', 'serviceItems', 'serviceArea'])
  const l = world.locations['accounts/1'][0]
  assert.equal(l.websiteUri, 'https://acmeroof.com')
  // Theirs first and untouched, price and all; "Roof repairs" is already there; the license line isn't ours to say.
  assert.deepEqual(l.serviceItems[0], profile().serviceItems[0])
  assert.deepEqual(l.serviceItems.slice(1).map((s) => s.freeFormServiceItem.label.displayName), ['Gutter cleaning'])
  assert.deepEqual(l.serviceArea.places.placeInfos.map((p) => p.placeId), ['p-boston', 'p-quincy'])
  assert.equal(l.serviceArea.businessType, 'CUSTOMER_LOCATION_ONLY')
  assert.deepEqual(world.made('/media').map((c) => c.body.sourceUrl), [`${HUB}/hl/media/m1.jpg`])
  const [post] = world.made('/localPosts')
  assert.equal(post.path, '/v4/accounts/1/locations/1/localPosts')
  assert.equal(post.body.callToAction.url, 'https://acmeroof.com/blog/roof-signs')
  assert.match(post.body.summary, /^When to replace a roof\.\n\nFive signs/)
  assert.equal(post.body.media[0].sourceUrl, 'https://acmeroof.com/a/roof.jpg')
  assert.equal(h.mail.length, 1)
  assert.equal(h.mail[0].to, 'sam@example.com')
  assert.match(h.mail[0].body, /Website button set to acmeroof\.com \(it was https:\/\/facebook\.com\/acme\)/)
  assert.match(h.mail[0].body, /disconnect any time here/)
  // Again: nothing left to do, and no second email.
  const n = [world.edits().length, world.made('').length]
  assert.deepEqual((await h.syncProfile('c1', { by: null })).did, [])
  assert.deepEqual([world.edits().length, world.made('').length], n)
  assert.equal(h.mail.length, 1)
})

test('a preview says what it would do and changes nothing', async () => {
  await connect()
  const before = db.settings.get('gbp.google.c1')
  const r = await h.syncProfile('c1', { by: null, dry: true })
  assert.equal(r.did.length, 5)
  assert.equal(world.edits().length, 0)
  assert.equal(world.made('').length, 0)
  assert.equal(h.mail.length, 0)
  assert.equal(db.settings.get('gbp.google.c1'), before)
})

test('what the owner changes back stays theirs', async () => {
  await connect()
  await h.syncProfile('c1', { by: null })
  const l = world.locations['accounts/1'][0]
  const n = world.edits().length
  l.websiteUri = 'https://their-other-site.com'
  l.serviceItems = l.serviceItems.slice(0, 1)
  l.serviceArea.places.placeInfos = l.serviceArea.places.placeInfos.slice(0, 1)
  const r = await h.syncProfile('c1', { by: null })
  assert.equal(world.edits().length, n)
  assert.match(r.left.join(' '), /changed to https:\/\/their-other-site\.com after we set it/)
})

test('a field Google has its own change to is left alone', async () => {
  await connect()
  world.locations['accounts/1'][0].metadata.hasGoogleUpdated = true
  world.updated = { diffMask: 'websiteUri,phoneNumbers.primaryPhone' }
  const r = await h.syncProfile('c1', { by: null })
  assert.deepEqual(world.edits().map((c) => c.q.updateMask), ['serviceItems', 'serviceArea'])
  assert.match(r.left.join(' '), /Google has its own change/)
})

test('no link to a site that’s down, no change to an unverified or closed profile, no service area for a storefront', async () => {
  await connect()
  world.siteUp = false
  await h.syncProfile('c1', { by: null })
  assert.ok(!world.edits().some((c) => c.q.updateMask === 'websiteUri'))
  assert.equal(world.made('/localPosts').length, 0)
  const n = world.edits().length
  for (const o of [{ metadata: { hasVoiceOfMerchant: false } }, { openInfo: { status: 'CLOSED_PERMANENTLY' } }]) {
    world.locations['accounts/1'] = [profile(o)]
    assert.ok((await h.syncProfile('c1', { by: null })).error)
  }
  assert.equal(world.edits().length, n)
  assert.match(h.plan.serviceAreaEdit(profile({ serviceArea: undefined }), [], {}).why, /no service area/)
})

test('Google not open to us yet: they stay connected, and it’s said plainly', async () => {
  const zero = JSON.stringify({ error: { code: 429, message: 'Quota exceeded', details: [{ metadata: { quota_limit_value: '0' } }] } })
  world.fail = (c) => (c.host.startsWith('mybusiness') ? [429, zero] : null)
  assert.equal(await connect(), PAGE)
  assert.equal(saved().status, 'connected')
  assert.equal(saved().trouble.kind, 'not_approved')
  // Approved later: the profile is found then.
  world.fail = () => null
  assert.equal((await h.syncProfile('c1', { by: null })).error, null)
  assert.equal(saved().location.name, 'locations/1')
  assert.equal(saved().trouble, null)
})

test('a sign-in Google ended is marked broken and not tried again', async () => {
  await connect()
  await h.setConnectMode('on', 'alex@x')
  world.fail = (c) => (c.path === '/token' ? [400, JSON.stringify({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' })] : null)
  await h.maybeSyncGoogleProfiles(Date.now())
  assert.equal(saved().status, 'broken')
  const n = world.calls.length
  await h.maybeSyncGoogleProfiles(Date.now() + 86_400_000)
  assert.equal(world.calls.length, n)
})

test('a post that may have gone out isn’t sent twice; a photo Google was too busy for is tried again', async () => {
  await connect()
  world.fail = (c) => (c.path.endsWith('/localPosts') ? [500, ''] : null)
  await h.syncProfile('c1', { by: null })
  world.fail = () => null
  await h.syncProfile('c1', { by: null })
  assert.equal(world.made('/localPosts').length, 1)
  db.settings.delete('gbp.google.c1')
  await connect()
  const before = world.made('/media').length
  world.fail = (c) => (c.path.endsWith('/media') ? [429, ''] : null)
  await h.syncProfile('c1', { by: null })
  world.fail = () => null
  await h.syncProfile('c1', { by: null })
  assert.equal(world.made('/media').length, before + 2)
})

test('one update a week, daily checks only when On, and a client who leaves is disconnected', async () => {
  await connect()
  await h.maybeSyncGoogleProfiles(Date.now())
  assert.equal(world.edits().length, 0, 'Test changes nothing on its own')
  await h.setConnectMode('on', 'alex@x')
  await h.maybeSyncGoogleProfiles(Date.now() + 600_000)
  assert.equal(world.made('/localPosts').length, 1)
  world.guides = ['roof-signs', 'ice-dams']
  await h.syncProfile('c1', { by: null })
  assert.equal(world.made('/localPosts').length, 1)
  assert.equal(h.plan.postDue('2026-12-01T10:00:00Z', Date.parse('2026-12-08T09:00:00Z')), true)
  assert.equal(h.plan.postDue('2026-12-01T10:00:00Z', Date.parse('2026-12-06T09:00:00Z')), false)
  boards.c1.active = false
  await h.maybeSyncGoogleProfiles(Date.now() + 86_400_000)
  assert.equal(saved().status, 'disconnected')
  assert.equal(world.calls.at(-1).path, '/revoke')
})

test('the Genisys OS card: nothing until it’s On and they have a profile, then an ask, then what we last did', async () => {
  boards.c1.effectiveStatus = 'has_profile'
  assert.equal(await h.osConnect('c1'), null, 'Test asks nobody')
  await h.setConnectMode('on', 'alex@x')
  assert.deepEqual(await h.osConnect('c1'), { status: 'ready', profile: null, last: null, href: `/gbp-setup/${TOKEN}/connect` })
  boards.c1.effectiveStatus = 'needed'
  assert.equal(await h.osConnect('c1'), null, 'no profile yet: nothing to connect')
  boards.c1.state.clientDoneAt = '2026-12-01T00:00:00Z'
  assert.equal((await h.osConnect('c1')).status, 'ready')
  await connect()
  await h.syncProfile('c1', { by: null })
  const c = await h.osConnect('c1')
  assert.equal(c.status, 'connected')
  assert.ok(c.last.what && c.last.at)
  assert.ok(!/sam@|"rt"/.test(JSON.stringify(c)))
  await h.setConnectMode('off', 'alex@x')
  assert.equal((await h.osConnect('c1')).status, 'connected', 'they can still get to Disconnect')
  boards.c1.active = false
  assert.equal(await h.osConnect('c1'), null)
})

test('the card’s route: the owner gets their page, Genisys gets the board, anyone else gets nothing', async () => {
  const run = async (guard, clientId = 'c1') => {
    const { outputText } = ts.transpileModule(readFileSync(join(root, 'src/app/api/hl/accounts/[id]/google-profile/route.ts'), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
    const stubs = {
      'next/server': { NextResponse: Response },
      '@/lib/gbp-connect': { osConnect: async () => ({ status: 'ready', profile: null, last: null, href: '/gbp-setup/secret/connect' }) },
      '@/lib/hl/http': { hlAccountGuard: async () => guard, hlAccountOr404: async (id) => ({ id, clientId }) },
    }
    const m = { exports: {} }
    new Function('module', 'exports', 'require', outputText)(m, m.exports, (id) => stubs[id])
    return m.exports.GET(new Request('https://hub.example/'), { params: Promise.resolve({ id: 'a' }) })
  }
  const owner = await (await run({ admin: false })).json()
  assert.equal(owner.connect.href, '/gbp-setup/secret/connect')
  const staff = await (await run({ admin: true })).json()
  assert.equal(staff.connect.board, '/clients/c1/gbp')
  assert.ok(!('href' in staff.connect), 'the agreement is the owner’s to make')
  assert.equal((await run(Response.json({}, { status: 404 }))).status, 404)
  assert.deepEqual(await (await run({ admin: false }, null)).json(), { connect: null })
})

test('disconnect ends our access, deletes the sign-in and keeps what was agreed', async () => {
  await connect()
  await h.syncProfile('c1', { by: null })
  assert.equal((await h.pageAction(TOKEN, { action: 'disconnect' })).ok, true)
  assert.match(world.calls.at(-1).body, /token=rt/)
  const c = saved()
  assert.equal(c.refresh, null)
  assert.equal(c.email, null)
  assert.equal(c.location, null)
  assert.ok(c.consent.at)
  assert.ok(!JSON.stringify(c.changes).includes('facebook.com'))
  assert.match((await h.syncProfile('c1', { by: null })).error, /Not connected/)
})

test('an owner’s notice that failed goes out on the next round', async () => {
  await connect()
  h.o.mailFails = true
  await h.syncProfile('c1', { by: null })
  assert.ok(saved().changes.every((c) => !c.noticedAt))
  h.o.mailFails = false
  await h.maybeSyncGoogleProfiles(Date.now())
  assert.equal(h.mail.length, 1)
  assert.ok(saved().changes.every((c) => c.noticedAt))
})

test('guides with a price, a phone number or a license claim are never posted; other sites’ pages aren’t guides', () => {
  const html = (d) => `<title>A guide to new roofs</title><meta name="description" content="${d}">`
  const ok = 'What to check on your roof after a storm, and when to call someone out to look.'
  assert.ok(h.plan.postFrom('https://a.com/blog/x', html(ok)))
  for (const d of [`${ok} From $99.`, `${ok} Call (603) 555-0142.`, `${ok} We are fully licensed.`, 'Short.']) assert.equal(h.plan.postFrom('https://a.com/blog/x', html(d)), null, d)
  const map = ['https://a.com/blog/x', 'https://b.com/blog/y', 'https://a.com/blog', 'https://a.com/services/z', 'http://a.com/blog/w'].map((u) => `<url><loc>${u}</loc></url>`).join('')
  assert.deepEqual(h.plan.guidesIn(map, 'https://www.a.com'), ['https://a.com/blog/x'])
})

test('what Google told us is dropped after 30 days; what we did stays', () => {
  const at = '2026-11-01T00:00:00Z'
  const c = [{ at, what: 'Website button set to a.com', from: 'https://old.com', by: null, noticedAt: at }]
  assert.equal(h.plan.pruneChanges(c, Date.parse('2026-11-20T00:00:00Z'))[0].from, 'https://old.com')
  assert.deepEqual(h.plan.pruneChanges(c, Date.parse('2026-12-02T00:00:00Z'))[0], { ...c[0], from: null })
})
