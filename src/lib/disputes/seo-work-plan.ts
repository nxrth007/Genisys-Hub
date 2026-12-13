/**
 * The SEO work log: what we did for a client's search visibility, kept as
 * hashed service-ledger rows (kind `seo`) so a Stripe dispute packet can
 * show it. Pure helpers only; the database and GitHub side is seo-work.ts.
 *
 * Two sources:
 *   - `seo_commit`: our own commits on the client's site repo (never Lovable's
 *     bot) whose title says SEO, plus the domain guard's "Point the site at".
 *     Commit dates come from GitHub, so they can't be back-dated by us.
 *   - `seo_manual`: work outside the repo (Search Console, Bing, Google
 *     profile links, review links), logged through the Hub API.
 */

export const SEO_KIND = 'seo'
export const SEO_COMMIT_SOURCE = 'seo_commit'
export const SEO_MANUAL_SOURCE = 'seo_manual'

export type RepoCommit = { sha: string; date: string; message: string; byLovable: boolean }
export type ChangedFile = { path: string; status: string }

const firstLine = (s: string) => s.split('\n')[0].trim()

/** Is this commit SEO work we did? Lovable's bot commits never count (that's the site builder, not us). */
export function isSeoCommit(c: Pick<RepoCommit, 'message' | 'byLovable'>): boolean {
  if (c.byLovable) return false
  const t = firstLine(c.message)
  return /^SEO\b/i.test(t) || /^[a-z]+\(seo\)\s*:/i.test(t) || /^Point the site at\s/i.test(t) || /\bWritten by hand\b/i.test(c.message)
}

/** "fix(seo): x" → "SEO fix: x"; "Point the site at d (#1)" → plain words; "SEO round 3: …" stays. */
export function seoCommitTitle(message: string): string {
  let t = firstLine(message).replace(/\s*\(#\d+\)\s*$/, '')
  const point = /^Point the site at\s+(\S+)/i.exec(t)
  if (point) return `SEO: canonical links and sitemap pointed at ${point[1]}`
  const conv = /^([a-z]+)\(seo\)\s*:\s*(.*)$/i.exec(t)
  if (conv) t = `SEO ${conv[1].toLowerCase()}: ${conv[2]}`
  else if (!/^SEO\b/i.test(t)) t = `SEO: ${t}`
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

/** A post file's URL on the client's site. */
export function postUrl(path: string, siteOrigin: string): string {
  return `${siteOrigin.replace(/\/+$/, '')}/blog/${path.replace(/^src\/content\/blog\//, '').replace(/\.json$/, '')}`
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
 */
export function seoCommitDetail(o: { repo: string; sha: string; files: ChangedFile[] | null; siteOrigin: string | null; live?: Set<string> | null }): string {
  const parts: string[] = []
  if (o.files) {
    const added = o.files.filter(isAddedPost)
    const kept = o.live ? added.filter((f) => o.live!.has(f.path)) : added
    const posts = addedPostUrls(kept, o.siteOrigin)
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

const postsIn = (detail: string | null) => Number(/(\d+) blog posts? published/.exec(detail ?? '')?.[1] ?? 0)

/** One line for the dispute timeline: how much SEO work, over what dates. The full list is its own packet section. */
export function seoTimelineLine(rows: { kind: string; detail: string | null; occurredAt: string }[], when: (iso: string) => string): string {
  const seo = rows.filter((r) => r.kind === SEO_KIND)
  if (!seo.length) return 'SEO work: none recorded'
  const posts = seo.reduce((n, r) => n + postsIn(r.detail), 0)
  const first = seo[0].occurredAt
  const last = seo[seo.length - 1].occurredAt
  return `SEO work: ${seo.length} logged item${seo.length === 1 ? '' : 's'} from ${when(first)} to ${when(last)}${posts ? `, including ${posts} blog post${posts === 1 ? '' : 's'} published on their website` : ''} (itemized under "SEO work delivered")`
}
