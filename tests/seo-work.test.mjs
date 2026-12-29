import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'


const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const cache = new Map()

function loadTs(absPath) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), id.endsWith('.ts') ? id : `${id}.ts`) : null
    return path && existsSync(path) ? loadTs(path) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}


// The SEO work log (src/lib/disputes/seo-work-plan.ts): which site-repo commits count as our SEO work,
// what the ledger row says, hand-logged entries, and the line the dispute timeline gets.
const p = loadTs(join(root, 'src/lib/disputes/seo-work-plan.ts'))
const plan = loadTs(join(root, 'src/lib/disputes/plan.ts'))

test('our SEO commits count; Lovable builds and unrelated commits do not', () => {
  const yes = [
    'SEO round 3: College Station remodel permits, Beaumont windstorm inspections',
    'SEO: first blog posts - Kitsap roof permits, asbestos checks',
    'SEO setup: service page content, search titles, schema and cleanup',
    'fix(seo): FAQ structured data carries a link\'s words, not its markdown',
    'Point the site at calvinsconstruction.org (#2)',
    'SEO 2026-W43 (#3)',
    'Add posts\n\nWritten by hand from the brief.',
  ]
  for (const m of yes) assert.equal(p.isSeoCommit({ message: m, byLovable: false }), true, m)
  assert.equal(p.isSeoCommit({ message: 'Rebrand site to Steadfast Builders: blog, SEO and legal pages', byLovable: true }), false)
  assert.equal(p.isSeoCommit({ message: 'Update photos on the gallery', byLovable: false }), false)
  assert.equal(p.isSeoCommit({ message: 'feat(booking): calendar embed', byLovable: false }), false)
})

test('titles read plainly for a dispute reviewer', () => {
  assert.equal(p.seoCommitTitle('Point the site at trytitanelectric.org (#1)'), 'SEO: canonical links and sitemap pointed at trytitanelectric.org')
  assert.equal(p.seoCommitTitle("fix(seo): FAQ structured data carries a link's words"), "SEO fix: FAQ structured data carries a link's words")
  assert.equal(p.seoCommitTitle('SEO round 2: shed permits\n\nWritten by hand'), 'SEO round 2: shed permits')
  assert.equal(p.seoCommitTitle('Add posts\n\nWritten by hand'), 'SEO: Add posts')
})

test('the detail lists the blog posts a commit published, as live URLs, and the GitHub link', () => {
  const files = [
    { path: 'src/content/blog/houston-fence-permits.json', status: 'added' },
    { path: 'src/content/blog/kitchen-permits.json', status: 'added' },
    { path: 'src/content/blog/old-post.json', status: 'modified' },
    { path: 'src/lib/seo.ts', status: 'modified' },
  ]
  const d = p.seoCommitDetail({ repo: 'nxrth007/calvinsconstruction', sha: 'abcdef1234567890abcdef1234567890abcdef12', files, siteOrigin: 'https://calvinsconstruction.org', live: new Set(['src/content/blog/houston-fence-permits.json', 'src/content/blog/kitchen-permits.json']) })
  assert.match(d, /^2 blog posts published: https:\/\/calvinsconstruction\.org\/blog\/houston-fence-permits, https:\/\/calvinsconstruction\.org\/blog\/kitchen-permits/)
  assert.match(d, /2 other site files changed/)
  assert.match(d, /commit abcdef1 https:\/\/github\.com\/nxrth007\/calvinsconstruction\/commit\/abcdef1234567890abcdef1234567890abcdef12$/)
  // Files unreadable: still the commit link.
  assert.match(p.seoCommitDetail({ repo: 'nxrth007/x', sha: 'abcdef1', files: null, siteOrigin: null }), /^commit abcdef1 /)
})

test('hand-logged entries: a title, a real past date, nothing in the future', () => {
  const now = new Date('2026-12-13T15:00:00Z')
  const ok = p.readManualSeo({ title: 'Added to Bing Webmaster Tools (imported from Search Console, sitemap submitted)', occurredAt: '2026-12-10T18:00:00Z' }, now)
  assert.equal(ok.ok, true)
  assert.equal(ok.title, 'SEO: Added to Bing Webmaster Tools (imported from Search Console, sitemap submitted)')
  assert.equal(ok.occurredAt.toISOString(), '2026-12-10T18:00:00.000Z')
  assert.equal(p.readManualSeo({ title: '' }, now).ok, false)
  assert.equal(p.readManualSeo({ title: 'x', occurredAt: '2027-01-01' }, now).ok, false)
  assert.equal(p.readManualSeo({ title: 'x', occurredAt: 'yesterday-ish' }, now).ok, false)
  assert.equal(p.readManualSeo({ title: 'x', occurredAt: '2019-05-01' }, now).ok, false)
  assert.equal(p.readManualSeo({ title: 'x' }, now).occurredAt.toISOString(), now.toISOString())
})

test('the dispute timeline gets one SEO line; the packet itemizes it in its own section', () => {
  const rows = [
    { kind: 'onboarding', title: 'Onboarding submitted', detail: null, occurredAt: '2026-11-20T10:00:00Z' },
    { kind: 'seo', title: 'SEO setup', detail: 'commit abc', occurredAt: '2026-12-05T10:00:00Z' },
    { kind: 'seo', title: 'SEO round 1', detail: '3 blog posts published: a, b, c · commit d', occurredAt: '2026-12-09T10:00:00Z' },
    { kind: 'seo', title: 'SEO round 2', detail: '3 blog posts published: e, f, g · commit h', occurredAt: '2026-12-10T10:00:00Z' },
  ]
  const t = plan.serviceTimeline(rows)
  assert.match(t, /SEO work: 3 logged items from .* to .*, including 6 blog posts published on their website/)
  assert.match(plan.serviceTimeline(rows.slice(0, 1)), /SEO work: none recorded/)
  const src = readFileSync(join(root, 'src/lib/disputes/plan.ts'), 'utf8')
  assert.match(src, /heading: 'SEO work delivered'/)
  // SEO rows are read apart from the rest, so a client with 200+ leads still shows its SEO work.
  assert.match(readFileSync(join(root, 'src/lib/disputes/gather.ts'), 'utf8'), /kind: SEO_KIND \}, orderBy: \{ occurredAt: 'asc' \}, take: 200/)
})

test('a post that isn\'t live is never called published; a commit that only added such posts is not logged', () => {
  const files = [
    { path: 'src/content/blog/breaker-keeps-tripping-chicago-home.json', status: 'added' },
    { path: 'src/content/blog/composite-pool-deck-houston.json', status: 'added' },
  ]
  const present = new Set(['src/content/blog/composite-pool-deck-houston.json'])
  const d = p.seoCommitDetail({ repo: 'nxrth007/calvinsconstruction', sha: 'abcdef1', files, siteOrigin: 'https://calvinsconstruction.org', live: present })
  assert.match(d, /^1 blog post published: https:\/\/calvinsconstruction\.org\/blog\/composite-pool-deck-houston · 1 other post added but not on the live site when logged/)
  // Not checked (no site URL): "added", never "published".
  assert.match(p.seoCommitDetail({ repo: 'nxrth007/x', sha: 'abcdef1', files: files.slice(1), siteOrigin: null, live: null }), /^1 blog post added: \/blog\/composite-pool-deck-houston/)
  assert.equal(p.postUrl('src/content/blog/a-b.json', 'https://x.org/'), 'https://x.org/blog/a-b')
  assert.doesNotMatch(d, /chicago/)
  assert.equal(p.deliveredSomething(files, present), true)
  assert.equal(p.deliveredSomething(files.slice(0, 1), present), false)
  assert.equal(p.deliveredSomething([...files.slice(0, 1), { path: 'src/lib/seo.ts', status: 'modified' }], present), true)
  assert.equal(p.deliveredSomething(files.slice(0, 1), null), true)
  // The rebuild is one-time: refused after its window.
  const src = readFileSync(join(root, 'src/lib/disputes/seo-work.ts'), 'utf8')
  assert.match(src, /REBUILD_UNTIL = new Date\('2026-12-14T12:00:00Z'\)/)
  assert.match(src, /source: SEO_COMMIT_SOURCE, createdAt: \{ lt: now \}/)
  // Site down, or its domain sent elsewhere: commits that added posts wait instead of being written as if nothing went live.
  assert.match(src, /if \(!siteUp && files && addedPostPaths\(files\)\.length\) continue/)
  // An archived site isn't synced, on its own or in the daily run.
  assert.match(src, /\|\| site\.archivedAt\) return 0/)
  assert.match(src, /where: \{ archivedAt: null, clientId: \{ not: null \}/)
  // The site's own address wins over the one on the client.
  assert.match(src, /originOf\(client\.seoSite\?\.liveUrl\), originOf\(client\.siteUrl\)/)
})

test('SEO work under another title counts: by what the message says it did, or by the search files it changed', () => {
  const says = (message, files = null) => p.isSeoCommit({ message, byLovable: false }, files)
  for (const m of [
    'Search Console verification file\n\nLets Google confirm this site belongs to the Genisys account.',
    'perf: shrink oversized images, same files and on-screen sizes',
    'Site speed: web-sized copies of 14 large photos',
    'Describe the real job photos in alt text.',
    'Remove Variety Pros template content and add legal canonicals. (#4)',
    'Schema: guides signed with the business name are by the company',
    'Fill out every service and town page, fix search basics\n\n- a canonical address on every page, fuller business schema',
    'Replace the generated photos (#2)\n\nRe-encoded with no upscaling, and wired through the hero, gallery, and alt text.',
  ]) assert.equal(says(m), true, m)
  for (const m of [
    'Site phone: the business\'s Genisys OS number',
    'Install the Meta Pixel',
    'Meta ads landing page',
    'test: blog posts may live in src/content/blog\n\nSEO posts now live there; the sitemap lists them.',
    'AGENTS.md: engine posts stay listed\n\nThey are in the sitemap.',
    'Sync to Lovable',
    'Churn: send x.org to free.leadgenisys.com (302)\n\nThe sitemap goes with it.',
    'Restore the site (Oct 7 state)\n\nBrings back the Search Console file.',
    'Hide the review strip\n\nIt only shows when there is one (the business schema already did).',
    'New hero photo\n\nNo schema or sitemap changes.',
  ]) assert.equal(says(m), false, m)
  assert.equal(p.isSeoCommit({ message: 'Merge pull request #2 from x/schema', byLovable: false, isMerge: true }), false)
  assert.equal(p.isSeoCommit({ message: 'Add schema', byLovable: true }), false)

  const file = (path, patch = null) => [{ path, status: 'modified', patch }]
  assert.deepEqual(p.seoTouched(file('src/routes/sitemap[.]xml.ts')), ['sitemap'])
  assert.deepEqual(p.seoTouched(file('public/robots.txt')), ['robots.txt'])
  assert.deepEqual(p.seoTouched(file('src/routes/about.tsx', '@@\n-  { name: "description", content: "a" },\n+  { name: "description", content: "b" },')), ['meta tags'])
  assert.deepEqual(p.seoTouched(file('src/lib/seo.ts', '@@\n+  "@type": "LocalBusiness",')), ['schema markup'])
  // Markup that is only nearby, not changed, and tests about markup, don't count.
  assert.deepEqual(p.seoTouched(file('src/routes/about.tsx', '@@\n   { name: "description", content: "a" },\n+  <p>New</p>')), [])
  assert.deepEqual(p.seoTouched(file('tests/seo.test.ts', '@@\n+  "@type": "LocalBusiness"')), [])
  assert.equal(says('Show the whole Bay Area', file('src/routes/sitemap[.]xml.ts')), true)
  assert.equal(says('Show the whole Bay Area', file('src/routes/about.tsx')), false)
  // An empty commit did nothing, whatever it says.
  assert.equal(says('Refresh the sitemap', []), false)
})

test('those rows read plainly, name no other client, and make no bigger claim than the change', () => {
  assert.equal(p.seoCommitTitle('Remove Variety Pros template content and add legal canonicals. (#4)'), 'SEO: Remove leftover template content and add legal canonicals.')
  assert.equal(p.seoCommitTitle('perf: shrink oversized images'), 'SEO: faster pages: shrink oversized images')
  assert.equal(p.seoCommitTitle('fix(a11y): describe the photos\n\nReal alt text.'), 'SEO: describe the photos')
  const t = p.seoCommitTitle('Drop the trailing period from the name.', [{ path: 'src/content/seo.config.json', status: 'modified' }, { path: 'src/lib/seo.ts', status: 'modified', patch: '+ "@type": "Organization"' }])
  assert.equal(t, 'SEO: meta tags, schema markup updated (Drop the trailing period from the name)')
  // Renewal invoices read titles: a touched meta tag must not become "Rewrote the titles and descriptions people see on Google".
  const renewals = loadTs(join(root, 'src/lib/renewals/plan.ts'))
  assert.deepEqual(renewals.workLines([{ title: t, detail: null, occurredAt: '2026-12-03T10:00:00Z' }]), [])
})

test('a post is gone when its page is missing or the domain goes elsewhere; a site that is only down proves nothing', () => {
  const hosts = p.clientHosts(['https://www.botnariconstruction.com', 'botnariconstruction.org', null, 'https://free.leadgenisys.com'])
  assert.deepEqual([...hosts], ['botnariconstruction.com', 'botnariconstruction.org'])
  const live = p.postVerdict({ kind: 'page', url: 'https://botnariconstruction.com/blog/a?x=1', status: 200 })
  assert.deepEqual(live, { state: 'live', reason: null, url: 'https://botnariconstruction.com/blog/a' })
  assert.equal(p.postVerdict({ kind: 'page', url: 'https://x.org/blog/a', status: 404 }).state, 'gone')
  assert.deepEqual(p.postVerdict({ kind: 'left', host: 'free.leadgenisys.com' }), { state: 'gone', reason: 'the domain now redirects to free.leadgenisys.com', url: null })
  assert.equal(p.postVerdict({ kind: 'page', url: 'https://x.org/', status: 200 }).state, 'gone')
  assert.equal(p.postVerdict({ kind: 'page', url: 'https://x.org/blog', status: 200 }).state, 'gone')
  assert.equal(p.postVerdict({ kind: 'page', url: 'https://x.org/blog/a', status: 503 }).state, 'unknown')
  assert.equal(p.postVerdict({ kind: 'error', why: 'the site did not answer' }).state, 'unknown')

  const at = (d) => new Date(`2026-12-${d}T12:00:00Z`)
  const down = { state: 'unknown', reason: 'the site did not answer', url: null }
  const a = p.nextPostCheck(null, 'a', 'https://x.org/blog/a', live, at('20'))
  assert.equal(a.state, 'live')
  assert.equal(a.url, 'https://botnariconstruction.com/blog/a')
  const b = p.nextPostCheck(a, 'a', 'https://x.org/blog/a', down, at('21'))
  assert.equal(b.state, 'live')
  assert.equal(b.lastLiveAt.toISOString(), at('20').toISOString())
  const c = p.nextPostCheck(b, 'a', 'https://x.org/blog/a', down, at('24'))
  assert.equal(c.state, 'gone')
  assert.equal(c.reason, 'the site has stopped loading')
  // Found gone: the first day stays, however often it's checked. Back again: live, and the marks are cleared.
  const g1 = p.nextPostCheck(a, 'a', 'u', { state: 'gone', reason: 'page not found', url: null }, at('21'))
  const g2 = p.nextPostCheck(g1, 'a', 'u', { state: 'gone', reason: 'page not found', url: null }, at('25'))
  assert.equal(g2.goneSince.toISOString(), at('21').toISOString())
  const back = p.nextPostCheck(g2, 'a', 'u', live, at('26'))
  assert.deepEqual([back.state, back.goneSince, back.reason], ['live', null, null])
  // Never answered: not live, not gone.
  assert.equal(p.nextPostCheck(null, 'a', 'u', down, at('20')).state, 'unknown')
})

test('what the card, the packet and the invoices quote: today\'s address, and gone posts never among the published', () => {
  const detail = '3 blog posts published: https://old.org/blog/a, https://old.org/blog/b, https://old.org/blog/c · 2 other site files changed · commit abcdef1 https://github.com/nxrth007/x/commit/abcdef1'
  assert.deepEqual(p.loggedPosts(detail).map((x) => x.slug), ['a', 'b', 'c'])
  const check = (slug, state, extra = {}) => [slug, { slug, url: `https://new.com/blog/${slug}`, state, reason: null, lastLiveAt: null, goneSince: null, failingSince: null, checkedAt: new Date('2026-12-29T15:00:00Z'), ...extra }]
  assert.equal(p.seoDetailNow(detail, new Map()), detail)
  const allLive = p.seoDetailNow(detail, new Map([check('a', 'live'), check('b', 'live'), check('c', 'live')]))
  assert.equal(allLive, detail.replaceAll('old.org', 'new.com'))
  const some = p.seoDetailNow(detail, new Map([check('a', 'live'), check('b', 'gone'), check('c', 'live')]))
  assert.match(some, /^2 blog posts published: https:\/\/new\.com\/blog\/a, https:\/\/new\.com\/blog\/c · 1 earlier blog post no longer live when checked Dec 29, 2026: https:\/\/old\.org\/blog\/b · 2 other site files changed · commit abcdef1/)
  const none = p.seoDetailNow(detail, new Map([check('a', 'gone'), check('b', 'gone'), check('c', 'gone')]))
  assert.doesNotMatch(none, /published/)
  assert.match(none, /^3 earlier blog posts no longer live/)

  assert.deepEqual(p.countPosts([some, allLive]), { published: 3, gone: 0 })
  assert.deepEqual(p.countPosts([some]), { published: 2, gone: 1 })
  const row = (d) => ({ kind: 'seo', title: 'SEO', detail: d, occurredAt: '2026-12-05T10:00:00Z' })
  assert.match(plan.serviceTimeline([row(some)]), /including 2 blog posts published on their website and 1 earlier post no longer live \(itemized/)
  assert.match(plan.serviceTimeline([row(none)]), /, including 3 earlier posts no longer live \(itemized/)
  const renewals = loadTs(join(root, 'src/lib/renewals/plan.ts'))
  assert.deepEqual(renewals.articleLinks([row(some)]).map((x) => x.url), ['https://new.com/blog/a', 'https://new.com/blog/c'])
  // The packet asks the site again before quoting the log.
  const gather = readFileSync(join(root, 'src/lib/disputes/gather.ts'), 'utf8')
  assert.ok(gather.indexOf('await recheckPosts(o.clientId)') > gather.indexOf('await syncSeoWork(o.clientId)'))
  assert.match(gather, /seoRowsNow\(o\.clientId!, seo\)/)
})
