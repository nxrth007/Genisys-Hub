import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { inflateSync } from 'node:zlib'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The Delivery Packet (src/lib/delivery-packet): the PDF that goes with "Send Site Update". How a
// client's live site is read, what the packet may claim, the PDF file itself, and the server side
// (facts, keeping, serving) against stand-ins.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shared = new Map()

/** A src module, with stand-ins for the imports named in `stubs`; the rest load for real (pure modules). */
function loadTs(absPath, stubs = {}, cache = shared) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (Object.hasOwn(stubs, id)) return stubs[id]
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path, stubs, cache) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/delivery-packet/plan.ts'))
const pdf = loadTs(join(root, 'src/lib/delivery-packet/pdf.ts'))
const render = loadTs(join(root, 'src/lib/delivery-packet/render.ts'))

// ---- reading their site ----

const LLMS = `# North Country Coating

> Painting and staining in northern Minnesota.

## Services
- [Exterior Painting](https://northcountrycoating.org/services/exterior-painting): Siding, trim and decks.
- [Cabinet Painting](https://northcountrycoating.org/services/cabinet-painting)
- [Someone else's page](https://elsewhere.example/services/x): not theirs

## Service areas
- [Bemidji, MN](https://northcountrycoating.org/service-areas/bemidji)
- [Moorhead, MN](https://www.northcountrycoating.org/service-areas/moorhead)

## Guides
- [Do You Need a Permit to Build a Deck in Bemidji?](https://northcountrycoating.org/blog/deck-permit-bemidji): What the city asks for.

## Contact
- [Call us](https://northcountrycoating.org/contact)
`

const SITEMAP = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://northcountrycoating.org/</loc></url>
  <url><loc>https://northcountrycoating.org/about</loc></url>
  <url><loc>https://northcountrycoating.org/services/exterior-painting</loc></url>
  <url><loc>https://northcountrycoating.org/services/log-home-staining</loc></url>
  <url><loc>https://northcountrycoating.org/service-areas/bemidji</loc></url>
  <url><loc>https://northcountrycoating.org/blog/deck-permit-bemidji</loc></url>
  <url><loc>https://northcountrycoating.org/blog/deck-permit-bemidji</loc></url>
</urlset>`

test('llms.txt: its services, towns and guides, never links to other sites', () => {
  const r = plan.readLlmsTxt(LLMS, 'northcountrycoating.org')
  assert.deepEqual(
    r.services.map((s) => s.name),
    ['Exterior Painting', 'Cabinet Painting'],
  )
  assert.equal(r.services[0].about, 'Siding, trim and decks.')
  assert.equal(r.services[1].about, null)
  assert.deepEqual(
    r.towns.map((t) => t.name),
    ['Bemidji, MN', 'Moorhead, MN'],
    'www. is the same site',
  )
  assert.equal(r.articles.length, 1)
  assert.equal(r.articles[0].title, 'Do You Need a Permit to Build a Deck in Bemidji?')
  assert.equal(plan.readLlmsTxt('## Contact\n- [Call](https://x.example/contact)', 'x.example').services.length, 0, 'a contact list is none of them')
})

test('the sitemap: how many pages, and its service, town and article pages by their paths', () => {
  const r = plan.readSitemap(SITEMAP)
  assert.equal(r.pages, 6, 'a page listed twice counts once')
  assert.deepEqual(
    r.services.map((s) => s.name),
    ['Exterior Painting', 'Log Home Staining'],
  )
  assert.deepEqual(
    r.towns.map((t) => t.name),
    ['Bemidji'],
  )
  assert.deepEqual(
    r.articles.map((a) => a.title),
    ['Deck Permit Bemidji'],
  )
})

test('the site map: llms.txt names where it has them, the sitemap count, nothing at all when neither reads', () => {
  const both = plan.siteMapFrom({ llms: LLMS, sitemap: SITEMAP, host: 'northcountrycoating.org' })
  assert.equal(both.services.length, 2, 'llms.txt names win')
  assert.equal(both.pages, 6)
  assert.equal(both.aiSummary, true)
  const onlySitemap = plan.siteMapFrom({ llms: '<html>Not found</html>', sitemap: SITEMAP, host: 'northcountrycoating.org' })
  assert.equal(onlySitemap.aiSummary, false, 'a 200 page that isn’t an llms.txt doesn’t count')
  assert.equal(onlySitemap.services[1].name, 'Log Home Staining')
  assert.equal(plan.siteMapFrom({ llms: null, sitemap: '<html>404</html>', host: 'x.example' }), null)
})

test('a page title as Google shows it', () => {
  assert.equal(plan.pageTitle('<head><title>\n  Painting &amp; Staining in Bemidji, MN | North Country Coating </title></head>'), 'Painting & Staining in Bemidji, MN | North Country Coating')
  assert.equal(plan.pageTitle('<title>Jo&#39;s Roofing</title>'), "Jo's Roofing")
  assert.equal(plan.pageTitle('<p>no title</p>'), null)
})

// ---- what the packet may claim ----

const AT = new Date('2026-12-10T17:00:00Z')

function facts(over = {}) {
  return {
    business: 'North Country Coating LLC',
    firstName: 'Dana',
    at: AT,
    site: { url: 'https://northcountrycoating.org', host: 'northcountrycoating.org' },
    map: plan.siteMapFrom({ llms: LLMS, sitemap: SITEMAP, host: 'northcountrycoating.org' }),
    sample: { title: 'Painting and Staining in Bemidji, MN | North Country Coating', url: 'https://northcountrycoating.org/service-areas/bemidji' },
    plan: { name: 'Growth', price: '$297/mo' },
    line: { number: '+18556090482', texting: 'approved', ringsOwner: true },
    automations: { quoteForm: true, chat: true, missedCall: true, reviews: true },
    reviewLink: 'https://g.page/r/example/review',
    searchConsole: true,
    login: 'sending',
    appUrl: 'https://hub.example/login',
    ...over,
  }
}

const item = (groups, title) => groups.flatMap((g) => g.items).find((i) => i.title.startsWith(title))

test('the checklist marks done only what there is evidence of', () => {
  const g = plan.packetChecklist(facts())
  assert.deepEqual(
    g.map((x) => x.title),
    ['Your website', 'Getting found', 'Catching every lead', 'Reviews and your app'],
  )
  assert.equal(item(g, 'A page for each of your 2 services').state, 'done')
  assert.equal(item(g, 'A page for each of the 2 areas').detail, 'Bemidji and Moorhead.', 'towns without their state')
  assert.equal(item(g, 'Your business line: (855) 609-0482').state, 'done')
  assert.equal(item(g, 'Approved for texting').state, 'done')

  // Texting under review, calls not set, the review link not in: under way, never done.
  const w = plan.packetChecklist(facts({ line: { number: '+18556090482', texting: 'pending', ringsOwner: false }, reviewLink: null, automations: { quoteForm: true, chat: false, missedCall: false, reviews: true } }))
  assert.equal(item(w, 'Texting approval').state, 'working')
  assert.equal(item(w, 'Your business line').state, 'working')
  assert.equal(item(w, 'Instant replies').state, 'working')
  assert.equal(item(w, 'Missed-call text-back').state, 'working')
  assert.equal(item(w, 'Google review requests').state, 'working')

  // A client still on GoHighLevel: nothing about Genisys OS the Hub can't see.
  const ghl = plan.packetChecklist(facts({ line: null, automations: null, login: 'not_on_os', appUrl: null }))
  assert.equal(item(ghl, 'Your business line'), undefined)
  assert.equal(item(ghl, 'Missed-call text-back'), undefined)
  assert.equal(item(ghl, 'Your Genisys OS login'), undefined)

  // The site couldn't be read: no page counts, no articles claimed.
  const blind = plan.packetChecklist(facts({ map: null, sample: null }))
  assert.equal(item(blind, 'Designed and built your website').detail, 'Written around your services, your towns and your work.')
  assert.equal(item(blind, 'Published'), undefined)
  assert.equal(item(blind, 'Told Google about every page'), undefined)

  // One of each reads as one.
  const one = plan.siteMapFrom({ llms: '# X\n## Services\n- [Decks](https://x.example/services/decks)\n## Service areas\n- [Fredericksburg, Virginia](https://x.example/service-areas/fredericksburg)\n', sitemap: null, host: 'x.example' })
  const solo = plan.packetChecklist(facts({ map: one }))
  assert.ok(item(solo, 'A page for your service'))
  assert.ok(item(solo, 'A page for the area you serve'))
  assert.equal(item(solo, 'Expert articles for your site').state, 'next', 'no articles yet: coming next')
})

test('the numbers across the top, the price in words, towns and lists', () => {
  assert.deepEqual(plan.packetStats(facts()), [
    { value: 6, label: 'pages on your site' },
    { value: 2, label: 'service pages' },
    { value: 2, label: 'town pages' },
    { value: 1, label: 'expert article' },
  ])
  assert.deepEqual(plan.packetStats(facts({ map: null })), [])
  assert.equal(plan.priceWords('$297/mo'), '$297 a month')
  assert.equal(plan.priceWords('$1,297.00/mo'), '$1,297 a month')
  assert.equal(plan.priceWords('$500/yr'), '$500/yr')
  assert.equal(plan.priceWords(null), null)
  assert.equal(plan.townWord('Bemidji, MN'), 'Bemidji')
  assert.equal(plan.townWord('Fredericksburg, Virginia'), 'Fredericksburg, Virginia')
  assert.equal(plan.listOf(['a', 'b', 'c', 'd', 'e'], 3), 'a, b, c and 2 more')
  assert.equal(plan.listOf(['a', 'b']), 'a and b')
})

test('the text’s lines stay in the plain SMS alphabet, and the file gets a tidy name', () => {
  const lines = plan.packetLines('https://hub.example/packet/abcdefghijklmnopqrstuv')
  assert.equal(lines, "Your Delivery Packet, a plain-English PDF of everything we've built for you:\nhttps://hub.example/packet/abcdefghijklmnopqrstuv")
  assert.match(lines, /^[\x0a\x20-\x7e]+$/, 'no curly quotes: one would make the whole text the 70-character kind')
  assert.equal(plan.packetFileName('North Country Coating LLC'), 'North Country Coating LLC - Delivery Packet.pdf')
  assert.equal(plan.packetFileName('Façade & Co. 🚀 "Best"'), 'Facade & Co. Best - Delivery Packet.pdf')
  assert.equal(plan.packetFileName('🚀'), 'Genisys - Delivery Packet.pdf')
  assert.match('abcdefghijklmnopqrstuv', plan.PACKET_TOKEN)
  assert.doesNotMatch('abc', plan.PACKET_TOKEN)
  assert.doesNotMatch('abcdefghijklmnopqrstu/', plan.PACKET_TOKEN)
})

// ---- the PDF ----

test('text becomes what Helvetica can show, and wraps inside its width', () => {
  assert.deepEqual(pdf.winAnsi('It’s — “ok”'), [0x49, 0x74, 0x92, 0x73, 0x20, 0x97, 0x20, 0x93, 0x6f, 0x6b, 0x94])
  assert.deepEqual(pdf.winAnsi('é'), [0xe9], 'Latin-1 as it is')
  assert.deepEqual(pdf.winAnsi('Ş'), [0x53], 'other accents dropped')
  assert.deepEqual(pdf.winAnsi('a🚀b'), [0x61, 0x62], 'emoji left out')
  assert.equal(pdf.measure('', 'regular', 10), 0)
  assert.ok(pdf.measure('W', 'bold', 10) > pdf.measure('i', 'bold', 10))
  const text = 'Google can only send people through doors that exist. A typical contractor site has five: Home, About, Services, Gallery and Contact.'
  const lines = pdf.wrap(text, 'regular', 10, 200)
  assert.ok(lines.length > 2)
  for (const l of lines) assert.ok(pdf.measure(l, 'regular', 10) <= 200, l)
  assert.equal(lines.join(' '), text)
  const url = pdf.wrap('https://northcountrycoating.org/service-areas/bemidji-and-the-lakes-region', 'regular', 10, 80)
  for (const l of url) assert.ok(pdf.measure(l, 'regular', 10) <= 80, 'a long address breaks where it has to')
  assert.deepEqual(pdf.wrap('a\u00a0b c', 'regular', 10, pdf.measure('a\u00a0b', 'regular', 10) + 0.5), ['a\u00a0b', 'c'], 'a no-break space holds its words together')
})

/** Every bit of text a PDF shows, page by page, from its readable streams. */
function pagesText(bytes) {
  const s = Buffer.from(bytes).toString('latin1')
  const streams = [...s.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1])
  return streams.map((body) =>
    [...body.matchAll(/<([0-9a-f]*)> Tj/g)]
      .map((m) => Buffer.from(m[1], 'hex').toString('latin1'))
      .join(' ')
      .replace(/\x92/g, '’')
      .replace(/\x97/g, '—'),
  )
}

test('the packet: a valid seven-page PDF with their own facts in it', () => {
  const bytes = render.renderPacket(facts(), { compress: false })
  const s = Buffer.from(bytes).toString('latin1')
  assert.ok(s.startsWith('%PDF-1.4\n'))
  assert.ok(s.endsWith('%%EOF\n'))
  assert.equal([...s.matchAll(/\/Type \/Page /g)].length, 7)
  assert.match(s, /\/Type \/Pages \/Count 7 /)

  // The cross-reference table points at each object.
  const start = Number(/startxref\n(\d+)\n/.exec(s)[1])
  assert.ok(s.slice(start).startsWith('xref\n'))
  const offsets = [...s.slice(start).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]))
  assert.ok(offsets.length > 20)
  offsets.forEach((o, i) => assert.ok(s.slice(o).startsWith(`${i + 1} 0 obj\n`), `object ${i + 1}`))

  const pages = pagesText(bytes)
  assert.equal(pages.length, 7)
  assert.match(pages[0], /North Country Coating LLC/)
  assert.match(pages[0], /PREPARED FOR DANA/)
  assert.match(pages[0], /Growth · \$297\/mo/)
  assert.match(pages[2], /Here's everything we've set up for North Country Coating so far\./)
  assert.match(pages[2], /Your business line: \(855\) 609-0482/)
  assert.match(pages[3], /Programmatic SEO, in plain/)
  assert.match(pages[3], /painting and staining in bemidji/, 'the example search reads like its page’s own title')
  assert.match(pages[3], /PAGES IN TOTAL/)
  assert.match(pages[4], /Do You Need a Permit to Build a Deck in Bemidji\?/)
  assert.match(pages[4], /llms\.txt/)
  assert.match(pages[6], /All of this, for \$297 a month\./)
  assert.match(pages[6], /Text DONE/)

  // Their site, the town page and the article are tappable.
  const uris = [...s.matchAll(/\/URI <([0-9a-f]+)>/g)].map((m) => Buffer.from(m[1], 'hex').toString('latin1'))
  assert.ok(uris.includes('https://northcountrycoating.org'))
  assert.ok(uris.includes('https://northcountrycoating.org/service-areas/bemidji'))
  assert.ok(uris.includes('https://northcountrycoating.org/blog/deck-permit-bemidji'))
  assert.ok(uris.includes('https://g.page/r/example/review'))

  // Compressed, as it's sent: the same pages, a fraction of the size.
  const small = render.renderPacket(facts())
  assert.ok(small.byteLength < bytes.byteLength / 2)
  const first = /\/Filter \/FlateDecode >>\nstream\n/.exec(Buffer.from(small).toString('latin1'))
  assert.ok(first)
  const len = Number(/\/Length (\d+) \/Filter \/FlateDecode >>\nstream\n/.exec(Buffer.from(small).toString('latin1'))[1])
  assert.match(inflateSync(Buffer.from(small).subarray(first.index + first[0].length, first.index + first[0].length + len)).toString('latin1'), /BT/)
})

test('what the Hub can’t see stays out of the packet', () => {
  const pages = pagesText(render.renderPacket(facts({ map: null, sample: null, plan: null, line: null, automations: null, reviewLink: null, login: 'not_on_os', appUrl: null }), { compress: false }))
  assert.equal(pages.length, 7)
  assert.match(pages[0], /YOUR SYSTEM/, 'no plan: no price on the cover')
  assert.doesNotMatch(pages.join(' '), /\$297/)
  assert.match(pages[6], /All of this, for one monthly fee\./)
  assert.doesNotMatch(pages[2], /business line|Genisys OS login/i)
  assert.match(pages[3], /HOW IT ADDS UP/, 'no counts it can’t back up')
  assert.doesNotMatch(pages[3], /PAGES IN TOTAL/)
  assert.doesNotMatch(pages[6], /Text DONE/, 'no line: nothing to text DONE to')
  assert.doesNotMatch(pages[6], /GENISYS OS APP/)

  // A very long name: the cover takes it, the page-3 headline says "you".
  const long = pagesText(render.renderPacket(facts({ business: 'Superior Exterior Restoration and Pressure Washing Services of Northern Minnesota LLC' }), { compress: false }))
  assert.match(long[2], /Here's everything we've set up for you so far\./)
  assert.equal(render.shortName('Acme Roofing, LLC'), 'Acme Roofing')
  assert.equal(render.shortName('Acme Co.'), 'Acme')
  assert.equal(render.shortName('LLC'), 'LLC')
})

// ---- the server side, against stand-ins ----

function server(o = {}) {
  const calls = { fetched: [], created: [], deleted: [], found: [] }
  const rows = [...(o.rows ?? [])]
  const client = {
    id: 'cli1',
    name: 'North Country Coating',
    contactName: 'Dana Lee',
    contactPhone: '(218) 555-0142',
    contactEmail: 'dana@example.com',
    siteUrl: 'northcountrycoating.org',
    intakes: [],
    seoSite: { gscProperty: 'sc-domain:northcountrycoating.org' },
    hlAccount: {
      profile: { businessName: 'North Country Coating LLC', ownerFirstName: 'Dana', reviewLink: 'https://g.page/r/example/review' },
      archivedAt: null,
      numbers: [
        { number: '+12185550100', kind: 'local', verificationStatus: 'none', forwardTo: null },
        { number: '+18556090482', kind: 'toll_free', verificationStatus: 'in_review', forwardTo: '+12185550142' },
      ],
      workflows: [
        { template: 'quote_form', status: 'published' },
        { template: 'chat_widget', status: 'published' },
        { template: 'missed_call', status: 'draft' },
        { template: 'review_request', status: 'published' },
      ],
      members: [],
    },
    ...o.client,
  }
  const prisma = {
    client: { findUnique: async ({ where }) => (where.id === 'cli1' ? client : null) },
    deliveryPacket: {
      create: async ({ data }) => (calls.created.push(data), rows.unshift({ id: `p${rows.length + 1}`, ...data }), data),
      findMany: async ({ skip }) => rows.slice(skip).map((r) => ({ id: r.id })),
      deleteMany: async ({ where }) => calls.deleted.push(...where.id.in),
      findUnique: async ({ where }) => (calls.found.push(where.token), rows.find((r) => r.token === where.token) ?? null),
    },
  }
  const site = {
    'https://northcountrycoating.org/llms.txt': LLMS,
    'https://northcountrycoating.org/sitemap.xml': SITEMAP,
    'https://northcountrycoating.org/service-areas/bemidji': '<title>Painting and Staining in Bemidji, MN | North Country Coating</title>',
    ...o.site,
  }
  const fetch = async (url) => {
    calls.fetched.push(url)
    return site[url] != null ? new Response(site[url]) : new Response('Not found', { status: 404 })
  }
  const stubs = {
    '@/lib/prisma': { prisma },
    '@/lib/stripe-billing': {
      clientSubscriptionsView: o.stripe ?? (async () => ({ byClient: { cli1: { subscription: { status: 'trialing', plan: 'Growth', price: '$297/mo' } } } })),
    },
    '@/lib/team-sms': { TEAM_ALERT_PHONES: [{ name: 'Alex', phone: '+16035550199' }] },
    '@/lib/hl/accounts': { readProfile: (v) => v ?? {} },
    '@/lib/hl/twilio': { publicBase: () => 'https://hub.example' },
  }
  const mod = loadTs(join(root, 'src/lib/delivery-packet/packet.ts'), stubs, new Map())
  return { mod, calls, rows, fetch }
}

async function withFetch(fake, fn) {
  const real = globalThis.fetch
  globalThis.fetch = fake
  try {
    return await fn()
  } finally {
    globalThis.fetch = real
  }
}

test('the facts: their own site, their Genisys OS line and automations, their plan', async () => {
  const s = server()
  const f = await withFetch(s.fetch, () => s.mod.packetFacts('cli1', { loginSending: true }, AT))
  assert.equal(f.business, 'North Country Coating LLC')
  assert.equal(f.firstName, 'Dana')
  assert.deepEqual(f.site, { url: 'https://northcountrycoating.org', host: 'northcountrycoating.org' })
  assert.equal(f.map.services.length, 2)
  assert.equal(f.map.pages, 6)
  assert.deepEqual(f.sample, { title: 'Painting and Staining in Bemidji, MN | North Country Coating', url: 'https://northcountrycoating.org/service-areas/bemidji' })
  assert.deepEqual(f.plan, { name: 'Growth', price: '$297/mo' })
  assert.deepEqual(f.line, { number: '+18556090482', texting: 'pending', ringsOwner: true }, 'the toll-free line, in review')
  assert.deepEqual(f.automations, { quoteForm: true, chat: true, missedCall: false, reviews: true })
  assert.equal(f.reviewLink, 'https://g.page/r/example/review')
  assert.equal(f.searchConsole, true)
  assert.equal(f.login, 'sending')
  assert.equal(f.appUrl, 'https://hub.example/login')
  assert.equal((await withFetch(s.fetch, () => s.mod.packetFacts('cli1', { loginSending: false }, AT))).login, 'none', 'no login yet and none in this text')
  assert.equal(await s.mod.packetFacts('gone', { loginSending: false }), null)
})

test('the facts leave out what can’t be read or isn’t running', async () => {
  // A town page on another site isn't fetched; a cancelled plan isn't shown; no sub-account, no Genisys OS.
  const s = server({
    site: { 'https://northcountrycoating.org/llms.txt': null, 'https://northcountrycoating.org/sitemap.xml': SITEMAP.replace('https://northcountrycoating.org/service-areas/bemidji', 'https://elsewhere.example/service-areas/bemidji') },
    stripe: async () => ({ byClient: { cli1: { subscription: { status: 'canceled', plan: 'Growth', price: '$297/mo' } } } }),
    client: { hlAccount: null, seoSite: null },
  })
  const f = await withFetch(s.fetch, () => s.mod.packetFacts('cli1', { loginSending: false }, AT))
  assert.equal(f.sample, null)
  assert.ok(!s.calls.fetched.some((u) => u.includes('elsewhere.example')))
  assert.equal(f.plan, null)
  assert.equal(f.line, null)
  assert.equal(f.automations, null)
  assert.equal(f.login, 'not_on_os')
  assert.equal(f.appUrl, null)
  assert.equal(f.searchConsole, false)
  assert.equal(f.business, 'North Country Coating', 'no profile: the Clients name')

  // Stripe failing doesn't stop the packet.
  const down = server({ stripe: async () => Promise.reject(new Error('Stripe is down')) })
  assert.equal((await withFetch(down.fetch, () => down.mod.packetFacts('cli1', { loginSending: false }, AT))).plan, null)

  // A site still on its Lovable address isn't read.
  const lovable = server({ client: { siteUrl: 'https://ncc.lovable.app' } })
  const lf = await withFetch(lovable.fetch, () => lovable.mod.packetFacts('cli1', { loginSending: false }, AT))
  assert.equal(lf.site, null)
  assert.equal(lovable.calls.fetched.length, 0)
})

test('a packet is kept under a random link, the newest five per client, and served by its token only', async () => {
  const old = Array.from({ length: 5 }, (_, i) => ({ id: `old${i}`, token: `old${i}`.padEnd(22, 'x'), clientId: 'cli1', business: 'X', pdf: new Uint8Array([1]), bytes: 1 }))
  const s = server({ rows: old })
  const made = await withFetch(s.fetch, () => s.mod.makePacket('cli1', { by: 'Alex', loginSending: false }))
  assert.match(made.token, plan.PACKET_TOKEN)
  assert.equal(made.url, `https://hub.example/packet/${made.token}`)
  const kept = s.calls.created[0]
  assert.equal(kept.clientId, 'cli1')
  assert.equal(kept.business, 'North Country Coating LLC')
  assert.equal(kept.createdBy, 'Alex')
  assert.equal(kept.bytes, kept.pdf.byteLength)
  assert.ok(Buffer.from(kept.pdf).toString('latin1').startsWith('%PDF-1.4'))
  assert.deepEqual(s.calls.deleted, ['old4'], 'the sixth newest goes')

  const back = await s.mod.packetByToken(made.token)
  assert.equal(back.business, 'North Country Coating LLC')
  assert.equal(back.pdf.byteLength, kept.bytes)
  assert.equal(await s.mod.packetByToken('../../etc/passwd'), null)
  assert.equal(await s.mod.packetByToken('nope'), null)
  assert.deepEqual(s.calls.found, [made.token], 'a token that isn’t one never reaches the database')
  await assert.rejects(withFetch(s.fetch, () => s.mod.makePacket('gone', { by: 'Alex', loginSending: false })), /gone/)
})
