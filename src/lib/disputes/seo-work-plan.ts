/**
 * The SEO work log: what we did for a client's search visibility, kept as
 * hashed service-ledger rows (kind `seo`) so a Stripe dispute packet can
 * show it. Pure helpers only; the database and GitHub side is seo-work.ts.
 *
 * Two sources:
 *   - `seo_commit`: our own commits on the client's site repo (never Lovable's
 *     bot) whose title says SEO, plus the domain guard's "Point the site at",
 *     plus commits whose message or files are SEO work under another title
 *     (schema, alt text, canonical links, sitemap, meta tags, Search Console,
 *     image size). Commit dates come from GitHub, so we can't back-date them.
 *   - `seo_manual`: work outside the repo (Search Console, Bing, Google
 *     profile links, review links), logged through the Hub API.
 *
 * Rows are hashed and never edited. Where a blog post is today (its address
 * now, or that it's gone) is kept beside the ledger in SeoPostCheck and laid
 * over the row when it's shown or quoted: see seoDetailNow.
 */

export const SEO_KIND = 'seo'
export const SEO_COMMIT_SOURCE = 'seo_commit'
export const SEO_MANUAL_SOURCE = 'seo_manual'

export type RepoCommit = { sha: string; date: string; message: string; byLovable: boolean; isMerge?: boolean }
export type ChangedFile = { path: string; status: string; patch?: string | null }

const firstLine = (s: string) => s.split('\n')[0].trim()

/** Titled as SEO work: our commit rule, the domain guard's merges, and posts written by hand. */
function saysSeo(message: string): boolean {
  const t = firstLine(message)
  return /^SEO\b/i.test(t) || /^[a-z]+\(seo\)\s*:/i.test(t) || /^Point the site at\s/i.test(t) || /\bWritten by hand\b/i.test(message)
}

/**
 * Never SEO work done for a client, whatever words they use: test and note upkeep, empty sync nudges,
 * putting a repo back the way it was, and Churn's redirect (which takes the site away).
 */
const NEVER = /^(tests?|docs?|ci|chore)\b[^:]{0,40}:|^(AGENTS|README|CLAUDE)\.md\b|^Sync to Lovable\b|^(Revert|Restore)\b|^Churn\b|^Un-?churn\b|^Merge (pull request|branch|remote|\S+ into)\b/i

/** What a commit message can say it worked on, in the words the log uses. */
const TOPICS: [string, RegExp][] = [
  ['structured data', /\bschemas?\b|\bstructured data\b|\bjson-?ld\b/i],
  ['image alt text', /\balt[- ](text|tag|attribute)s?\b/i],
  ['canonical links', /\bcanonicals?\b/i],
  ['sitemap', /\bsite ?maps?\b/i],
  ['robots.txt', /\brobots\.txt\b/i],
  // Meta the company (its pixel, ads, lead forms) isn't a meta tag.
  ['search titles and descriptions', /\bmeta\b(?!\s*(pixel|ads?|business|capi|conversions?|leads?|campaigns?|platforms?)\b)|\bsearch (titles?|descriptions?|basics)\b/i],
  ['Search Console', /\bsearch console\b/i],
  ['site speed', /\b(site|page)[- ]speed\b|\bload(s|ing)? faster\b|\bimage sizes?\b|\b(oversized|web-sized) (\w+ ){0,3}(images?|photos?|logos?|copies)\b/i],
]
/** "No schema changes", "the business schema already covers it": named, not worked on. */
const NOT_DONE = /\b(no|not|without|already|unchanged|untouched)\b/i

/** The SEO work a message says it did. The title counts as written; a clause below it only when it says something was done. */
export function seoTopics(message: string): string[] {
  const title = firstLine(message)
  const said = message
    .slice(message.indexOf('\n') < 0 ? message.length : message.indexOf('\n'))
    .replace(/^[A-Z][\w-]+-by:.*$/gim, '')
    // Wrapped lines are one sentence; a blank line or a new bullet ends it.
    .replace(/\n(?!\s*(\n|[-*•]))/g, ' ')
    .split(/(?<=[.!?;])\s+|\n+/)
    .filter((x) => !/^\W*no\b/i.test(x))
    .flatMap((x) => x.split(/,\s+/))
    .filter((x) => !NOT_DONE.test(x))
  return TOPICS.filter(([, re]) => re.test(title) || said.some((x) => re.test(x))).map(([name]) => name)
}

/**
 * Files that exist only for search engines. These names go into row titles, which renewal invoices and win-back
 * messages read for bigger claims ("search titles", "structured data"): a touched file must not trigger those.
 */
const SEO_FILES: [string, RegExp][] = [
  ['sitemap', /(^|\/)sitemap[^/]*$/i],
  ['robots.txt', /(^|\/)robots(\.|\[\.\])txt[^/]*$/i],
  ['Search Console file', /(^|\/)google[0-9a-f]{12,20}\.html$/i],
  ['Bing file', /(^|\/)BingSiteAuth\.xml$/i],
  ['schema markup', /^src\/.*(json-?ld|structured-?data|schema-org)[^/]*\.tsx?$/i],
  ['meta tags', /(^|\/)seo\.config\.json$/i],
]
/** Lines of code that are search markup wherever they sit. */
const SEO_LINES: [string, RegExp][] = [
  ['schema markup', /application\/ld\+json|['"]?@type['"]?\s*:|['"]?@context['"]?\s*:/],
  ['canonical links', /rel\s*[:=]\s*\{?['"]canonical['"]/],
  ['meta tags', /<meta\s|\bname\s*:\s*['"](description|robots|twitter:[a-z:]+)['"]|\bproperty\s*:\s*['"]og:[a-z:]+['"]/],
]

/** The search files and markup a commit changed, read from its paths and changed lines. Tests don't count. */
export function seoTouched(files: ChangedFile[] | null): string[] {
  const out = new Set<string>()
  for (const f of files ?? []) {
    if (/(^|\/)(tests?|__tests__)\/|\.(test|spec)\.[a-z]+$|\.md$/i.test(f.path)) continue
    for (const [name, re] of SEO_FILES) if (re.test(f.path)) out.add(name)
    const changed = (f.patch ?? '').split('\n').filter((l) => /^[+-](?![+-]{2} )/.test(l))
    for (const [name, re] of SEO_LINES) if (changed.some((l) => re.test(l))) out.add(name)
  }
  return [...out]
}

/** Could this commit be SEO work? Lovable's bot (that's the site builder, not us), merges and upkeep never are. */
export function mayBeSeo(c: Pick<RepoCommit, 'message' | 'byLovable' | 'isMerge'>): boolean {
  if (c.byLovable) return false
  return saysSeo(c.message) || (!c.isMerge && !NEVER.test(firstLine(c.message)))
}

/** Is this commit SEO work we did, by its message or by the files it changed (when they're known)? */
export function isSeoCommit(c: Pick<RepoCommit, 'message' | 'byLovable' | 'isMerge'>, files: ChangedFile[] | null = null): boolean {
  if (!mayBeSeo(c)) return false
  if (saysSeo(c.message)) return true
  // An empty commit did nothing, whatever it says.
  if (files && !files.length) return false
  return seoTopics(c.message).length > 0 || seoTouched(files).length > 0
}

/**
 * "fix(seo): x" → "SEO fix: x"; "Point the site at d (#1)" → plain words; "SEO round 3: …" stays.
 * A commit that is SEO work only by the files it changed says so: "SEO: schema markup updated (<its title>)".
 */
export function seoCommitTitle(message: string, files: ChangedFile[] | null = null): string {
  // Template clean-ups name the business the template came from; that's no part of this client's record.
  let t = firstLine(message).replace(/\s*\(#\d+\)\s*$/, '').replace(/\bVariety Pros (template content|posts)\b/i, (_, what: string) => `leftover template ${what.replace(/^template /i, '')}`)
  const point = /^Point the site at\s+(\S+)/i.exec(t)
  if (point) return `SEO: canonical links and sitemap pointed at ${point[1]}`
  const conv = /^([a-z]+)\(seo\)\s*:\s*(.*)$/i.exec(t)
  if (conv) t = `SEO ${conv[1].toLowerCase()}: ${conv[2]}`
  else if (!/^SEO\b/i.test(t)) {
    const touched = saysSeo(message) || seoTopics(message).length ? [] : seoTouched(files)
    t = touched.length ? `SEO: ${touched.join(', ')} updated (${t.replace(/\.$/, '')})` : `SEO: ${t.replace(/^perf(\([^)]*\))?\s*:\s*/i, 'faster pages: ').replace(/^(feat|fix|refactor|style)(\([^)]*\))?\s*:\s*/i, '')}`
  }
  return t.slice(0, 200)
}

const BLOG_POST = /^src\/content\/blog\/[^/]+\.json$/
const isAddedPost = (f: ChangedFile) => f.status === 'added' && BLOG_POST.test(f.path)

/** Blog posts the commit added (src/content/blog/<slug>.json), as URLs on the client's site. */
export function addedPostUrls(files: ChangedFile[], siteOrigin: string | null): string[] {
  const origin = (siteOrigin ?? '').trim().replace(/\/+$/, '')
  return files
    .filter(isAddedPost)
    .map((f) => f.path.replace(/^src\/content\/blog\//, '').replace(/\.json$/, ''))
    .map((slug) => (origin ? `${origin}/blog/${slug}` : `/blog/${slug}`))
}

/** The blog post files a commit added. */
export function addedPostPaths(files: ChangedFile[]): string[] {
  return files.filter(isAddedPost).map((f) => f.path)
}

/** A post file's slug. */
export const postSlug = (path: string) => path.replace(/^src\/content\/blog\//, '').replace(/\.json$/, '')

/** A post file's URL on the client's site. */
export function postUrl(path: string, siteOrigin: string): string {
  return `${siteOrigin.replace(/\/+$/, '')}/blog/${postSlug(path)}`
}

/**
 * Should this commit be logged? Not when all it did was add posts that aren't on the live site (an October
 * engine run whose posts were taken down or are hidden by the site): nothing of it reached the client.
 * `live` = post files whose page answered 200 when checked (null when unknown: then log it).
 */
export function deliveredSomething(files: ChangedFile[] | null, live: Set<string> | null): boolean {
  if (!files || !live) return true
  return files.some((f) => !isAddedPost(f) || live.has(f.path))
}

/**
 * The ledger detail for a commit: posts it published that are still on the site, how much it touched, and
 * where to see it on GitHub. Posts it added that were later removed are counted, never listed as published.
 * `urls` = the address each post was found at, when that isn't simply the site's own domain.
 */
export function seoCommitDetail(o: { repo: string; sha: string; files: ChangedFile[] | null; siteOrigin: string | null; live?: Set<string> | null; urls?: Map<string, string> }): string {
  const parts: string[] = []
  if (o.files) {
    const added = o.files.filter(isAddedPost)
    const kept = o.live ? added.filter((f) => o.live!.has(f.path)) : added
    const posts = kept.map((f) => o.urls?.get(f.path) ?? addedPostUrls([f], o.siteOrigin)[0])
    if (posts.length) parts.push(`${posts.length} blog post${posts.length === 1 ? '' : 's'} ${o.live ? 'published' : 'added'}: ${posts.join(', ')}`)
    const gone = added.length - kept.length
    if (gone > 0) parts.push(`${gone} other post${gone === 1 ? '' : 's'} added but not on the live site when logged`)
    const other = o.files.length - added.length
    if (other > 0) parts.push(`${other} other site file${other === 1 ? '' : 's'} changed`)
  }
  parts.push(`commit ${o.sha.slice(0, 7)} https://github.com/${o.repo}/commit/${o.sha}`)
  return parts.join(' · ').slice(0, 4000)
}

export const seoCommitSourceId = (repo: string, sha: string) => `${repo}@${sha}`

export type ManualSeoInput = { title?: unknown; detail?: unknown; occurredAt?: unknown; key?: unknown }

/** Check one hand-logged entry. Dates may be in the past (work done before the log existed), never in the future. */
export function readManualSeo(x: ManualSeoInput, now = new Date()): { ok: true; title: string; detail: string | null; occurredAt: Date; key: string | null } | { ok: false; error: string } {
  const title = typeof x.title === 'string' ? x.title.replace(/\s+/g, ' ').trim() : ''
  if (!title) return { ok: false, error: 'Each entry needs a title saying what was done.' }
  if (title.length > 200) return { ok: false, error: 'Keep the title under 200 characters; put the rest in detail.' }
  const detail = typeof x.detail === 'string' && x.detail.trim() ? x.detail.trim().slice(0, 4000) : null
  let occurredAt = now
  if (x.occurredAt !== undefined && x.occurredAt !== null && x.occurredAt !== '') {
    const d = new Date(String(x.occurredAt))
    if (Number.isNaN(d.getTime())) return { ok: false, error: `"${String(x.occurredAt)}" is not a date.` }
    if (d.getTime() > now.getTime() + 5 * 60_000) return { ok: false, error: 'The date is in the future.' }
    if (d.getUTCFullYear() < 2025) return { ok: false, error: 'The date is before Genisys did any SEO.' }
    occurredAt = d
  }
  const key = typeof x.key === 'string' && x.key.trim() ? x.key.trim().slice(0, 160) : null
  return { ok: true, title: /^SEO\b/i.test(title) ? title : `SEO: ${title}`, detail, occurredAt, key }
}

/** What a page answered, following redirects by hand: the page itself, an error, or a redirect off the client's domain. */
export type PageAnswer = { kind: 'page'; url: string; status: number } | { kind: 'left'; host: string } | { kind: 'error'; why: string }
/** Is the post on the client's site? `unknown` = the check itself failed (site down, timed out), which proves nothing. */
export type PostVerdict = { state: 'live' | 'gone' | 'unknown'; reason: string | null; url: string | null }

export const bareHost = (host: string) => host.toLowerCase().replace(/\.$/, '').replace(/^www\./, '')

/** The hosts that count as the client's own site: every address we have for it, never one of ours. */
export function clientHosts(urls: (string | null | undefined)[]): Set<string> {
  const out = new Set<string>()
  for (const u of urls) {
    if (!u) continue
    try {
      const host = bareHost(new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname)
      if (host !== 'leadgenisys.com' && !host.endsWith('.leadgenisys.com')) out.add(host)
    } catch {
      // Not an address.
    }
  }
  return out
}

/** Read one answer for a post's address. A redirect to another post counts (it was renamed); one to the home page or the blog list doesn't. */
export function postVerdict(a: PageAnswer): PostVerdict {
  if (a.kind === 'left') return { state: 'gone', reason: `the domain now redirects to ${a.host}`, url: null }
  if (a.kind === 'error') return { state: 'unknown', reason: a.why, url: null }
  if (a.status === 404 || a.status === 410) return { state: 'gone', reason: 'page not found', url: null }
  if (a.status !== 200) return { state: 'unknown', reason: `the site answered ${a.status}`, url: null }
  const path = new URL(a.url).pathname
  if (!/^\/blog\/[^/]+\/?$/.test(path)) return { state: 'gone', reason: `its address now opens ${path === '/' ? 'the home page' : path}`, url: null }
  return { state: 'live', reason: null, url: a.url.replace(/[?#].*$/, '').replace(/\/$/, '') }
}

/** The last check of one post. */
export type PostCheck = { slug: string; url: string; state: string; reason: string | null; lastLiveAt: Date | null; goneSince: Date | null; failingSince: Date | null; checkedAt: Date }

/** A site that hasn't answered for this long is down, not having a bad minute. */
export const DOWN_AFTER_MS = 3 * 24 * 60 * 60 * 1000

/** What to store after a check. A failed check keeps the last answer, until the site has been unreachable for three days. */
export function nextPostCheck(prev: PostCheck | null, slug: string, loggedUrl: string, v: PostVerdict, now: Date): PostCheck {
  const kept = { slug, url: prev?.url ?? loggedUrl, lastLiveAt: prev?.lastLiveAt ?? null, checkedAt: now }
  if (v.state === 'live') return { ...kept, url: v.url ?? kept.url, state: 'live', reason: null, lastLiveAt: now, goneSince: null, failingSince: null }
  if (v.state === 'gone') return { ...kept, state: 'gone', reason: v.reason, goneSince: prev?.state === 'gone' && prev.goneSince ? prev.goneSince : now, failingSince: null }
  const failingSince = prev?.failingSince ?? now
  if (prev?.state === 'gone') return { ...kept, state: 'gone', reason: prev.reason, goneSince: prev.goneSince, failingSince }
  if (now.getTime() - failingSince.getTime() >= DOWN_AFTER_MS) return { ...kept, state: 'gone', reason: 'the site has stopped loading', goneSince: failingSince, failingSince }
  return { ...kept, state: prev?.state ?? 'unknown', reason: prev ? prev.reason : v.reason, goneSince: null, failingSince }
}

const POSTS_PART = /^(\d+) blog posts? (published|added): (.+)$/

/** The posts a row's detail lists, with the address it gave. A detail cut at its length limit loses its last, partial one. */
export function loggedPosts(detail: string | null): { slug: string; url: string; checked: boolean }[] {
  const out: { slug: string; url: string; checked: boolean }[] = []
  for (const part of (detail ?? '').split(' · ')) {
    const m = POSTS_PART.exec(part)
    if (!m) continue
    const urls = m[3].split(', ')
    if (urls.length < Number(m[1])) urls.pop()
    for (const url of urls) {
      const slug = /\/blog\/([^/\s]+)$/.exec(url)?.[1]
      if (slug) out.push({ slug, url, checked: m[2] === 'published' })
    }
  }
  return out
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`
const onDay = (d: Date) => d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })

/**
 * A row's detail as it stands today: each post at its address now, and the ones no longer on the client's
 * site set apart, never among the published. The stored row, and its hash, stay as first written.
 */
export function seoDetailNow(detail: string | null, checks: Map<string, PostCheck>): string | null {
  const posts = loggedPosts(detail)
  if (!detail || !posts.some((p) => checks.has(p.slug))) return detail
  const live = posts.filter((p) => checks.get(p.slug)?.state !== 'gone')
  const gone = posts.filter((p) => checks.get(p.slug)?.state === 'gone')
  const parts = detail.split(' · ').flatMap((part) => {
    if (!POSTS_PART.test(part)) return [part]
    const seen = live.every((p) => p.checked || checks.get(p.slug)?.state === 'live')
    const now = live.length ? [`${plural(live.length, 'blog post')} ${seen ? 'published' : 'added'}: ${live.map((p) => checks.get(p.slug)?.url ?? p.url).join(', ')}`] : []
    if (!gone.length) return now
    const checked = gone.map((p) => checks.get(p.slug)!.checkedAt).reduce((a, b) => (a < b ? a : b))
    return [...now, `${plural(gone.length, 'earlier blog post')} no longer live when checked ${onDay(checked)}: ${gone.map((p) => p.url).join(', ')}`]
  })
  return parts.join(' · ')
}

/** Every blog post the rows list, once each: how many are published, and how many are no longer live. */
export function countPosts(details: (string | null)[]): { published: number; gone: number } {
  const slugs = (re: RegExp) =>
    new Set(details.flatMap((d) => (d ?? '').split(' · ').flatMap((part) => (re.exec(part)?.[1] ?? '').split(', ').filter(Boolean).map((u) => u.replace(/^.*\/blog\//, '')))))
  const published = slugs(/^\d+ blog posts? published: (.+)$/)
  const gone = slugs(/^\d+ earlier blog posts? no longer live when checked [^:]+: (.+)$/)
  return { published: published.size, gone: [...gone].filter((x) => !published.has(x)).length }
}

/** One line for the dispute timeline: how much SEO work, over what dates. The full list is its own packet section. */
export function seoTimelineLine(rows: { kind: string; detail: string | null; occurredAt: string }[], when: (iso: string) => string): string {
  const seo = rows.filter((r) => r.kind === SEO_KIND)
  if (!seo.length) return 'SEO work: none recorded'
  const posts = countPosts(seo.map((r) => r.detail))
  const first = seo[0].occurredAt
  const last = seo[seo.length - 1].occurredAt
  return `SEO work: ${seo.length} logged item${seo.length === 1 ? '' : 's'} from ${when(first)} to ${when(last)}${posts.published ? `, including ${plural(posts.published, 'blog post')} published on their website` : ''}${posts.gone ? `${posts.published ? ' and' : ', including'} ${plural(posts.gone, 'earlier post')} no longer live` : ''} (itemized under "SEO work delivered")`
}
