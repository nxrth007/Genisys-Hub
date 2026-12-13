/**
 * The SEO work log (see seo-work-plan.ts): copies our SEO commits on each
 * client's site repo into the hashed service ledger, daily and before a
 * dispute packet is built, and takes hand-logged entries for work done
 * outside the repo. Read-only on GitHub; append-only in the ledger.
 */
import { createHash } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { commitFiles, recentCommits } from '@/lib/seo/github'
import { isPublicEvidenceUrl } from './plan'
import { writeLedger, type NewRow } from './ledger'
import {
  SEO_COMMIT_SOURCE,
  SEO_KIND,
  SEO_MANUAL_SOURCE,
  addedPostPaths,
  deliveredSomething,
  postUrl,
  isSeoCommit,
  readManualSeo,
  seoCommitDetail,
  seoCommitSourceId,
  seoCommitTitle,
  type ManualSeoInput,
} from './seo-work-plan'

const DAY = 24 * 60 * 60 * 1000

function originOf(url: string | null | undefined): string | null {
  try {
    return url ? new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).origin : null
  } catch {
    return null
  }
}

/** Does this public page answer 200 (after redirects)? */
async function loads(url: string): Promise<boolean> {
  if (!isPublicEvidenceUrl(url)) return false
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(10_000), headers: { 'User-Agent': 'GenisysHub-evidence/1' } })
    await res.body?.cancel().catch(() => {})
    return res.status === 200
  } catch {
    return false
  }
}

/** Copy one client's new SEO commits into the ledger. Returns rows added. */
export async function syncSeoWork(clientId: string): Promise<number> {
  const client = await prisma.client.findUnique({
    where: { id: clientId },
    select: { createdAt: true, siteUrl: true, seoSite: { select: { repoFullName: true, defaultBranch: true, liveUrl: true, archivedAt: true } } },
  })
  const site = client?.seoSite
  if (!client || !site?.repoFullName) return 0
  const repo = site.repoFullName
  const branch = site.defaultBranch || 'main'
  const commits = await recentCommits(repo, branch, 100)
  // Work for this client can't predate the client: a reused or overwritten repo keeps an older client's history.
  const since = client.createdAt.getTime() - DAY
  const seo = commits.filter((c) => isSeoCommit(c) && new Date(c.date).getTime() >= since)
  if (!seo.length) return 0
  const have = new Set(
    (
      await prisma.serviceLedgerEntry.findMany({
        where: { source: SEO_COMMIT_SOURCE, sourceId: { in: seo.map((c) => seoCommitSourceId(repo, c.sha)) } },
        select: { sourceId: true },
      })
    ).map((r) => r.sourceId),
  )
  const origin = originOf(client.siteUrl) ?? originOf(site.liveUrl)
  const fresh = seo.filter((c) => !have.has(seoCommitSourceId(repo, c.sha)))
  if (!fresh.length) return 0
  const withFiles = []
  for (const c of fresh) withFiles.push({ c, files: await commitFiles(repo, c.sha).catch(() => null) })
  // A post is "published" only if its page loads on the client's site now: a post later removed, or one the
  // site hides (template posts naming another city), is never logged as published. If the site itself is
  // down, wait for the next run rather than write rows that say nothing went live.
  const posts = [...new Set(withFiles.flatMap((w) => (w.files ? addedPostPaths(w.files) : [])))]
  let live: Set<string> | null = null
  if (posts.length && origin) {
    if (!(await loads(origin + '/'))) return 0
    live = new Set<string>()
    for (const p of posts) if (await loads(postUrl(p, origin))) live.add(p)
  }
  const rows: NewRow[] = []
  for (const { c, files } of withFiles) {
    const sourceId = seoCommitSourceId(repo, c.sha)
    if (!deliveredSomething(files, live)) continue
    rows.push({
      clientId,
      kind: SEO_KIND,
      title: seoCommitTitle(c.message),
      detail: seoCommitDetail({ repo, sha: c.sha, files, siteOrigin: origin, live }),
      occurredAt: new Date(c.date),
      source: SEO_COMMIT_SOURCE,
      sourceId,
    })
  }
  return writeLedger(rows)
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

export type SeoWorkRow = { id: string; title: string; detail: string | null; occurredAt: string; source: string; loggedAt: string; contentHash: string }

export async function listSeoWork(clientId: string): Promise<SeoWorkRow[]> {
  const rows = await prisma.serviceLedgerEntry.findMany({ where: { clientId, kind: SEO_KIND }, orderBy: { occurredAt: 'desc' }, take: 500 })
  return rows.map((r) => ({ id: r.id, title: r.title, detail: r.detail, occurredAt: r.occurredAt.toISOString(), source: r.source, loggedAt: r.createdAt.toISOString(), contentHash: r.contentHash }))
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

/** Daily: every client with a site repo. One repo at a time; a failing repo doesn't stop the rest. */
export async function maybeSyncAllSeoWork(now = Date.now()): Promise<{ clients: number; added: number } | null> {
  if (process.env.NODE_ENV !== 'production') return null
  if (g.__seoWorkBusy || (g.__seoWorkAt && now - g.__seoWorkAt < DAY)) return null
  g.__seoWorkAt = now
  g.__seoWorkBusy = true
  try {
    return await syncAllSeoWork()
  } finally {
    g.__seoWorkBusy = false
  }
}

export async function syncAllSeoWork(): Promise<{ clients: number; added: number; failed: string[] }> {
  const sites = await prisma.seoSite.findMany({
    where: { clientId: { not: null }, AND: [{ repoFullName: { not: null } }, { repoFullName: { not: '' } }] },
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
