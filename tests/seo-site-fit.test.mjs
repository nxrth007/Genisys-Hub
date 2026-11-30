import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Foundation marker, template-copy removal, the content-pipeline guard, and
// the audit findings for another contractor's pages. Pure rules in
// src/lib/seo/site-fit.ts — no database.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const cache = new Map()

function loadTs(absPath) {
  if (cache.has(absPath)) return cache.get(absPath)
  const source = readFileSync(absPath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (id.startsWith('.')) return loadTs(join(dirname(absPath), id.endsWith('.ts') ? id : `${id}.ts`))
    if (id.startsWith('@/')) {
      const rel = id.slice(2)
      return loadTs(join(root, 'src', rel.endsWith('.ts') ? rel : `${rel}.ts`))
    }
    return localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  cache.set(absPath, m.exports)
  return m.exports
}

const fit = loadTs(join(root, 'src/lib/seo/site-fit.ts'))

const acme = fit.identityFromSite({
  name: 'Acme Plumbing',
  liveUrl: 'https://www.acmeplumbing.com',
  facts: {
    businessName: 'Acme Plumbing',
    trade: 'Plumbing contractor',
    schemaType: 'Plumber',
    primaryCity: 'Dallas',
    state: 'TX',
    serviceAreas: ['Fort Worth'],
    services: [{ name: 'Drain cleaning', slug: 'drain-cleaning', notes: null }],
    phone: null,
    email: null,
    address: null,
    hiddenAddress: true,
    owner: 'Sam Acme',
    established: null,
    license: null,
    insurance: null,
    warranty: null,
    hours: null,
    pricingNotes: null,
    differentiators: [],
    projects: [],
    profiles: [],
    brandVoice: null,
    avoid: [],
    notes: null,
  },
})

function marker(siteUrl, businessName = null) {
  return JSON.stringify({ owner: 'Genisys SEO engine', siteUrl, businessName, contentDir: 'src/content/blog' })
}

test('a template marker for another domain is not this site’s foundation', () => {
  const parsed = fit.parseFoundationMarker(marker('https://varietypros.com', 'Variety Pros'))
  assert.equal(fit.markerMatchesSite(parsed, acme), false)
  assert.equal(fit.foundationReady({ foundationInstalled: true, foundationMarker: parsed }, acme), false)
})

test('www and a trailing slash still match the client’s domain', () => {
  const parsed = fit.parseFoundationMarker(marker('https://acmeplumbing.com/'))
  assert.equal(fit.markerMatchesSite(parsed, acme), true)
  assert.equal(fit.foundationReady({ foundationInstalled: true, foundationMarker: parsed }, acme), true)
})

test('a matching URL with another business name is not installed', () => {
  const parsed = fit.parseFoundationMarker(marker('https://acmeplumbing.com', 'Variety Pros'))
  assert.equal(fit.markerMatchesSite(parsed, acme), false)
})

test('no live URL means the marker cannot be confirmed', () => {
  const nobody = fit.identityFromSite({ name: 'Acme Plumbing', liveUrl: null, facts: { businessName: 'Acme Plumbing' } })
  const parsed = fit.parseFoundationMarker(marker('https://acmeplumbing.com'))
  assert.equal(fit.markerMatchesSite(parsed, nobody), false)
})

test('an unreadable marker is not a match, and a missing file is not installed', () => {
  assert.equal(fit.markerMatchesSite(fit.parseFoundationMarker('{'), acme), false)
  assert.equal(fit.foundationReady({ foundationInstalled: false, foundationMarker: null }, acme), false)
})

test('snapshots from before marker parsing still treat the file as installed', () => {
  assert.equal(fit.foundationReady({ foundationInstalled: true }, acme), true)
})

const varietyPost = JSON.stringify({
  slug: 'chicago-roof-replacement',
  title: 'Roof Replacement in Chicago',
  author: 'Variety Pros',
  description: 'Variety Pros roofing in Chicago. See varietypros.com.',
  answer: 'Variety Pros has replaced roofs across Chicago for years.',
  sections: [{ heading: 'Shingles', paragraphs: ['Architectural shingles last.'] }],
  faqs: [],
  sources: [],
})

const acmePost = JSON.stringify({
  slug: 'dallas-drain-cleaning',
  title: 'Drain cleaning in Dallas',
  author: 'Acme Plumbing',
  description: 'Acme Plumbing clears drains in Dallas and Fort Worth.',
  answer: 'Acme Plumbing opens slow drains without guessing.',
  sections: [{ heading: 'What we see', paragraphs: ['Kitchen lines in Dallas clog on grease.'] }],
  faqs: [],
  sources: [{ title: 'EPA', url: 'https://www.epa.gov/watersense' }],
})

const genericPost = JSON.stringify({
  slug: 'how-to-spot-a-leak',
  title: 'How to spot a leak',
  author: 'Staff',
  description: 'A short checklist.',
  answer: 'Look under the sink.',
  sections: [],
  faqs: [],
  sources: [],
})

test('foundation install removes template blog posts and keeps this client’s', () => {
  const changes = fit.foreignContentChanges({
    posts: [
      { path: 'src/content/blog/chicago-roof-replacement.json', text: varietyPost },
      { path: 'src/content/blog/dallas-drain-cleaning.json', text: acmePost },
      { path: 'src/content/blog/how-to-spot-a-leak.json', text: genericPost },
      { path: 'src/data/blog.ts', text: varietyPost },
    ],
    pagesOverlay: JSON.stringify({
      '/': { title: 'Variety Pros | Chicago Roofing', description: 'Roofing by Variety Pros.' },
      '/services/drain-cleaning': { title: 'Drain cleaning in Dallas | Acme Plumbing', description: 'Acme Plumbing in Dallas.' },
      '/contact': { title: 'Contact', description: 'Call us.' },
    }),
    identity: acme,
  })
  const deleted = changes.filter((c) => c.content === null).map((c) => c.path)
  assert.deepEqual(deleted, ['src/content/blog/chicago-roof-replacement.json'])
  const overlay = changes.find((c) => c.path === 'src/content/seo/pages.json')
  assert.ok(overlay?.content)
  const parsed = JSON.parse(overlay.content)
  assert.equal(parsed['/'], undefined)
  assert.ok(parsed['/services/drain-cleaning'])
  assert.ok(parsed['/contact'])
})

test('a generated post that names another domain is not written', () => {
  const bad = fit.postBelongsToSite(
    { title: 'Drain tips', author: 'Acme Plumbing', answer: 'More at https://varietypros.com/blog/roofs', sections: [], faqs: [] },
    acme,
  )
  assert.equal(bad.ok, false)
  const cited = fit.postBelongsToSite(
    {
      title: 'Drain cleaning in Dallas',
      author: 'Acme Plumbing',
      answer: 'Acme Plumbing opens slow drains.',
      sources: [{ title: 'This Old House', url: 'https://www.thisoldhouse.com/plumbing' }],
    },
    acme,
  )
  assert.equal(cited.ok, true)
  const good = fit.postBelongsToSite(JSON.parse(acmePost), acme)
  assert.equal(good.ok, true)
})

test('posts are not written into a repo whose marker is another site', () => {
  const repo = { foundationInstalled: true, foundationMarker: fit.parseFoundationMarker(marker('https://varietypros.com', 'Variety Pros')) }
  const guarded = fit.guardOutgoingChanges(
    [{ path: 'src/content/blog/dallas-drain-cleaning.json', content: acmePost, reason: 'New post', existed: false }],
    acme,
    repo,
  )
  assert.equal(guarded.changes.length, 0)
  assert.ok(guarded.notes.some((n) => /marker/i.test(n)))
})

test('a matching site keeps its own post and drops another host from the sitemap', () => {
  const repo = { foundationInstalled: true, foundationMarker: fit.parseFoundationMarker(marker('https://acmeplumbing.com')) }
  const sitemap = `<?xml version="1.0"?><urlset><url><loc>https://acmeplumbing.com/drain</loc></url><url><loc>https://varietypros.com/roof</loc></url></urlset>`
  const guarded = fit.guardOutgoingChanges(
    [
      { path: 'src/content/blog/dallas-drain-cleaning.json', content: acmePost, reason: 'New post', existed: false },
      { path: 'src/content/blog/chicago-roof-replacement.json', content: varietyPost, reason: 'New post', existed: false },
      { path: 'public/sitemap.xml', content: sitemap, reason: 'sitemap', existed: true },
    ],
    acme,
    repo,
  )
  const paths = guarded.changes.map((c) => c.path)
  assert.ok(paths.includes('src/content/blog/dallas-drain-cleaning.json'))
  assert.ok(!paths.includes('src/content/blog/chicago-roof-replacement.json'))
  const xml = guarded.changes.find((c) => c.path === 'public/sitemap.xml').content
  assert.ok(xml.includes('acmeplumbing.com/drain'))
  assert.ok(!xml.includes('varietypros.com'))
})

test('resolveRunRequest maps audit and dryRun to a read-only weekly run', () => {
  assert.deepEqual(fit.resolveRunRequest({ kind: 'audit' }), { kind: 'weekly', readOnly: true })
  assert.deepEqual(fit.resolveRunRequest({ kind: 'content', dryRun: true }), { kind: 'weekly', readOnly: true })
  assert.deepEqual(fit.resolveRunRequest({ kind: 'fix' }), { kind: 'weekly', readOnly: false })
  assert.deepEqual(fit.resolveRunRequest({ kind: 'foundation' }), { kind: 'foundation', readOnly: false })
  assert.equal(typeof fit.resolveRunRequest({ kind: 'foundation', dryRun: true }).error, 'string')
  assert.equal(typeof fit.resolveRunRequest({ kind: 'nope' }).error, 'string')
})

function page(over) {
  const url = over.url
  return {
    requestedUrl: url,
    url,
    status: 200,
    redirects: 0,
    ms: 20,
    bytes: 2000,
    contentType: 'text/html',
    xRobotsTag: null,
    title: over.title ?? 'Title',
    metaDescription: null,
    canonical: over.canonical === undefined ? url : over.canonical,
    metaRobots: null,
    lang: 'en',
    hasViewport: true,
    h1: over.h1 ?? [over.title ?? 'Title'],
    h2: [],
    wordCount: over.wordCount ?? 800,
    mainWordCount: over.wordCount ?? 800,
    social: {},
    jsonLd: { types: [], blocks: [], parseErrors: 0 },
    internalLinks: [],
    externalLinks: [],
    telLinks: [],
    images: [],
    mixedContent: [],
    textSample: over.textSample ?? over.title ?? '',
    clientRenderedShell: false,
    error: null,
    canonicalCount: over.canonical === null ? 0 : 1,
    ...over,
  }
}

const dup = 'Drain cleaning for Dallas homes takes a camera and a snake. '.repeat(8)

test('audit flags foreign copy, legal canonicals, off-topic services, near-duplicates, thin pages in the sitemap', () => {
  const home = page({
    url: 'https://acmeplumbing.com/',
    title: 'Variety Pros | Chicago Roofing',
    h1: ['Variety Pros roofing'],
    textSample: 'Variety Pros replaces roofs across Chicago. Visit varietypros.com.',
    wordCount: 400,
  })
  const privacy = page({
    url: 'https://acmeplumbing.com/privacy',
    title: 'Privacy',
    canonical: null,
    wordCount: 200,
    textSample: 'We respect your privacy and keep form submissions private for Acme Plumbing customers in Dallas.',
  })
  const roof = page({
    url: 'https://acmeplumbing.com/services/roof-replacement',
    title: 'Roof Replacement',
    h1: ['Roof replacement and shingles'],
    wordCount: 80,
    textSample: 'New shingles.',
  })
  const drains = page({
    url: 'https://acmeplumbing.com/services/drain-cleaning',
    title: 'Drain cleaning in Dallas | Acme Plumbing',
    h1: ['Drain cleaning'],
    textSample: dup,
    wordCount: 600,
  })
  const drains2 = page({
    url: 'https://acmeplumbing.com/areas/dallas-drains',
    title: 'Dallas drain cleaning | Acme Plumbing',
    h1: ['Drain cleaning'],
    textSample: dup,
    wordCount: 600,
  })
  const findings = fit.clientFitFindings({
    origin: 'https://acmeplumbing.com',
    pages: [home, privacy, roof, drains, drains2],
    sitemapUrls: [home.url, privacy.url, roof.url, drains.url, drains2.url],
    facts: acme && {
      businessName: 'Acme Plumbing',
      trade: 'Plumbing contractor',
      primaryCity: 'Dallas',
      state: 'TX',
      serviceAreas: ['Fort Worth'],
      services: [{ name: 'Drain cleaning', slug: 'drain-cleaning', notes: null }],
    },
    kindOf: (p) => {
      if (p.url.includes('/privacy')) return 'utility'
      if (p.url.includes('/services/') || p.url.includes('/areas/')) return 'service'
      return 'home'
    },
  })
  const byId = (id) => findings.find((f) => f.id === id)
  assert.equal(byId('T30.foreign-business').status, 'fail')
  assert.ok(byId('T30.foreign-business').urls.includes(home.url))
  assert.equal(byId('T8.legal-canonical').status, 'fail')
  assert.ok(byId('T8.legal-canonical').urls.includes(privacy.url))
  assert.equal(byId('T22.off-topic-service').status, 'fail')
  assert.ok(byId('T22.off-topic-service').urls.includes(roof.url))
  assert.equal(byId('T22.near-duplicate').status, 'warn')
  assert.equal(byId('T6.sitemap-unfit').status, 'fail')
  assert.ok(byId('T6.sitemap-unfit').urls.includes(roof.url))
  assert.ok(byId('T6.sitemap-unfit').urls.includes(home.url))
})
