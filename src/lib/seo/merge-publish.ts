import { prisma } from '@/lib/prisma'
import { hubAlert, hubAlertThrottled } from '@/lib/hub-alerts'
import { isClientRepo, listMergedPullRequests, pushEmptyCommit, getBranchHead } from './github'
import { lovableChannel, lovableProjectInfo, publishLovableProject } from './lovable'
import { LovableMcpError, lovableMcpDeploy } from './lovable-mcp'
import { lovableHasMerge } from './pipeline'
import {
  completePublish,
  enqueueMergePublish,
  latestRowsForSites,
  markOlderWaitingPublished,
  requeuePublish,
  reservePublish,
  siteById,
  sitesForRepo,
  viewOf,
  type SitePublishTarget,
} from './merge-publish-queue'
import {
  DISCOVER_EVERY_MS,
  SYNC_NUDGE_MESSAGE,
  decideAdvance,
  describePublishError,
  discoveryCursor,
  httpStatusForResults,
  isClientSiteRepo,
  newestPendingPerSite,
  asPublishSource,
  normalizeSha,
  parseGithubDelivery,
  parseRepoFullName,
  resultOk,
  shouldRetryPublish,
  verifyGithubSignature,
  type PublishResponseBody,
  type PublishResultBody,
} from './merge-publish-plan'

/**
 * Publish a client site in Lovable after a merge to its default branch.
 *
 * Three ways a merge is noticed, all writing the same row so the commit is
 * published once:
 *   - the build queue's merge check, when it records a merged client PR;
 *   - a GitHub webhook (pull_request merged, or a push to the default branch),
 *     which also catches a merge made through the GitHub API;
 *   - a poll of each client repo's recently merged pull requests, so a merge
 *     is still published when the webhook isn't configured.
 *
 * The publish itself is Lovable's, the same calls the SEO engine uses
 * (`lovableMcpDeploy` / `publishLovableProject`) after `lovableHasMerge`
 * says Lovable has the commit. This file does not have its own publish
 * implementation.
 */

const PER_TICK = 2
const ALERT_EVERY_MS = 6 * 60 * 60_000

let lastDiscover = 0
let inFlight = false

export async function maybePublishClientMerges(): Promise<{ discovered: number; published: number; failed: number } | null> {
  if (process.env.NODE_ENV !== 'production') return null
  if (process.env.SEO_MERGE_PUBLISH === 'off') return null
  if (inFlight) return null
  inFlight = true
  try {
    let discovered = 0
    if (Date.now() - lastDiscover >= DISCOVER_EVERY_MS) {
      lastDiscover = Date.now()
      discovered = await discoverMerges()
    }
    const advanced = await advanceWaitingPublishes()
    return { discovered, published: advanced.published, failed: advanced.failed }
  } finally {
    inFlight = false
  }
}

async function discoverMerges(): Promise<number> {
  const sites = await prisma.seoSite.findMany({
    where: { archivedAt: null, repoFullName: { not: null } },
    select: { repoFullName: true, defaultBranch: true },
  })
  const seen = new Set<string>()
  let created = 0
  for (const site of sites) {
    const repo = site.repoFullName!
    if (!isClientRepo(repo)) continue
    const branch = site.defaultBranch || 'main'
    const key = `${repo.toLowerCase()}@${branch}`
    if (seen.has(key)) continue
    seen.add(key)
    const cursorKey = `seo.mergePublish.cursor:${key}`
    try {
      const stored = await prisma.appSetting.findUnique({ where: { key: cursorKey } })
      const cursor = discoveryCursor(stored?.value ?? null, Date.now())
      const pulls = await listMergedPullRequests(repo, branch, 20)
      let next = cursor
      for (const pr of pulls) {
        const at = Date.parse(pr.mergedAt)
        if (!Number.isFinite(at)) continue
        if (at > next) next = at
        if (at <= cursor) continue
        const res = await enqueueMergePublish({
          repoFullName: repo,
          commitSha: pr.mergeCommitSha,
          baseRef: pr.baseRef,
          prNumber: pr.number,
          source: 'poll',
        })
        created += res.created
      }
      const value = new Date(next).toISOString()
      await prisma.appSetting.upsert({ where: { key: cursorKey }, create: { key: cursorKey, value }, update: { value } })
    } catch (err) {
      console.warn(`[merge-publish] ${repo}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return created
}

type PendingRow = {
  id: string
  siteId: string
  repoFullName: string
  commitSha: string
  status: string
  source: string
  attempts: number
  nudgedAt: Date | null
  createdAt: Date
  updatedAt: Date
  prNumber: number | null
}

async function loadPending(only?: { siteId?: string; commitSha?: string }): Promise<PendingRow[]> {
  const sha = only?.commitSha ? normalizeSha(only.commitSha) : null
  return prisma.lovablePublish.findMany({
    where: {
      status: { in: ['waiting', 'unmapped', 'deploying'] },
      ...(only?.siteId ? { siteId: only.siteId } : {}),
      ...(sha ? { commitSha: sha } : {}),
    },
    orderBy: { createdAt: 'desc' },
    take: 50,
    select: {
      id: true,
      siteId: true,
      repoFullName: true,
      commitSha: true,
      status: true,
      source: true,
      attempts: true,
      nudgedAt: true,
      createdAt: true,
      updatedAt: true,
      prNumber: true,
    },
  })
}

/**
 * Move waiting merges forward: nudge Lovable, publish once it has the
 * commit, or record the failure. At most a couple of deploys per pass.
 */
export async function advanceWaitingPublishes(only?: { siteId?: string; commitSha?: string }): Promise<{ published: number; failed: number }> {
  const out = { published: 0, failed: 0 }
  const now = Date.now()
  const rows = await loadPending(only)
  const picked = newestPendingPerSite(
    rows.map((r) => ({ ...r, createdAtMs: r.createdAt.getTime(), updatedAtMs: r.updatedAt.getTime() })),
    now,
  ).slice(0, only?.commitSha ? 5 : PER_TICK)
  if (picked.length === 0) return out

  const channel = await lovableChannel().catch(() => null)
  for (const row of picked) {
    const site = await siteById(row.siteId)
    if (!site) continue
    const ageMs = now - row.createdAt.getTime()
    let synced: boolean | null = null
    if (site.lovableProjectId && channel) {
      try {
        const info = await lovableProjectInfo(site.lovableProjectId)
        if (!info) synced = null
        else synced = await lovableHasMerge(site.repoFullName, row.commitSha, info.latestCommitSha)
      } catch (err) {
        console.warn(`[merge-publish] ${site.name}: ${err instanceof Error ? err.message : String(err)}`)
        synced = null
      }
    }
    const decision = decideAdvance({
      status: row.status,
      ageMs,
      deployingForMs: now - row.updatedAt.getTime(),
      hasProjectId: !!site.lovableProjectId,
      channel,
      synced,
      nudged: !!row.nudgedAt,
      repo: site.repoFullName ?? row.repoFullName,
      siteName: site.name,
    })
    if (decision.action === 'leave') {
      if (!channel && site.lovableProjectId) {
        await hubAlertThrottled(`merge-publish:noconnect:${site.id}`, ALERT_EVERY_MS, `:warning: *Publish* — ${site.name}: Lovable isn’t connected, so ${row.commitSha.slice(0, 7)} is waiting. Reconnect Lovable on the SEO page (Setup → Reconnect).`)
      }
      continue
    }
    if (decision.action === 'unmapped') {
      if (row.status !== 'unmapped') {
        await prisma.lovablePublish.updateMany({ where: { id: row.id, status: row.status }, data: { status: 'unmapped', error: decision.error } })
      }
      console.warn(`[merge-publish] ${decision.error} (commit ${row.commitSha})`)
      await hubAlertThrottled(`merge-publish:unmapped:${site.id}`, ALERT_EVERY_MS, `:warning: *Publish* — ${decision.error}`)
      out.failed++
      continue
    }
    if (decision.action === 'nudge') {
      const repo = site.repoFullName
      const branch = site.defaultBranch || 'main'
      if (repo) {
        await pushEmptyCommit(repo, branch, SYNC_NUDGE_MESSAGE).catch((err) => console.warn(`[merge-publish] ${site.name}: nudge failed: ${err instanceof Error ? err.message : String(err)}`))
      }
      await prisma.lovablePublish.updateMany({ where: { id: row.id }, data: { nudgedAt: new Date() } })
      console.info(`[merge-publish] ${site.name}: Lovable hadn’t pulled ${row.commitSha.slice(0, 7)} after 15 min; nudged`)
      continue
    }
    if (decision.action === 'fail') {
      await prisma.lovablePublish.updateMany({ where: { id: row.id }, data: { status: 'failed', error: decision.error } })
      console.error(`[merge-publish] ${site.name} ${row.commitSha.slice(0, 7)}: ${decision.error}`)
      await hubAlert(`:warning: *Publish* — ${site.name} (${site.repoFullName ?? row.repoFullName}) \`${row.commitSha.slice(0, 7)}\`: ${decision.error}`)
      out.failed++
      continue
    }
    const result = await publishClaimed(site, row)
    if (result === 'published') out.published++
    else if (result === 'failed') out.failed++
  }
  return out
}

async function publishClaimed(site: SitePublishTarget, row: PendingRow): Promise<'published' | 'failed' | 'waiting'> {
  const projectId = site.lovableProjectId
  if (!projectId) return 'failed'
  const claim = await reservePublish({
    siteId: site.id,
    repoFullName: site.repoFullName ?? row.repoFullName,
    commitSha: row.commitSha,
    source: asPublishSource(row.source),
    retry: row.status === 'unmapped',
    lovableProjectId: projectId,
    prNumber: row.prNumber,
  })
  if (!claim.proceed) return 'waiting'
  const channel = await lovableChannel().catch(() => null)
  try {
    if (channel === 'mcp') await lovableMcpDeploy(projectId)
    else if (channel === 'api') await publishLovableProject(projectId)
    else throw new Error('Lovable isn’t connected. Reconnect Lovable on the SEO page (Setup → Reconnect).')
    await completePublish({ siteId: site.id, commitSha: row.commitSha, ok: true })
    const covered = await markOlderWaitingPublished(site.id, row.commitSha, row.createdAt)
    console.info(`[merge-publish] ${site.name}: published ${row.commitSha.slice(0, 7)}${covered ? ` (and ${covered} earlier commit${covered === 1 ? '' : 's'} on the same branch)` : ''}`)
    return 'published'
  } catch (err) {
    const described = describePublishError(err instanceof Error ? err.message : String(err), err instanceof LovableMcpError && err.reconnect)
    const attempts = row.attempts + 1
    if (shouldRetryPublish(attempts, described.reconnect)) {
      await requeuePublish(site.id, row.commitSha, described.message)
      console.warn(`[merge-publish] ${site.name} ${row.commitSha.slice(0, 7)}: ${described.message} — will try again`)
      return 'waiting'
    }
    await completePublish({ siteId: site.id, commitSha: row.commitSha, ok: false, error: described.message })
    console.error(`[merge-publish] ${site.name} ${row.commitSha.slice(0, 7)}: ${described.message}`)
    await hubAlert(`:rotating_light: *Publish failed* — ${site.name} (${site.repoFullName ?? row.repoFullName}) \`${row.commitSha.slice(0, 7)}\`: ${described.message}`)
    return 'failed'
  }
}

export async function readPublishStatus(query: { repo?: string | null; siteId?: string | null }): Promise<{ http: number; body: PublishResponseBody | { ok: false; error: string } }> {
  const resolved = await resolveSites(query)
  if ('error' in resolved) return { http: resolved.http, body: { ok: false, error: resolved.error } }
  const latest = await latestRowsForSites(resolved.sites.map((s) => s.id))
  const results = resolved.sites.map((site) => viewOf(site, latest.get(site.id) ?? null))
  return { http: 200, body: { ok: results.every((r) => resultOk(r.status)), repo: resolved.repo, results } }
}

/**
 * Queue the default-branch head (or a given commit) and try once now.
 * Lovable still has to have the commit; otherwise the row stays waiting
 * and the scheduler finishes it.
 */
export async function requestPublish(input: { repo?: string | null; siteId?: string | null; commitSha?: string | null }): Promise<{ http: number; body: PublishResponseBody | { ok: false; error: string } }> {
  const resolved = await resolveSites(input)
  if ('error' in resolved) return { http: resolved.http, body: { ok: false, error: resolved.error } }
  const asked = input.commitSha?.trim() ? normalizeSha(input.commitSha) : null
  if (input.commitSha?.trim() && !asked) return { http: 400, body: { ok: false, error: `"${input.commitSha}" is not a commit sha.` } }

  const results: PublishResultBody[] = []
  for (const site of resolved.sites) {
    const repo = site.repoFullName
    if (!repo || !isClientRepo(repo)) {
      results.push({ ...viewOf(site, null), error: `${repo || site.name} is not a client site repo.` , status: 'failed' })
      continue
    }
    let sha = asked
    if (!sha) {
      try {
        sha = normalizeSha((await getBranchHead(repo, site.defaultBranch || 'main')).sha)
      } catch (err) {
        results.push({ ...viewOf(site, null), status: 'failed', error: err instanceof Error ? err.message : String(err) })
        continue
      }
    }
    if (!sha) {
      results.push({ ...viewOf(site, null), status: 'failed', error: 'GitHub didn’t return a commit sha for the default branch.' })
      continue
    }
    const queued = await enqueueMergePublish({
      repoFullName: repo,
      commitSha: sha,
      baseRef: site.defaultBranch || 'main',
      prNumber: null,
      source: 'api',
      repoDefaultBranch: site.defaultBranch || 'main',
    })
    const mine = queued.results.find((r) => r.siteId === site.id) ?? viewOf(site, null)
    results.push(mine)
    if (mine.status === 'waiting' || mine.status === 'unmapped' || mine.status === 'deploying') {
      await advanceWaitingPublishes({ siteId: site.id, commitSha: sha })
      const fresh = await prisma.lovablePublish.findUnique({ where: { siteId_commitSha: { siteId: site.id, commitSha: sha } } })
      results[results.length - 1] = viewOf(site, fresh)
    }
  }
  const body: PublishResponseBody = { ok: results.every((r) => resultOk(r.status)), repo: resolved.repo, results }
  return { http: httpStatusForResults(results), body }
}

async function resolveSites(input: { repo?: string | null; siteId?: string | null }): Promise<{ sites: SitePublishTarget[]; repo: string | null } | { error: string; http: number }> {
  const siteId = input.siteId?.trim() || null
  const repoInput = input.repo?.trim() || null
  if (!siteId && !repoInput) return { error: 'Say which site: a repo (owner/name) or a siteId.', http: 400 }
  if (siteId) {
    const site = await siteById(siteId)
    if (!site) return { error: 'No client site has that id.', http: 404 }
    if (repoInput) {
      const repo = parseRepoFullName(repoInput)
      if (!repo || !site.repoFullName || site.repoFullName.toLowerCase() !== repo.toLowerCase()) {
        return { error: 'That site isn’t linked to that repo.', http: 400 }
      }
    }
    return { sites: [site], repo: site.repoFullName }
  }
  const repo = parseRepoFullName(repoInput)
  if (!repo) return { error: `"${repoInput}" is not a GitHub owner/repo name.`, http: 400 }
  if (!isClientSiteRepo(repo) || !isClientRepo(repo)) return { error: `Refusing ${repo}: only client site repos owned by nxrth007 are published.`, http: 400 }
  const sites = await sitesForRepo(repo)
  if (sites.length === 0) return { error: `No client site is linked to ${repo}.`, http: 404 }
  return { sites, repo }
}

/** GitHub's webhook. The signature is GITHUB_WEBHOOK_SECRET. Publishing happens on the scheduler, not in this request. */
export async function acceptGithubWebhook(event: string | null, rawBody: string, signature: string | null): Promise<{ http: number; body: Record<string, unknown> }> {
  const secret = process.env.GITHUB_WEBHOOK_SECRET?.trim() ?? ''
  if (!secret) {
    console.error('[merge-publish] GitHub sent an event but GITHUB_WEBHOOK_SECRET is not set')
    return { http: 503, body: { error: 'not_configured' } }
  }
  const sig = verifyGithubSignature(secret, signature, rawBody)
  if (!sig.ok) return { http: 401, body: { error: 'invalid_signature', reason: sig.reason } }
  let payload: unknown
  try {
    payload = JSON.parse(rawBody)
  } catch {
    return { http: 400, body: { error: 'invalid_json' } }
  }
  const parsed = parseGithubDelivery(event, payload)
  if (parsed.kind === 'ping') return { http: 200, body: { ok: true, ping: true } }
  if (parsed.kind === 'ignore') return { http: 200, body: { ok: true, ignored: parsed.reason } }
  if (!isClientRepo(parsed.repoFullName)) return { http: 200, body: { ok: true, ignored: 'not a client site repo' } }
  const res = await enqueueMergePublish({
    repoFullName: parsed.repoFullName,
    commitSha: parsed.commitSha,
    baseRef: parsed.baseRef,
    prNumber: parsed.prNumber,
    source: 'webhook',
    repoDefaultBranch: parsed.repoDefaultBranch,
  })
  return {
    http: 200,
    body: { ok: true, repo: parsed.repoFullName, commitSha: parsed.commitSha, created: res.created, unknownRepo: res.unknownRepo, results: res.results },
  }
}
