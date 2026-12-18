import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { hostOfUrl, siteLine, type ChurnLog, type UnchurnLog } from './churn-plan'
import { SITE_ENTRY, SITE_MAX_PUBLISHES, addSiteRedirect, liveAsExpected, removeSiteRedirect, type SiteRedirect } from './churn-site-plan'
import { branchExists, commitToNewBranch, deleteBranch, getBranchHead, mergePullRequest, openPullRequest, pushEmptyCommit, readFile } from './seo/github'
import { lovableChannel, lovableProjectInfo, lovableProjectMatchesRepo, publishLovableProject } from './seo/lovable'
import { lovableMcpDeploy } from './seo/lovable-mcp'
import { lovableHasMerge } from './seo/pipeline'
import { detectLovableProjectId } from './seo/repo'

/**
 * Churn's redirect in the site's code (the rules and the text: churn-site-plan.ts). A churn or
 * un-churn run merges the change into the site's repo (applySiteRedirect); the scheduler then waits
 * for Lovable to pick it up, publishes it, and checks the domain answers as it should
 * (maybeRunChurnSites). Where it stands is the run's log `site`, so the dialog and the row show it.
 */

const MINUTE = 60_000
/** Lovable usually pulls a push within a minute or two; an empty commit after this is a second nudge. */
const NUDGE_AFTER_MS = 10 * MINUTE
const SYNC_GIVE_UP_MS = 60 * MINUTE
/** A publish takes a few minutes to show on the domain. */
const PUBLISH_SETTLE_MS = 8 * MINUTE
/** A person was asked to click Publish: keep looking at the domain this long. */
const MANUAL_WATCH_MS = 24 * 60 * MINUTE
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const bareHost = (h: string | null) => (h ?? '').replace(/^www\./, '')

const SITE_SELECT = {
  id: true,
  liveUrl: true,
  repoFullName: true,
  defaultBranch: true,
  lovableProjectId: true,
  client: { select: { hlSiteRequest: { select: { projectId: true } } } },
} as const

const siteOf = (clientId: string) => prisma.seoSite.findUnique({ where: { clientId }, select: SITE_SELECT })

/**
 * The repo whose code serves this domain: the client's site in the Hub, with a repo, live on this
 * domain (or its www). Null when there's no such site (the 302 can't go in its code).
 */
export async function siteRepoFor(clientId: string, domain: string): Promise<string | null> {
  const site = await siteOf(clientId).catch(() => null)
  if (!site?.repoFullName) return null
  return bareHost(hostOfUrl(site.liveUrl)) === bareHost(domain) ? site.repoFullName : null
}

const blank = (action: SiteRedirect['action'], domain: string, repo: string | null, branch: string | null): SiteRedirect => ({
  action,
  domain,
  repo,
  branch,
  state: 'needs_person',
  detail: '',
  inCode: false,
  prUrl: null,
  mergeSha: null,
  mergedAt: null,
  projectId: null,
  nudged: false,
  publishes: 0,
  lastPublishAt: null,
  nextAt: null,
  lastSeen: null,
})

/**
 * Put the 302 in the site's server code (add) or take it out (remove), merged into the default
 * branch through a pull request. Null when the client has no site of ours on this domain. Throws
 * when GitHub can't be reached or refuses (the run stops there; Try again carries on).
 */
export async function applySiteRedirect(o: { clientId: string; action: SiteRedirect['action']; domain: string; repo?: string | null; by: string }): Promise<SiteRedirect | null> {
  const site = await siteOf(o.clientId)
  const repo = o.repo ?? (await siteRepoFor(o.clientId, o.domain))
  if (!repo) return null
  const branch = (site?.repoFullName === repo ? site.defaultBranch : null) || 'main'
  const s = blank(o.action, o.domain, repo, branch)
  const now = Date.now()
  const head = await getBranchHead(repo, branch)
  const src = await readFile(repo, SITE_ENTRY, head.sha)
  if (src === null) return { ...s, detail: `${repo} has no ${SITE_ENTRY}, so the Hub can’t add the redirect there. The site may not be a Lovable build.` }
  const edit = o.action === 'add' ? addSiteRedirect(src) : removeSiteRedirect(src)
  if ('error' in edit) return { ...s, detail: edit.error }

  const waiting: Partial<SiteRedirect> = { inCode: true, state: 'merged', mergedAt: now, nextAt: now + 2 * MINUTE }
  if (!edit.changed) {
    // Already so in the code: make sure the published site shows it too.
    return { ...s, ...waiting, mergeSha: head.sha, mergedAt: now - NUDGE_AFTER_MS, nudged: true, detail: `The code already ${o.action === 'add' ? 'has' : 'doesn’t have'} it; publishing in Lovable.` }
  }
  const title = o.action === 'add' ? `Churn: send ${o.domain} to free.leadgenisys.com (302)` : `Un-churn: show the site on ${o.domain} again`
  const ghBranch = `genisys/churn-${o.clientId.slice(-8)}`
  if (await branchExists(repo, ghBranch)) await deleteBranch(repo, ghBranch)
  const commit = await commitToNewBranch({
    fullName: repo,
    baseBranch: branch,
    baseSha: head.sha,
    branch: ghBranch,
    files: [{ path: SITE_ENTRY, content: edit.content }],
    message: `${title}\n\n${o.action === 'add' ? 'The client canceled. Their domain isn’t in Genisys’s Porkbun account, so the 302 is in the server entry instead (between the genisys-churn markers). Lovable’s own addresses still show the site.' : 'The client is back: the churn’s 302 lines are taken out of the server entry.'}\n\nMade by the Genisys Hub’s Churn, pressed by ${o.by}.`,
  })
  if (commit.unchanged) return { ...s, ...waiting, mergeSha: head.sha, mergedAt: now - NUDGE_AFTER_MS, nudged: true, detail: 'Already so in the code; publishing in Lovable.' }
  const pr = await openPullRequest({
    fullName: repo,
    head: ghBranch,
    base: branch,
    title,
    body: [
      `## ${title}`,
      '',
      o.action === 'add'
        ? `The client canceled (Churn in the Genisys Hub, pressed by ${o.by}). ${o.domain}’s DNS isn’t in Genisys’s Porkbun account, so instead of a DNS redirect, \`${SITE_ENTRY}\` answers every page with a 302 to https://free.leadgenisys.com. Lovable’s own addresses (*.lovable.app) still show the site. Un-churn takes the lines between the \`genisys-churn\` markers out.`
        : `Un-churn in the Genisys Hub (pressed by ${o.by}): the churn’s 302 lines come out of \`${SITE_ENTRY}\`, so ${o.domain} shows the site again.`,
      '',
      '_Opened and merged by the Genisys Hub. The Hub publishes it in Lovable and checks the domain._',
    ].join('\n'),
  })
  const merged = await mergePullRequest(repo, pr.number, commit.commitSha, `${title} (#${pr.number})`)
  await deleteBranch(repo, ghBranch).catch(() => {})
  console.log(`[churn-site] ${o.by}: ${o.action} on ${o.domain} merged ${pr.url}`)
  return { ...s, ...waiting, prUrl: pr.url, mergeSha: merged.sha, detail: `In the code (${pr.url}); waiting for Lovable to pick it up, then publishing.` }
}

/** The site's Lovable project: set on the site, else Forge's, else the repo's own record, checked against the repo. */
async function projectFor(repo: string, branch: string, clientId: string): Promise<string | null> {
  const site = await siteOf(clientId)
  if (site?.lovableProjectId && site.repoFullName === repo) return site.lovableProjectId
  for (const id of [site?.client?.hlSiteRequest?.projectId ?? null, await detectLovableProjectId(repo).catch(() => null)]) {
    if (id && (await lovableProjectMatchesRepo(id, repo, branch)) === 'yes') return id
  }
  return null
}

/** What the domain answers now, as a browser would ask (no following redirects). */
async function lookAt(domain: string): Promise<{ status: number; location: string | null }> {
  try {
    const res = await fetch(`https://${domain}/?genisys=${Date.now().toString(36)}`, {
      redirect: 'manual',
      cache: 'no-store',
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GenisysHub/1.0; churn check)' },
      signal: AbortSignal.timeout(20_000),
    })
    return { status: res.status, location: res.headers.get('location') }
  } catch {
    return { status: 0, location: null }
  }
}

const seenText = (s: { status: number; location: string | null }) => (s.status ? `${s.status}${s.location ? ` → ${s.location}` : ''}` : 'no answer')

async function publish(s: SiteRedirect, projectId: string, channel: 'api' | 'mcp', now: number): Promise<SiteRedirect> {
  if (channel === 'mcp') await lovableMcpDeploy(projectId)
  else await publishLovableProject(projectId)
  const publishes = s.publishes + 1
  return { ...s, state: 'published', projectId, publishes, lastPublishAt: now, nextAt: now + 3 * MINUTE, detail: `Published in Lovable${publishes > 1 ? ` (${publishes} times)` : ''}; checking ${s.domain}.` }
}

/** One step for a site redirect that isn't finished. Never throws: a failure says so and looks again later. */
export async function stepSiteRedirect(s: SiteRedirect, clientId: string, now = Date.now()): Promise<SiteRedirect> {
  try {
    if (s.state === 'merged') {
      const repo = s.repo!
      const branch = s.branch || 'main'
      // A person may have published already.
      const seen = await lookAt(s.domain)
      if (liveAsExpected(s.action, seen)) return { ...s, state: 'live', lastSeen: seenText(seen), nextAt: null, detail: 'Live.' }
      const channel = await lovableChannel()
      const projectId = channel ? (s.projectId ?? (await projectFor(repo, branch, clientId))) : null
      if (!channel || !projectId) {
        const why = !channel ? 'The Hub isn’t signed in to Lovable (SEO → Setup → Connect Lovable)' : 'The Hub can’t tell which Lovable project this site is'
        return { ...s, state: 'published', publishes: SITE_MAX_PUBLISHES, lastPublishAt: now, nextAt: now + 5 * MINUTE, lastSeen: seenText(seen), detail: `In the code. ${why}, so click Publish in the site’s Lovable project; the Hub checks ${s.domain} on its own.` }
      }
      const info = await lovableProjectInfo(projectId)
      if (!(await lovableHasMerge(repo, s.mergeSha!, info?.latestCommitSha ?? null))) {
        const waited = now - (s.mergedAt ?? now)
        if (waited > SYNC_GIVE_UP_MS) {
          return { ...s, projectId, state: 'needs_person', nextAt: null, lastSeen: seenText(seen), detail: 'In the code, but Lovable hasn’t picked it up from GitHub after an hour. Open the project in Lovable once (that makes it sync), then click Publish.' }
        }
        let nudged = s.nudged
        if (!nudged && waited >= NUDGE_AFTER_MS) {
          await pushEmptyCommit(repo, branch, 'Sync to Lovable').catch((err) => console.warn(`[churn-site] ${s.domain}: nudge failed: ${message(err)}`))
          nudged = true
        }
        return { ...s, projectId, nudged, nextAt: now + 2 * MINUTE, detail: 'In the code; waiting for Lovable to pick it up from GitHub, then publishing.' }
      }
      return await publish(s, projectId, channel, now)
    }
    if (s.state === 'published') {
      const seen = await lookAt(s.domain)
      if (liveAsExpected(s.action, seen)) return { ...s, state: 'live', lastSeen: seenText(seen), nextAt: null, detail: 'Live.' }
      const since = now - (s.lastPublishAt ?? now)
      if (since < PUBLISH_SETTLE_MS) return { ...s, lastSeen: seenText(seen), nextAt: now + 2 * MINUTE }
      if (s.publishes < SITE_MAX_PUBLISHES) {
        const channel = await lovableChannel()
        if (channel && s.projectId) return { ...(await publish(s, s.projectId, channel, now)), lastSeen: seenText(seen) }
      }
      if (since < MANUAL_WATCH_MS && s.publishes >= SITE_MAX_PUBLISHES && /click Publish/.test(s.detail)) return { ...s, lastSeen: seenText(seen), nextAt: now + 10 * MINUTE }
      return {
        ...s,
        state: 'needs_person',
        nextAt: null,
        lastSeen: seenText(seen),
        detail: `In the code${s.prUrl ? ` (${s.prUrl})` : ''} and published, but ${s.domain} still answers ${seenText(seen)}. Open the project in Lovable: if it shows a build error, ask Lovable to fix it, then click Publish.`,
      }
    }
    return s
  } catch (err) {
    const text = message(err).slice(0, 300)
    // Two hours of failures (Lovable refusing the publish, say): a person finishes it.
    if (now - (s.mergedAt ?? now) > 2 * 60 * MINUTE) {
      return { ...s, state: 'needs_person', nextAt: null, detail: `In the code${s.prUrl ? ` (${s.prUrl})` : ''}, but the Hub couldn’t publish it: ${text}. Click Publish in the site’s Lovable project (or reconnect Lovable on SEO → Setup).` }
    }
    return { ...s, nextAt: now + 5 * MINUTE, detail: `${s.detail.replace(/ \(last try: .*\)$/, '')} (last try: ${text})` }
  }
}

const g = globalThis as unknown as { __churnSiteAt?: number; __churnSiteBusy?: boolean }

/** Scheduler hook: every minute, move on every site redirect that's due. Production only. */
export async function maybeRunChurnSites(now = Date.now()): Promise<number | null> {
  if (process.env.NODE_ENV !== 'production') return null
  if (g.__churnSiteBusy || (g.__churnSiteAt && now - g.__churnSiteAt < MINUTE)) return null
  g.__churnSiteAt = now
  g.__churnSiteBusy = true
  try {
    const rows = await prisma.clientChurnLog.findMany({
      where: { status: 'done', finishedAt: { gte: new Date(now - 3 * 24 * 60 * MINUTE) } },
      select: { id: true, clientId: true, log: true },
    })
    let stepped = 0
    for (const row of rows) {
      const site = (row.log as ChurnLog | UnchurnLog | null)?.site
      if (!site || (site.state !== 'merged' && site.state !== 'published') || (site.nextAt ?? 0) > now) continue
      const next = await stepSiteRedirect(site, row.clientId, now)
      // Saved on the row as it is now (only `site` and a step change), so nothing else in the log is lost.
      const fresh = await prisma.clientChurnLog.findUnique({ where: { id: row.id }, select: { status: true, log: true } })
      if (!fresh || fresh.status !== 'done') continue
      const log = fresh.log as ChurnLog | UnchurnLog
      if (next.state !== site.state) log.steps.push({ at: new Date(now).toISOString(), ok: next.state !== 'needs_person', what: siteLine(next) })
      log.site = next
      await prisma.clientChurnLog.update({ where: { id: row.id }, data: { log: log as unknown as Prisma.InputJsonValue } })
      if (next.state !== site.state) console.log(`[churn-site] ${site.domain} (${site.action}): ${site.state} → ${next.state}. ${next.detail}`)
      stepped++
    }
    return stepped
  } catch (err) {
    console.warn(`[churn-site] sweep failed: ${message(err)}`)
    return null
  } finally {
    g.__churnSiteBusy = false
  }
}
