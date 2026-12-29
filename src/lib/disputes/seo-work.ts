/**
 * The SEO work log (see seo-work-plan.ts): copies our SEO commits on each
 * client's site repo into the hashed service ledger, daily and before a
 * dispute packet is built, and takes hand-logged entries for work done
 * outside the repo. Read-only on GitHub; append-only in the ledger.
 *
 * Every logged blog post is also looked up on the client's site, daily and
 * before a packet, and the answer kept in SeoPostCheck: a post that is gone
 * (404, or the domain now goes elsewhere) is never quoted as published.
 */
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { commitFiles, commitsSince } from '@/lib/seo/github'
import { isPublicEvidenceUrl } from './plan'
import { writeLedger, type NewRow } from './ledger'
import {
  SEO_COMMIT_SOURCE,
  SEO_KIND,
  SEO_MANUAL_SOURCE,
  addedPostPaths,
  bareHost,
  clientHosts,
  deliveredSomething,
  isSeoCommit,
  loggedPosts,
  mayBeSeo,
  nextPostCheck,
  postUrl,
  postVerdict,
  readManualSeo,
  seoCommitDetail,
  seoCommitSourceId,
  seoCommitTitle,
  seoDetailNow,
  type ManualSeoInput,
  type PageAnswer,
  type PostCheck,
  type PostVerdict,
} from './seo-work-plan'

const DAY = 24 * 60 * 60 * 1000

function originOf(url: string | null | undefined): string | null {
  try {
    return url ? new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).origin : null
  } catch {
    return null
  }
}

/** Hosts already known not to serve the client's site in this run, and what they answered: asked once, not once per post. */
type NotServing = Map<string, PageAnswer>

/** Open a page, following redirects one at a time and stopping at the first one that leaves the client's own site. */
async function openPage(url: string, hosts: Set<string>, notServing: NotServing): Promise<PageAnswer> {
  let at = url
  for (let hop = 0; hop < 6; hop++) {
    if (!isPublicEvidenceUrl(at)) return { kind: 'error', why: 'not a public address' }
    const host = bareHost(new URL(at).hostname)
    if (!hosts.has(host)) return { kind: 'left', host }
    const known = notServing.get(host)
    if (known) return known
    try {
      const res = await fetch(at, { redirect: 'manual', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'GenisysHub-evidence/1' } })
      await res.body?.cancel().catch(() => {})
      const to = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null
      if (!to) return { kind: 'page', url: at, status: res.status }
      at = new URL(to, at).toString()
    } catch {
      const dead: PageAnswer = { kind: 'error', why: 'the site did not answer' }
      notServing.set(host, dead)
      return dead
    }
  }
  return { kind: 'error', why: 'too many redirects' }
}

/**
 * Ask each host for its home page first. A churned client's domain sends every page to free.leadgenisys.com, and
 * its redirect server refuses a burst of requests (429), so one answer has to do for all of that domain's posts.
 */
async function hostsNotServing(urls: string[], hosts: Set<string>): Promise<NotServing> {
  const out: NotServing = new Map()
  for (const origin of new Set(urls.map((u) => new URL(u).origin))) {
    let a = await openPage(`${origin}/`, hosts, out)
    if (a.kind === 'page' && a.status === 429) {
      await new Promise((r) => setTimeout(r, 4000))
      a = await openPage(`${origin}/`, hosts, out)
    }
    if (a.kind === 'left') out.set(bareHost(new URL(origin).hostname), a)
  }
  return out
}

/** Look for one post at each address it could have, the site's current one first. Live at any of them is live; otherwise the first one's answer stands. */
async function findPost(urls: string[], hosts: Set<string>, notServing: NotServing): Promise<PostVerdict> {
  let first: PostVerdict | null = null
  for (const url of new Set(urls)) {
    const v = postVerdict(await openPage(url, hosts, notServing))
    if (v.state === 'live') return v
    first ??= v
  }
  return first ?? { state: 'unknown', reason: 'no address to check', url: null }
}

/** Where a client's site is: the address its SEO site answers on now, then the one on the client. */
function siteOrigins(client: { siteUrl: string | null; seoSite: { liveUrl: string | null } | null }): string[] {
  return [...new Set([originOf(client.seoSite?.liveUrl), originOf(client.siteUrl)].filter((o): o is string => !!o))]
}

/** Copy one client's new SEO commits into the ledger. Returns rows added. An archived site is left alone. */
export async function syncSeoWork(clientId: string): Promise<number> {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { createdAt: true, siteUrl: true, seoSite: { select: { repoFullName: true, defaultBranch: true, liveUrl: true, archivedAt: true } } },
  })
  const site = client?.seoSite
  if (!client || !site?.repoFullName || site.archivedAt) return 0
  const repo = site.repoFullName
  const branch = site.defaultBranch || 'main'
  // Work for this client can't predate the client: a reused or overwritten repo keeps an older client's history.
  const since = new Date(client.createdAt.getTime() - DAY)
  const ours = (await commitsSince(repo, branch, since)).filter((c) => mayBeSeo(c) && new Date(c.date).getTime() >= since.getTime())
  if (!ours.length) return 0
  const have = new Set(
    (
      await prisma.serviceLedgerEntry.findMany({
        where: { source: SEO_COMMIT_SOURCE, sourceId: { in: ours.map((c) => seoCommitSourceId(repo, c.sha)) } },
        select: { sourceId: true },
      })
    ).map((r) => r.sourceId),
  )
  // A commit can be SEO work by the files it changed, so each one not logged yet is opened (a handful per site).
  const withFiles = []
  for (const c of ours) {
    if (have.has(seoCommitSourceId(repo, c.sha))) continue
    const files = await commitFiles(repo, c.sha).catch(() => null)
    if (isSeoCommit(c, files)) withFiles.push({ c, files })
  }
  if (!withFiles.length) return 0
  // A post is "published" only if its page loads on the client's site now: a post later removed, or one the
  // site hides (template posts naming another city), is never logged as published. If the site itself is
  // down or its domain goes elsewhere, commits that added posts wait for a later run rather than being
  // written as if nothing went live; the rest don't depend on the site and are logged now.
  const origins = siteOrigins(client)
  const hosts = clientHosts(origins)
  const posts = [...new Set(withFiles.flatMap((w) => (w.files ? addedPostPaths(w.files) : [])))]
  let live: Set<string> | null = null
  let siteUp = true
  const urls = new Map<string, string>()
  if (posts.length && origins.length) {
    live = new Set<string>()
    const notServing: NotServing = new Map()
    const home = await openPage(origins[0] + '/', hosts, notServing)
    siteUp = home.kind === 'page' && home.status === 200
    if (siteUp) {
      for (const p of posts) {
        const v = await findPost(origins.map((o) => postUrl(p, o)), hosts, notServing)
        if (v.state === 'live' && v.url) {
          live.add(p)
          urls.set(p, v.url)
        }
      }
    }
  }
  const rows: NewRow[] = []
  for (const { c, files } of withFiles) {
    if (!siteUp && files && addedPostPaths(files).length) continue
    if (!deliveredSomething(files, live)) continue
    rows.push({
      clientId,
      kind: SEO_KIND,
      title: seoCommitTitle(c.message, files),
      detail: seoCommitDetail({ repo, sha: c.sha, files, siteOrigin: origins[0] ?? null, live, urls }),
      occurredAt: new Date(c.date),
      source: SEO_COMMIT_SOURCE,
      sourceId: seoCommitSourceId(repo, c.sha),
    })
  }
  return writeLedger(rows)
}

const checksOf = async (clientId: string): Promise<Map<string, PostCheck>> => new Map((await prisma.seoPostCheck.findMany({ where: { clientId } })).map((c) => [c.slug, c]))

/**
 * Look up every post this client's log lists and record where it is today. Churned clients and archived sites
 * are checked too: a dispute packet still quotes their log. Reads the site, writes only SeoPostCheck.
 */
export async function recheckPosts(clientId: string, now = new Date()): Promise<{ posts: number; gone: number; changed: number }> {
  const [client, rows, before] = await Promise.all([
    prisma.client.findUnique({ where: { id: clientId }, select: { siteUrl: true, seoSite: { select: { liveUrl: true } } } }),
    prisma.serviceLedgerEntry.findMany({ where: { clientId, kind: SEO_KIND, source: SEO_COMMIT_SOURCE }, select: { detail: true } }),
    checksOf(clientId),
  ])
  const logged = new Map<string, string[]>()
  for (const p of rows.flatMap((r) => loggedPosts(r.detail))) logged.set(p.slug, [...(logged.get(p.slug) ?? []), p.url])
  if (!client || !logged.size) return { posts: 0, gone: 0, changed: 0 }
  const origins = siteOrigins(client)
  const everywhere = [...origins, ...[...logged.values()].flat().filter((u) => /^https?:/i.test(u))]
  const notServing = await hostsNotServing(everywhere, clientHosts(everywhere))
  const queue = [...logged]
  let gone = 0
  let changed = 0
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) {
      const [slug, said] = next
      const absolute = said.filter((u) => /^https?:/i.test(u))
      const urls = [...origins.map((o) => `${o}/blog/${slug}`), ...absolute]
      const hosts = clientHosts(urls)
      let v = await findPost(urls, hosts, notServing)
      // A publish in progress can miss a page for a moment: ask again before saying it's gone.
      if (v.state === 'gone' && before.get(slug)?.state !== 'gone' && !notServing.has(bareHost(new URL(urls[0]).hostname))) {
        await new Promise((r) => setTimeout(r, 2000))
        v = await findPost(urls, hosts, notServing)
      }
      const prev = before.get(slug) ?? null
      const c = nextPostCheck(prev, slug, urls[0] ?? said[0], v, now)
      if (c.state === 'gone') gone++
      if (c.state !== prev?.state) changed++
      await prisma.seoPostCheck.upsert({ where: { clientId_slug: { clientId, slug } }, create: { clientId, ...c }, update: c })
    }
  }
  await Promise.all([worker(), worker(), worker()])
  return { posts: logged.size, gone, changed }
}

/** SEO rows as they stand today: posts at their address now, the ones no longer live set apart. Other rows pass through. */
export async function seoRowsNow<T extends { kind: string; detail: string | null }>(clientId: string, rows: T[]): Promise<T[]> {
  if (!rows.some((r) => r.kind === SEO_KIND)) return rows
  const checks = await checksOf(clientId)
  return rows.map((r) => (r.kind === SEO_KIND ? { ...r, detail: seoDetailNow(r.detail, checks) } : r))
}

/** Log SEO work done outside the repo. Same title + date (or the same key) is written once. */
export async function recordSeoWork(clientId: string, entries: ManualSeoInput[], actor: string | null): Promise<{ added: number; errors: string[] }> {
  const errors: string[] = []
  const rows: NewRow[] = []
  entries.forEach((e, i) => {
    const r = readManualSeo(e)
    if (!r.ok) {
      errors.push(`Entry ${i + 1}: ${r.error}`)
      return
    }
    const key = r.key ?? createHash('sha256').update(`${clientId}|${r.title}|${r.occurredAt.toISOString()}`).digest('hex').slice(0, 32)
    rows.push({
      clientId,
      kind: SEO_KIND,
      title: r.title,
      detail: [r.detail, actor ? `logged by ${actor}` : null].filter(Boolean).join(' · ') || null,
      occurredAt: r.occurredAt,
      source: SEO_MANUAL_SOURCE,
      sourceId: `${clientId}:${key}`,
    })
  })
  if (errors.length) return { added: 0, errors }
  return { added: await writeLedger(rows), errors }
}

export type SeoWorkRow = {
  id: string
  title: string
  /** As it stands today (seoDetailNow); `logged` is what the hashed row says, when that differs. */
  detail: string | null
  logged: string | null
  /** Posts in this row that are no longer on the client's site. */
  gone: { url: string; reason: string | null; lastLiveAt: string | null; goneSince: string | null }[]
  occurredAt: string
  source: string
  loggedAt: string
  contentHash: string
}

export type SeoPostsSummary = { live: number; gone: number; unchecked: number; checkedAt: string | null }

export async function listSeoWork(clientId: string): Promise<{ rows: SeoWorkRow[]; posts: SeoPostsSummary }> {
  const [rows, checks] = await Promise.all([
    prisma.serviceLedgerEntry.findMany({ where: { clientId, kind: SEO_KIND }, orderBy: { occurredAt: 'desc' }, take: 500 }),
    checksOf(clientId),
  ])
  const slugs = new Set<string>()
  const out = rows.map((r) => {
    const detail = seoDetailNow(r.detail, checks)
    const posts = loggedPosts(r.detail)
    for (const p of posts) slugs.add(p.slug)
    const gone = posts.flatMap((p) => {
      const c = checks.get(p.slug)
      return c?.state === 'gone' ? [{ url: p.url, reason: c.reason, lastLiveAt: c.lastLiveAt?.toISOString() ?? null, goneSince: c.goneSince?.toISOString() ?? null }] : []
    })
    return { id: r.id, title: r.title, detail, logged: detail === r.detail ? null : r.detail, gone, occurredAt: r.occurredAt.toISOString(), source: r.source, loggedAt: r.createdAt.toISOString(), contentHash: r.contentHash }
  })
  const states = [...slugs].map((x) => checks.get(x)?.state)
  // The oldest check among them, so "checked" is never newer than any post it speaks for.
  const checkedAt = [...slugs].flatMap((x) => checks.get(x)?.checkedAt ?? []).reduce<Date | null>((a, b) => (!a || b < a ? b : a), null)
  const live = states.filter((x) => x === 'live').length
  const gone = states.filter((x) => x === 'gone').length
  return { rows: out, posts: { live, gone, unchecked: states.length - live - gone, checkedAt: checkedAt?.toISOString() ?? null } }
}

/**
 * One time only: the first backfill (6acfe00, 2026-12-13) listed posts that were later removed as published.
 * Drop the commit rows written before the fix and copy them again. Refused after REBUILD_UNTIL, so the
 * ledger stays append-only from then on. Hand-logged rows are never touched.
 */
export const REBUILD_UNTIL = new Date('2026-12-14T12:00:00Z')
export async function rebuildCommitRows(now = new Date()): Promise<{ removed: number; clients: number; added: number; failed: string[] }> {
  if (now.getTime() > REBUILD_UNTIL.getTime()) throw new Error('The one-time rebuild window has closed; the SEO log is append-only.')
  const { count } = await prisma.serviceLedgerEntry.deleteMany({ where: { kind: SEO_KIND, source: SEO_COMMIT_SOURCE, createdAt: { lt: now } } })
  const r = await syncAllSeoWork()
  return { removed: count, ...r }
}

const g = globalThis as unknown as { __seoWorkAt?: number; __seoWorkBusy?: boolean }

/** Daily: every client with a site repo, then every logged post. One client at a time; a failing one doesn't stop the rest. */
export async function maybeSyncAllSeoWork(now = Date.now()): Promise<{ clients: number; added: number; posts: number; gone: number; changed: number } | null> {
  if (process.env.NODE_ENV !== 'production') return null
  if (g.__seoWorkBusy || (g.__seoWorkAt && now - g.__seoWorkAt < DAY)) return null
  g.__seoWorkAt = now
  g.__seoWorkBusy = true
  try {
    const synced = await syncAllSeoWork()
    const checked = await recheckAllPosts()
    for (const f of [...synced.failed, ...checked.failed]) console.warn(`[seo work log] ${f}`)
    return { clients: synced.clients, added: synced.added, posts: checked.posts, gone: checked.gone, changed: checked.changed }
  } finally {
    g.__seoWorkBusy = false
  }
}

export async function syncAllSeoWork(): Promise<{ clients: number; added: number; failed: string[] }> {
  const sites = await prisma.seoSite.findMany({
    where: { archivedAt: null, clientId: { not: null }, AND: [{ repoFullName: { not: null } }, { repoFullName: { not: '' } }] },
    select: { clientId: true, repoFullName: true },
    orderBy: { createdAt: 'asc' },
  })
  let added = 0
  const failed: string[] = []
  for (const s of sites) {
    try {
      added += await syncSeoWork(s.clientId!)
    } catch (err) {
      failed.push(`${s.repoFullName}: ${err instanceof Error ? err.message.slice(0, 160) : 'failed'}`)
    }
  }
  return { clients: sites.length, added, failed }
}

/** Every client whose log lists commits, live or churned: is each post still on their site? */
export async function recheckAllPosts(): Promise<{ clients: number; posts: number; gone: number; changed: number; failed: string[] }> {
  const clients = await prisma.serviceLedgerEntry.groupBy({ by: ['clientId'], where: { kind: SEO_KIND, source: SEO_COMMIT_SOURCE } })
  const total = { clients: clients.length, posts: 0, gone: 0, changed: 0, failed: [] as string[] }
  for (const { clientId } of clients) {
    try {
      const r = await recheckPosts(clientId)
      total.posts += r.posts
      total.gone += r.gone
      total.changed += r.changed
    } catch (err) {
      total.failed.push(`posts of ${clientId}: ${err instanceof Error ? err.message.slice(0, 160) : 'failed'}`)
    }
  }
  return total
}
