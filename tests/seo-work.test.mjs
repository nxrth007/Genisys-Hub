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
  // Site down: wait for the next run instead of writing rows that say nothing went live.
  assert.match(src, /if \(!\(await loads\(origin \+ '\/'\)\)\) return 0/)
  // Site down: wait for the next run instead of writing rows that say nothing went live.
  assert.match(src, /if \(!\(await loads\(origin \+ '\/'\)\)\) return 0/)
})
