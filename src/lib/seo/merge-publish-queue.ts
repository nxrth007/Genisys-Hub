import { prisma } from '@/lib/prisma'
import {
  branchMatches,
  describePublishError,
  normalizeSha,
  reserveDecision,
  unmappedMessage,
  type PublishResultBody,
  type PublishSource,
  type PublishStatus,
} from './merge-publish-plan'

/**
 * The publish record: one row per site and commit. Claiming it is what stops
 * a second caller (the SEO engine, the domain guard, a webhook, and a poll)
 * from asking Lovable to publish the same commit twice. This file does not
 * call Lovable or GitHub.
 */

export type SitePublishTarget = {
  id: string
  name: string
  repoFullName: string | null
  defaultBranch: string | null
  lovableProjectId: string | null
}

const uniqueViolation = (err: unknown) => !!err && typeof err === 'object' && (err as { code?: unknown }).code === 'P2002'

export async function sitesForRepo(fullName: string): Promise<SitePublishTarget[]> {
  return prisma.seoSite.findMany({
    where: { archivedAt: null, repoFullName: { equals: fullName, mode: 'insensitive' } },
    select: { id: true, name: true, repoFullName: true, defaultBranch: true, lovableProjectId: true },
  })
}

export async function siteById(siteId: string): Promise<SitePublishTarget | null> {
  return prisma.seoSite.findFirst({
    where: { id: siteId, archivedAt: null },
    select: { id: true, name: true, repoFullName: true, defaultBranch: true, lovableProjectId: true },
  })
}

function rowView(site: { id: string; name: string; lovableProjectId: string | null }, row: {
  commitSha: string
  status: string
  publishedAt: Date | null
  error: string | null
  source: string
  prNumber: number | null
  attempts: number
  lovableProjectId: string | null
} | null, fallback: { status: PublishStatus; error: string | null }): PublishResultBody {
  if (!row) {
    return {
      siteId: site.id,
      siteName: site.name,
      commitSha: null,
      lovableProjectId: site.lovableProjectId,
      status: fallback.status,
      publishedAt: null,
      error: fallback.error,
      source: null,
      prNumber: null,
      attempts: 0,
    }
  }
  return {
    siteId: site.id,
    siteName: site.name,
    commitSha: row.commitSha,
    lovableProjectId: row.lovableProjectId ?? site.lovableProjectId,
    status: row.status as PublishStatus,
    publishedAt: row.publishedAt ? row.publishedAt.toISOString() : null,
    error: row.error,
    source: row.source,
    prNumber: row.prNumber,
    attempts: row.attempts,
  }
}

export function viewOf(site: SitePublishTarget, row: Parameters<typeof rowView>[1]): PublishResultBody {
  if (!site.lovableProjectId && (!row || row.status === 'unmapped')) {
    return rowView(site, row, { status: 'unmapped', error: row?.error ?? unmappedMessage(site.repoFullName ?? site.name, site.name) })
  }
  return rowView(site, row, { status: 'none', error: null })
}

/**
 * Remember a merge so it can be published. A row that already exists is left
 * as it is (the same commit is not published twice). A site with no Lovable
 * project id is recorded as unmapped and logged; it is not a silent skip.
 * Returns how many new rows were written.
 */
export async function enqueueMergePublish(input: {
  repoFullName: string
  commitSha: string
  baseRef: string | null
  prNumber: number | null
  source: PublishSource
  repoDefaultBranch?: string | null
}): Promise<{ created: number; unknownRepo: boolean; results: PublishResultBody[] }> {
  const sha = normalizeSha(input.commitSha)
  const sites = await sitesForRepo(input.repoFullName)
  if (!sha) {
    console.warn(`[merge-publish] ${input.repoFullName}: "${input.commitSha}" is not a commit sha, so it was not queued`)
    return { created: 0, unknownRepo: sites.length === 0, results: sites.map((s) => viewOf(s, null)) }
  }
  if (sites.length === 0) {
    console.warn(`[merge-publish] ${input.repoFullName}: no client site is linked to this repo, so merge ${sha.slice(0, 7)} was not published`)
    return { created: 0, unknownRepo: true, results: [] }
  }

  const results: PublishResultBody[] = []
  let created = 0
  for (const site of sites) {
    const repo = site.repoFullName ?? input.repoFullName
    if (input.baseRef && !branchMatches(site.defaultBranch, input.baseRef, input.repoDefaultBranch)) {
      console.warn(`[merge-publish] ${site.name}: merge landed on ${input.baseRef}, and the site tracks ${site.defaultBranch || input.repoDefaultBranch || 'main'} — not publishing`)
      results.push(viewOf(site, null))
      continue
    }
    const existing = await prisma.lovablePublish.findUnique({ where: { siteId_commitSha: { siteId: site.id, commitSha: sha } } })
    if (existing) {
      // A project id added later, or an API client asking again after a failure, gets another try.
      // A poll or webhook must not republish a failure on its own: the row already says why.
      const reopen = !!site.lovableProjectId && (existing.status === 'unmapped' || (input.source === 'api' && existing.status === 'failed'))
      if (reopen) {
        const opened = await prisma.lovablePublish.update({
          where: { id: existing.id },
          data: { status: 'waiting', error: null, lovableProjectId: site.lovableProjectId, source: input.source, attempts: 0 },
        })
        console.info(`[merge-publish] ${site.name}: ${sha.slice(0, 7)} will be tried again (${input.source})`)
        results.push(viewOf(site, opened))
        continue
      }
      results.push(viewOf(site, existing))
      continue
    }
    if (!site.lovableProjectId) {
      const error = unmappedMessage(repo, site.name)
      try {
        const row = await prisma.lovablePublish.create({
          data: { siteId: site.id, repoFullName: repo, commitSha: sha, status: 'unmapped', source: input.source, prNumber: input.prNumber, error },
        })
        created++
        console.warn(`[merge-publish] ${error} (commit ${sha})`)
        results.push(viewOf(site, row))
      } catch (err) {
        if (!uniqueViolation(err)) throw err
        const row = await prisma.lovablePublish.findUnique({ where: { siteId_commitSha: { siteId: site.id, commitSha: sha } } })
        results.push(viewOf(site, row))
      }
      continue
    }
    try {
      const row = await prisma.lovablePublish.create({
        data: {
          siteId: site.id,
          repoFullName: repo,
          commitSha: sha,
          status: 'waiting',
          source: input.source,
          prNumber: input.prNumber,
          lovableProjectId: site.lovableProjectId,
        },
      })
      created++
      console.info(`[merge-publish] ${site.name}: queued ${sha.slice(0, 7)} (${input.source}${input.prNumber ? `, PR #${input.prNumber}` : ''})`)
      results.push(viewOf(site, row))
    } catch (err) {
      if (!uniqueViolation(err)) throw err
      const row = await prisma.lovablePublish.findUnique({ where: { siteId_commitSha: { siteId: site.id, commitSha: sha } } })
      results.push(viewOf(site, row))
    }
  }
  return { created, unknownRepo: false, results }
}

/**
 * Claim the right to publish this commit. A sha that isn't 40 hex isn't
 * tracked and the caller still publishes — the SEO engine must not stop
 * because a sha was shaped oddly. Two callers racing on a real sha: one wins.
 */
export async function reservePublish(input: {
  siteId: string
  repoFullName: string
  commitSha: string
  source: PublishSource
  retry: boolean
  lovableProjectId?: string | null
  prNumber?: number | null
}): Promise<{ proceed: boolean; reason: string }> {
  const sha = normalizeSha(input.commitSha)
  if (!sha) {
    console.warn(`[merge-publish] not tracking "${input.commitSha}": the publish proceeds without an idempotency row`)
    return { proceed: true, reason: 'untracked sha' }
  }
  const existing = await prisma.lovablePublish.findUnique({ where: { siteId_commitSha: { siteId: input.siteId, commitSha: sha } } })
  const decision = reserveDecision(
    existing ? { status: existing.status, source: existing.source, attempts: existing.attempts, updatedAtMs: Date.now() - existing.updatedAt.getTime() } : null,
    { source: input.source, retry: input.retry },
  )
  if (!decision.proceed) return { proceed: false, reason: decision.reason }
  if (!existing) {
    try {
      await prisma.lovablePublish.create({
        data: {
          siteId: input.siteId,
          repoFullName: input.repoFullName,
          commitSha: sha,
          status: 'deploying',
          source: input.source,
          attempts: 1,
          lovableProjectId: input.lovableProjectId ?? null,
          prNumber: input.prNumber ?? null,
        },
      })
      return { proceed: true, reason: decision.reason }
    } catch (err) {
      if (uniqueViolation(err)) return { proceed: false, reason: 'another publish claimed this commit' }
      throw err
    }
  }
  const won = await prisma.lovablePublish.updateMany({
    where: { id: existing.id, status: existing.status, attempts: existing.attempts },
    data: {
      status: 'deploying',
      source: decision.keepSource ? existing.source : input.source,
      attempts: { increment: 1 },
      error: null,
      lovableProjectId: input.lovableProjectId ?? existing.lovableProjectId,
    },
  })
  if (!won.count) return { proceed: false, reason: 'another publish claimed this commit' }
  return { proceed: true, reason: decision.reason }
}

export async function completePublish(input: {
  siteId: string
  commitSha: string
  ok: boolean
  error?: string | null
  deploymentId?: string | null
}): Promise<void> {
  const sha = normalizeSha(input.commitSha)
  if (!sha) return
  if (input.ok) {
    await prisma.lovablePublish.updateMany({
      where: { siteId: input.siteId, commitSha: sha },
      data: { status: 'published', publishedAt: new Date(), error: null, ...(input.deploymentId ? { deploymentId: input.deploymentId } : {}) },
    })
    return
  }
  const described = describePublishError(input.error ?? '', /oauth grant/i.test(input.error ?? ''))
  await prisma.lovablePublish.updateMany({
    where: { siteId: input.siteId, commitSha: sha },
    data: { status: 'failed', error: described.message },
  })
}

/** Put a blip back to waiting so the next pass tries again. The error stays visible. */
export async function requeuePublish(siteId: string, commitSha: string, error: string): Promise<void> {
  const sha = normalizeSha(commitSha)
  if (!sha) return
  await prisma.lovablePublish.updateMany({
    where: { siteId, commitSha: sha, status: 'deploying' },
    data: { status: 'waiting', error },
  })
}

export async function latestRowsForSites(siteIds: string[]) {
  const map = new Map<string, Awaited<ReturnType<typeof prisma.lovablePublish.findFirst>> & object>()
  if (siteIds.length === 0) return map
  const rows = await prisma.lovablePublish.findMany({
    where: { siteId: { in: siteIds } },
    orderBy: { updatedAt: 'desc' },
  })
  for (const row of rows) if (!map.has(row.siteId)) map.set(row.siteId, row)
  return map
}

export async function markOlderWaitingPublished(siteId: string, publishedSha: string, publishedCreatedAt: Date): Promise<number> {
  const res = await prisma.lovablePublish.updateMany({
    where: { siteId, status: 'waiting', commitSha: { not: publishedSha }, createdAt: { lt: publishedCreatedAt } },
    data: { status: 'published', publishedAt: new Date(), error: null },
  })
  return res.count
}
