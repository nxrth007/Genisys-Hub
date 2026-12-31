import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Google reviews on client websites (src/lib/site-reviews-plan.ts, site-reviews.ts). Every visit to a site asks the
// Hub; Google may be asked once a day per client. Sites that asked Google themselves billed 1,544 Lovable
// credits in two weeks (2026-12-30), so what's tested hardest here is how often Google gets asked.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const nodeRequire = createRequire(import.meta.url)

function load(file, stubs = {}) {
  const { outputText } = ts.transpileModule(readFileSync(join(root, file), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const m = { exports: {} }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, (id) => stubs[id] ?? nodeRequire(id))
  return m.exports
}

const plan = load('src/lib/site-reviews-plan.ts')
const CLIENT = 'cmtestclient0000000000001'
const PLACE = 'ChIJN1t_tDeuEmsRUsoyG83frY4'
const HOUR = 3_600_000

const google = {
  id: PLACE,
  rating: 4.9,
  userRatingCount: 12,
  googleMapsUri: 'https://maps.google.com/?cid=1',
  reviews: [{ rating: 5, relativePublishTimeDescription: '2 months ago', text: { text: 'Great', languageCode: 'en' }, originalText: { text: 'Great' }, googleMapsUri: 'https://maps.google.com/r/1', authorAttribution: { displayName: 'A Person', uri: 'https://maps.google.com/u/1', photoUri: 'https://lh3.googleusercontent.com/a/1' }, flagContentUri: 'x' }],
}

/** The Hub with a fake database and a fake Google. `now` moves by hand; every Google call is counted. */
function hub({ reviewLink = `https://search.google.com/local/writereview?placeid=${PLACE}`, board = null, search = { candidates: [], error: null, v: 2 } } = {}) {
  const rows = new Map()
  const h = { rows, calls: 0, searches: 0, answer: () => ({ ok: true, status: 200, json: async () => google }), now: Date.parse('2026-12-30T12:00:00Z') }
  const prisma = {
    appSetting: {
      findUnique: async ({ where }) => (rows.has(where.key) ? { value: rows.get(where.key) } : null),
      upsert: async ({ where, update }) => void rows.set(where.key, update.value),
      findMany: async () => [...rows].map(([key, value]) => ({ key, value })),
    },
    client: { findUnique: async ({ where }) => (where.id === CLIENT ? { id: CLIENT } : null), findMany: async () => [{ id: CLIENT, name: 'Acme' }] },
    hlAccount: { findUnique: async () => ({ profile: { reviewLink } }) },
  }
  let used = 0
  const lib = load('src/lib/site-reviews.ts', {
    '@/lib/prisma': { prisma },
    '@/lib/gbp-plan': { listingVerdict: (l) => (l?.candidates?.length ? { kind: 'claim', listings: l.candidates } : { kind: 'create', listings: [] }) },
    '@/lib/gbp-setup': { gbpBoard: async () => board, searchMapsListings: async () => (h.searches++, search) },
    '@/lib/hl/accounts': { readProfile: (p) => p },
    '@/lib/hl/google-profile-link': load('src/lib/hl/google-profile-link.ts'),
    '@/lib/hl/twilio': { publicBase: () => 'https://os.leadgenisys.com' },
    '@/lib/places-key': { placesApiKey: async () => 'key' },
    '@/lib/rate-limit': { checkRateLimit: (_k, limit) => (used++ < limit ? { ok: true } : { ok: false }) },
    '@/lib/site-reviews-plan': plan,
  })
  const realFetch = globalThis.fetch
  const realNow = Date.now
  const realLog = console.error
  h.run = async (fn) => {
    globalThis.fetch = async () => (h.calls++, h.answer())
    Date.now = () => h.now
    console.error = () => {}
    const RealDate = Date
    globalThis.Date = class extends RealDate {
      constructor(...a) {
        super(...(a.length ? a : [h.now]))
      }
    }
    globalThis.Date.now = () => h.now
    try {
      return await fn(lib)
    } finally {
      globalThis.Date = RealDate
      Date.now = realNow
      globalThis.fetch = realFetch
      console.error = realLog
    }
  }
  return h
}

test('a thousand visits in a day ask Google once, and the next day once more', async () => {
  const h = hub()
  await h.run(async (lib) => {
    const first = await lib.siteReviews(CLIENT)
    assert.equal(first.rating, 4.9)
    assert.equal(first.reviews[0].originalText.text, 'Great')
    for (let i = 0; i < 1000; i++) {
      h.now += 60_000
      await lib.siteReviews(CLIENT)
    }
    assert.equal(h.calls, 1)
    h.now += 8 * HOUR
    await lib.siteReviews(CLIENT)
    assert.equal(h.calls, 2)
  })
})

test('visitors arriving together share one lookup', async () => {
  const h = hub()
  await h.run(async (lib) => {
    const all = await Promise.all(Array.from({ length: 50 }, () => lib.siteReviews(CLIENT)))
    assert.ok(all.every((p) => p.rating === 4.9))
    assert.equal(h.calls, 1)
  })
})

test('when Google fails: asked again an hour later, the last answer stays three days, then no cards', async () => {
  const h = hub()
  await h.run(async (lib) => {
    await lib.siteReviews(CLIENT)
    h.answer = () => ({ ok: false, status: 500, json: async () => ({ error: { message: 'down' } }) })
    h.now += 25 * HOUR
    assert.equal((await lib.siteReviews(CLIENT)).rating, 4.9)
    for (let i = 0; i < 59; i++) {
      h.now += 60_000
      await lib.siteReviews(CLIENT)
    }
    assert.equal(h.calls, 2, 'one failed try, not one a visit')
    h.now += 50 * HOUR
    assert.deepEqual(await lib.siteReviews(CLIENT), {})
  })
})

test('no such client, or no listing known: Google is never asked', async () => {
  const h = hub({ reviewLink: '' })
  await h.run(async (lib) => {
    assert.equal(await lib.siteReviews('cmsomeoneelse00000000000'), null)
    assert.equal(h.rows.size, 0, 'a made-up client saves nothing')
    assert.deepEqual(await lib.siteReviews(CLIENT), {})
    assert.equal(h.calls, 0)
    assert.equal(h.searches, 0, 'a visit never searches Google Maps')
  })
})

test('the day’s cap holds whatever happens', async () => {
  const h = hub()
  await h.run(async (lib) => {
    for (let i = 0; i < 300; i++) {
      h.rows.clear()
      await lib.siteReviews(CLIENT)
    }
    assert.equal(h.calls, plan.REVIEWS_DAILY_CAP)
  })
})

test('building a site looks the listing up, and keeps it only when there is exactly one', async () => {
  const board = { prefill: {}, state: { values: {}, lookup: null } }
  const one = hub({ reviewLink: '', board, search: { candidates: [{ placeId: PLACE }] } })
  await one.run(async (lib) => {
    assert.equal(await lib.findSiteListing(CLIENT), PLACE)
    assert.equal(await lib.findSiteListing(CLIENT), PLACE)
    assert.equal(one.searches, 1)
  })
  const two = hub({ reviewLink: '', board, search: { candidates: [{ placeId: PLACE }, { placeId: `${PLACE}x` }] } })
  await two.run(async (lib) => assert.equal(await lib.findSiteListing(CLIENT), null))
})

test('setting another listing drops the last one’s reviews', async () => {
  const h = hub()
  await h.run(async (lib) => {
    await lib.siteReviews(CLIENT)
    h.answer = () => ({ ok: true, status: 200, json: async () => ({ id: 'x', displayName: { text: 'Ken’s Carpet' }, nationalPhoneNumber: '(555) 555-0100' }) })
    const res = await lib.setSiteListing(CLIENT, 'ChIJother_listing_id_000001', 'alex')
    assert.equal(res.listing.name, 'Ken’s Carpet')
    const saved = plan.parseSaved(h.rows.get(`site-reviews.${CLIENT}`))
    assert.equal(saved.placeId, 'ChIJother_listing_id_000001')
    assert.equal(saved.place, null)
    assert.equal((await lib.setSiteListing(CLIENT, 'nope', 'alex')).ok, false)
  })
})

test('only what a site shows is passed on, word for word', () => {
  const p = plan.placeFrom(google, PLACE)
  assert.deepEqual(Object.keys(p.reviews[0]).sort(), ['authorAttribution', 'googleMapsUri', 'originalText', 'rating', 'relativePublishTimeDescription', 'text'])
  assert.deepEqual(plan.placeFrom({}, PLACE).reviews, [])
  assert.deepEqual(plan.parseSaved('not json'), plan.NO_REVIEWS)
})
