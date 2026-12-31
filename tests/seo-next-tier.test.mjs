import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The next tier of SEO work (src/lib/seo/next-tier.ts): striking pages, page-one CTR gaps,
// unindexed money pages, stale sites, shared Search Console properties, and the scaled
// striking floor the weekly engine uses. Pure rules — no database.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath) {
  const source = readFileSync(absPath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  const localRequire = createRequire(pathToFileURL(absPath))
  new Function('module', 'exports', 'require', outputText)(m, m.exports, localRequire)
  return m.exports
}

const nt = loadTs(join(root, 'src/lib/seo/next-tier.ts'))
const now = new Date('2026-12-30T12:00:00Z')

// Roof Doc's striking pairs, Nov 24 – Dec 21 (query, page, clicks, impressions, position).
const roofDocPairs = [
  ['the roof doc', '/', 0, 4, 4.8],
  ['roof doc', '/service-areas/brooklyn', 1, 10, 6.8],
  ['roof doctor', '/', 0, 4, 6.8],
  ['roof doc', '/gallery', 0, 3, 8.3],
  ['roof doctors', '/service-areas', 0, 3, 8.7],
  ['gutters near me', '/service-areas/brooklyn', 0, 4, 9.8],
  ['roof doc', '/services/roofing', 0, 3, 13],
  ['gutters', '/services/gutters', 0, 5, 20],
  ['guttering services new york city', '/services/gutters', 0, 8, 21.9],
  ['gutter installation brooklyn', '/services/gutters', 0, 2, 77],
]

function site(over = {}) {
  return {
    siteId: 's1',
    name: 'Roof Doc',
    liveUrl: 'https://roofdoc.org',
    host: 'roofdoc.org',
    gscProperty: 'sc-domain:roofdoc.org',
    repo: 'nxrth007/roofdoc',
    client: { id: 'c1', name: 'Roof Doc', lifecycle: 'active', archived: false },
    billing: { state: 'none', status: null, cancelAtPeriodEnd: false, trialEnd: null, periodEnd: null },
    search: { checkedAt: '', range: { start: '2026-11-24', end: '2026-12-21' }, totals: { clicks: 5, impressions: 221, ctr: 0.02, position: 30.8 }, prior: { clicks: 1, impressions: 42, ctr: 0, position: 0 }, queries: 65, striking: 8, error: null },
    index: { checkedAt: '', listed: 15, foreign: 0, inspected: 15, indexed: 11, notIndexed: 4, coverage: {}, error: null },
    home: { state: 'indexed', text: '' },
    lastWorkAt: '2026-11-22T00:00:00Z',
    pairs: roofDocPairs,
    pages: [
      { path: '/about', verdict: 'NEUTRAL', coverage: 'Discovered - currently not indexed', crawledAt: null, googleCanonical: null, inspectedAt: '' },
      { path: '/contact', verdict: 'NEUTRAL', coverage: 'Discovered - currently not indexed', crawledAt: null, googleCanonical: null, inspectedAt: '' },
      { path: '/service-areas/staten-island', verdict: 'NEUTRAL', coverage: 'Discovered - currently not indexed', crawledAt: null, googleCanonical: null, inspectedAt: '' },
      { path: '/services', verdict: 'NEUTRAL', coverage: 'URL is unknown to Google', crawledAt: null, googleCanonical: null, inspectedAt: '' },
      { path: '/terms', verdict: 'NEUTRAL', coverage: 'Discovered - currently not indexed', crawledAt: null, googleCanonical: null, inspectedAt: '' },
      { path: '/', verdict: 'PASS', coverage: 'Submitted and indexed', crawledAt: null, googleCanonical: null, inspectedAt: '' },
    ],
    ...over,
  }
}

test('page kinds: money pages are home, service, city and contact', () => {
  assert.equal(nt.pageKind('/'), 'home')
  assert.equal(nt.pageKind('https://roofdoc.org/services/gutters/'), 'service')
  assert.equal(nt.pageKind('/service-areas/brooklyn'), 'area')
  assert.equal(nt.pageKind('/contact'), 'contact')
  assert.equal(nt.pageKind('/blog/how-to-choose-gutters'), 'blog')
  assert.equal(nt.pageKind('/service-areas'), 'other')
  assert.equal(nt.pageKind('/services'), 'other')
})

test('striking pages group a page’s queries and skip positions outside 4–20', () => {
  const pages = nt.strikingPages(nt.pairsFromPortfolio(roofDocPairs))
  const brooklyn = pages.find((p) => p.path === '/service-areas/brooklyn')
  assert.ok(brooklyn)
  assert.equal(brooklyn.impressions, 14)
  assert.deepEqual(brooklyn.queries.map((q) => q.query), ['roof doc', 'gutters near me'])
  // position 21.9 and 77 are past page two: not striking.
  const gutters = pages.find((p) => p.path === '/services/gutters')
  assert.equal(gutters.queries.length, 1)
  assert.equal(gutters.queries[0].query, 'gutters')
  // Money pages outrank the gallery at a similar position.
  assert.ok(pages.findIndex((p) => p.path === '/service-areas/brooklyn') < pages.findIndex((p) => p.path === '/gallery'))
})

test('ctr gaps: page-one pages earning under half their expected clicks', () => {
  const pairs = nt.pairsFromPortfolio([
    ['pressure washing service near me', '/service-areas/fair-oaks', 0, 19, 5.7],
    ['power washing services near me', '/service-areas/fair-oaks', 0, 13, 7],
    ['royal driveway', '/', 6, 20, 1.2],
  ])
  const gaps = nt.ctrGaps(pairs)
  assert.equal(gaps.length, 1)
  assert.equal(gaps[0].path, '/service-areas/fair-oaks')
  assert.equal(gaps[0].clicks, 0)
  // The home page gets 30% at position 1: no gap.
  assert.ok(!gaps.some((g) => g.path === '/'))
})

test('index fixes: money pages first, legal pages dropped, a fix per coverage state', () => {
  const fixes = nt.indexFixes(site().pages)
  assert.deepEqual(fixes.map((f) => f.path), ['/service-areas/staten-island', '/contact', '/about', '/services'])
  assert.match(fixes.find((f) => f.path === '/services').fix, /never found it/)
  assert.match(fixes.find((f) => f.path === '/contact').fix, /hasn’t fetched it/)
})

test('site next tier: stale, money pages not indexed, plain-English next steps', () => {
  const s = nt.siteNextTier(site(), now)
  assert.equal(s.stale, true)
  assert.equal(s.daysSinceWork, 38)
  assert.equal(s.moneyPagesNotIndexed, 2)
  assert.ok(s.extraClicks > 0)
  assert.equal(s.next.length, 3)
  assert.match(s.next[0], /\/service-areas\/brooklyn/)
  assert.ok(s.next.some((n) => /indexed/.test(n)))
})

test('portfolio: inactive clients skipped, a shared Search Console property flagged and sorted last', () => {
  const sites = [
    site({ siteId: 'a', name: 'No', gscProperty: 'https://allappliancerepairs.org/', pairs: [['appliance repair', '/', 0, 400, 6]] }),
    site({ siteId: 'b', name: 'All Appliance repair Rus', gscProperty: 'https://allappliancerepairs.org', client: { id: 'c2', name: 'Rus', lifecycle: 'churned', archived: false } }),
    site({ siteId: 'c', name: 'Roof Doc' }),
  ]
  const r = nt.portfolioNextTier(sites, now)
  assert.equal(r.skippedInactive, 1)
  assert.deepEqual(r.sites.map((s) => s.name), ['Roof Doc', 'No'])
  assert.equal(r.sharedProperties.length, 1)
  assert.match(r.sites[1].flags[0], /also linked to All Appliance repair Rus/)
  assert.match(nt.nextTierText(r), /Shared Search Console property/)
})

test('the weekly striking floor scales with the site', () => {
  assert.equal(nt.strikingFloor(60_000, 28), 20)
  assert.equal(nt.strikingFloor(2_105, 28), 10)
  assert.equal(nt.strikingFloor(800, 28), 5)
  assert.equal(nt.strikingFloor(221, 90), 10)
})

test('planner lines list pages to retitle from the weekly snapshot', () => {
  const row = (query, page, clicks, impressions, position) => ({ query, page, clicks, impressions, ctr: impressions ? clicks / impressions : 0, position })
  const lines = nt.plannerLines({
    striking: [row('gutters near me', 'https://roofdoc.org/service-areas/brooklyn', 0, 4, 9.8), row('roof doc', 'https://roofdoc.org/service-areas/brooklyn', 1, 10, 6.8)],
    topPages: [row(null, 'https://roofdoc.org/service-areas/fair-oaks', 0, 40, 6.5)],
  })
  const text = lines.join('\n')
  assert.match(text, /Existing pages to retitle first/)
  assert.match(text, /\/service-areas\/brooklyn \[area\]/)
  assert.match(text, /people see but don’t click/)
  assert.deepEqual(nt.plannerLines(null), [])
  assert.deepEqual(nt.plannerLines({ striking: [], topPages: [] }), [])
})
