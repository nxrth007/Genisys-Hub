import { createHmac, timingSafeEqual } from 'node:crypto'

/**
 * Rules for publishing a client site in Lovable after a merge to its default
 * branch (src/lib/seo/merge-publish.ts). Pure: no database, no Lovable, no
 * GitHub. The publish call itself stays in lovable-mcp.ts / lovable.ts.
 *
 * One row per site and commit. A second delivery of the same merge does not
 * publish again. Lovable is given about an hour to pull the commit (the same
 * window the SEO engine uses) and is nudged once, the way a missed GitHub
 * webhook is nudged elsewhere.
 */

/** How long Lovable is given to pull a merge before the publish is recorded as failed. */
export const SYNC_GIVE_UP_MS = 60 * 60_000
/** One empty commit after this long, so GitHub notifies Lovable again. */
export const NUDGE_AFTER_MS = 15 * 60_000
/** A deploy that never reported back can be claimed again after this. */
export const DEPLOY_STALE_MS = 10 * 60_000
/** SEO and the domain guard republish a few times when the live site lags. Auto-publish does not. */
export const MAX_SOURCE_RETRIES = 4
/** Automatic retries of a blip (not an OAuth refusal) before the row is failed. */
export const MAX_AUTO_ATTEMPTS = 3
/** First look-back when a repo has never been polled, so a deploy doesn't republish history. */
export const CATCH_UP_MS = 20 * 60_000
/** Poll GitHub for newly merged pull requests on this cadence. */
export const DISCOVER_EVERY_MS = 3 * 60_000

/** The commit the Lovable nudge pushes. A push of it is not a second publish. */
export const SYNC_NUDGE_MESSAGE = 'Sync to Lovable'

const CLIENT_OWNER = 'nxrth007'
/** Keep in step with INTERNAL_REPOS in src/lib/seo/github.ts. */
const INTERNAL_REPOS = new Set(['nxrth007/genisys-hub'])

const ZERO_SHA = '0000000000000000000000000000000000000000'

export type PublishStatus = 'waiting' | 'deploying' | 'published' | 'failed' | 'unmapped' | 'none'

export type PublishSource = 'seo' | 'domain-guard' | 'poll' | 'webhook' | 'merge-check' | 'api'

const PUBLISH_SOURCES: readonly PublishSource[] = ['seo', 'domain-guard', 'poll', 'webhook', 'merge-check', 'api']

export function asPublishSource(source: string): PublishSource {
  return (PUBLISH_SOURCES as readonly string[]).includes(source) ? (source as PublishSource) : 'poll'
}

export function normalizeSha(sha: string | null | undefined): string | null {
  const s = sha?.trim().toLowerCase() ?? ''
  return /^[0-9a-f]{40}$/.test(s) ? s : null
}

/** `owner/repo`, or a github.com URL to one. Null when it isn't a repo name. */
export function parseRepoFullName(input: string | null | undefined): string | null {
  const raw = input?.trim() ?? ''
  if (!raw) return null
  const fromUrl = /github\.com\/([A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100})(?:\/|$|\?|#)/i.exec(raw)?.[1]
  const name = (fromUrl ?? raw).replace(/\.git$/i, '')
  return /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})\/[A-Za-z0-9._-]{1,100}$/.test(name) ? name : null
}

/** Client site repos owned by nxrth007, not the Hub's own repo. */
export function isClientSiteRepo(fullName: string): boolean {
  const name = parseRepoFullName(fullName)
  if (!name) return false
  const owner = name.slice(0, name.indexOf('/')).toLowerCase()
  return owner === CLIENT_OWNER && !INTERNAL_REPOS.has(name.toLowerCase())
}

export function isSyncNudgeMessage(message: string | null | undefined): boolean {
  const first = message?.split('\n', 1)[0]?.trim() ?? ''
  return first === SYNC_NUDGE_MESSAGE
}

/** The site's tracked branch, else the repo's default, else main. */
export function branchMatches(siteBranch: string | null | undefined, baseRef: string, repoDefault: string | null | undefined): boolean {
  const tracked = (siteBranch?.trim() || repoDefault?.trim() || 'main').toLowerCase()
  return tracked === baseRef.trim().toLowerCase()
}

export function unmappedMessage(repo: string, siteName: string): string {
  return `No Lovable project id is mapped for ${repo} (${siteName}). Paste the project’s link in the site’s Settings. Nothing was published.`
}

export const SYNC_GAVE_UP = 'Lovable hasn’t picked up the merge from GitHub after an hour.'
export const NOT_CONNECTED = 'Lovable isn’t connected. Reconnect Lovable on the SEO page (Setup → Reconnect).'
export const RECONNECT_HINT = 'Reconnect Lovable on the SEO page (Setup → Reconnect).'

/**
 * Keep Lovable's own words (including "The original OAuth grant no longer
 * authorizes this publish.") and say how to fix a sign-in refusal.
 */
export function describePublishError(message: string, reconnectFlag = false): { message: string; reconnect: boolean } {
  const text = message.trim() || 'Lovable didn’t publish.'
  const reconnect = reconnectFlag || /oauth grant/i.test(text)
  if (!reconnect) return { message: text, reconnect: false }
  if (/reconnect lovable/i.test(text)) return { message: text, reconnect: true }
  return { message: `${text} ${RECONNECT_HINT}`, reconnect: true }
}

/** A blip can be tried again. A sign-in Lovable refused will fail the same way until someone reconnects. */
export function shouldRetryPublish(attempts: number, reconnect: boolean): boolean {
  return !reconnect && attempts < MAX_AUTO_ATTEMPTS
}

export function discoveryCursor(stored: string | null, now: number): number {
  if (!stored) return now - CATCH_UP_MS
  const n = Date.parse(stored)
  return Number.isFinite(n) ? n : now - CATCH_UP_MS
}

export function verifyGithubSignature(
  secret: string,
  header: string | null,
  body: string,
): { ok: true } | { ok: false; reason: string } {
  if (!secret) return { ok: false, reason: 'no secret' }
  if (!header?.trim()) return { ok: false, reason: 'missing signature' }
  const hex = /^sha256=([0-9a-f]{64})$/i.exec(header.trim())?.[1]
  if (!hex) return { ok: false, reason: 'bad signature' }
  const expected = createHmac('sha256', secret).update(body).digest()
  const got = Buffer.from(hex, 'hex')
  if (got.length !== expected.length || !timingSafeEqual(got, expected)) return { ok: false, reason: 'bad signature' }
  return { ok: true }
}

export type GithubDelivery =
  | { kind: 'ping' }
  | { kind: 'ignore'; reason: string }
  | {
      kind: 'merge'
      repoFullName: string
      commitSha: string
      baseRef: string
      prNumber: number | null
      repoDefaultBranch: string | null
    }

function asRecord(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/**
 * A GitHub `pull_request` (closed and merged into the default branch) or a
 * `push` of a commit onto that branch. Anything else is ignored, including
 * the empty "Sync to Lovable" nudge and the Hub's own repo.
 */
export function parseGithubDelivery(event: string | null, payload: unknown): GithubDelivery {
  const name = event?.trim().toLowerCase() ?? ''
  if (name === 'ping') return { kind: 'ping' }
  const body = asRecord(payload)
  if (!body) return { kind: 'ignore', reason: 'no payload' }
  const repo = asRecord(body.repository)
  const fullName = parseRepoFullName(str(repo?.full_name))
  if (!fullName) return { kind: 'ignore', reason: 'no repository' }
  if (!isClientSiteRepo(fullName)) return { kind: 'ignore', reason: 'not a client site repo' }
  const repoDefault = str(repo?.default_branch)

  if (name === 'pull_request') {
    const action = str(body.action)
    const pr = asRecord(body.pull_request)
    if (action !== 'closed') return { kind: 'ignore', reason: 'pull request not closed' }
    if (pr?.merged !== true) return { kind: 'ignore', reason: 'closed without merging' }
    const base = asRecord(pr.base)
    const baseRef = str(base?.ref)
    const sha = normalizeSha(str(pr.merge_commit_sha))
    if (!baseRef || !sha) return { kind: 'ignore', reason: 'merged pull request had no commit on the base branch' }
    if (repoDefault && !branchMatches(repoDefault, baseRef, repoDefault)) return { kind: 'ignore', reason: `merged into ${baseRef}, not ${repoDefault}` }
    const number = typeof pr.number === 'number' && Number.isInteger(pr.number) ? pr.number : null
    return { kind: 'merge', repoFullName: fullName, commitSha: sha, baseRef, prNumber: number, repoDefaultBranch: repoDefault }
  }

  if (name === 'push') {
    const ref = str(body.ref)
    const branch = ref?.startsWith('refs/heads/') ? ref.slice('refs/heads/'.length) : null
    if (!branch) return { kind: 'ignore', reason: 'not a branch push' }
    if (repoDefault && branch !== repoDefault) return { kind: 'ignore', reason: `push to ${branch}, not ${repoDefault}` }
    const sha = normalizeSha(str(body.after))
    if (!sha || sha === ZERO_SHA) return { kind: 'ignore', reason: 'branch deleted' }
    const head = asRecord(body.head_commit)
    if (isSyncNudgeMessage(str(head?.message))) return { kind: 'ignore', reason: 'sync nudge' }
    return { kind: 'merge', repoFullName: fullName, commitSha: sha, baseRef: branch, prNumber: null, repoDefaultBranch: repoDefault }
  }

  return { kind: 'ignore', reason: 'event not used' }
}

export type ReserveExisting = { status: string; source: string; attempts: number; updatedAtMs: number } | null

/**
 * Whether this caller may be the one to call Lovable. `proceed` is false when
 * this commit was already published or another caller holds the claim.
 * SEO and the domain guard may republish their own commit a few times; a
 * poll, webhook, or API call does not republish a success.
 */
export function reserveDecision(
  existing: ReserveExisting,
  req: { source: PublishSource; retry: boolean },
): { proceed: boolean; reason: string; keepSource: boolean } {
  if (!existing) return { proceed: true, reason: 'claimed', keepSource: false }
  const stale = existing.status === 'deploying' && existing.updatedAtMs >= DEPLOY_STALE_MS
  if (existing.status === 'published') {
    const ownRetry = req.retry && (req.source === 'seo' || req.source === 'domain-guard') && existing.source === req.source && existing.attempts < MAX_SOURCE_RETRIES
    if (ownRetry) return { proceed: true, reason: 'retry', keepSource: true }
    return { proceed: false, reason: 'already published', keepSource: true }
  }
  if (existing.status === 'deploying' && !stale) return { proceed: false, reason: 'a publish is in progress', keepSource: true }
  if (stale) return { proceed: true, reason: 'reclaimed a stalled publish', keepSource: true }
  if (existing.status === 'waiting') return { proceed: true, reason: 'claimed', keepSource: false }
  if (existing.status === 'unmapped') {
    if (req.retry || req.source === 'api') return { proceed: true, reason: 'project id set; publishing', keepSource: false }
    return { proceed: false, reason: 'no Lovable project id', keepSource: true }
  }
  if (existing.status === 'failed') {
    if (req.retry || req.source === 'seo' || req.source === 'domain-guard') {
      return { proceed: true, reason: 'retry after a failed publish', keepSource: existing.source === req.source }
    }
    return { proceed: false, reason: 'last publish failed', keepSource: true }
  }
  return { proceed: false, reason: `status ${existing.status}`, keepSource: true }
}

export type AdvanceAction =
  | { action: 'leave' }
  | { action: 'unmapped'; error: string }
  | { action: 'fail'; error: string }
  | { action: 'nudge' }
  | { action: 'publish' }

/**
 * What to do with one commit that is still waiting. `synced` is null when
 * Lovable couldn't be asked. Publishing happens only once Lovable's latest
 * commit is this merge (or has it as an ancestor).
 */
export function decideAdvance(o: {
  status: string
  ageMs: number
  deployingForMs: number
  hasProjectId: boolean
  channel: 'api' | 'mcp' | null
  synced: boolean | null
  nudged: boolean
  repo: string
  siteName: string
}): AdvanceAction {
  if (o.status === 'published' || o.status === 'failed') return { action: 'leave' }
  if (o.status === 'deploying' && o.deployingForMs < DEPLOY_STALE_MS) return { action: 'leave' }
  if (!o.hasProjectId) {
    // Already recorded: don't log it again on every pass.
    if (o.status === 'unmapped') return { action: 'leave' }
    return { action: 'unmapped', error: unmappedMessage(o.repo, o.siteName) }
  }
  if (o.status === 'unmapped' && o.ageMs >= SYNC_GIVE_UP_MS) return { action: 'leave' }
  if (!o.channel) {
    if (o.ageMs >= SYNC_GIVE_UP_MS) return { action: 'fail', error: NOT_CONNECTED }
    return { action: 'leave' }
  }
  if (o.synced === false) {
    if (o.ageMs >= SYNC_GIVE_UP_MS) return { action: 'fail', error: SYNC_GAVE_UP }
    if (!o.nudged && o.ageMs >= NUDGE_AFTER_MS) return { action: 'nudge' }
    return { action: 'leave' }
  }
  if (o.synced === true) return { action: 'publish' }
  if (o.ageMs >= SYNC_GIVE_UP_MS) return { action: 'fail', error: 'Couldn’t tell whether Lovable had the merge after an hour.' }
  return { action: 'leave' }
}

/** The newest waiting (or stalled) commit per site. Older ones ride along once that publish lands. */
export function newestPendingPerSite<T extends { siteId: string; status: string; createdAtMs: number; updatedAtMs: number }>(rows: T[], now: number): T[] {
  const best = new Map<string, T>()
  for (const row of rows) {
    const pending = row.status === 'waiting' || row.status === 'unmapped' || (row.status === 'deploying' && now - row.updatedAtMs >= DEPLOY_STALE_MS)
    if (!pending) continue
    const cur = best.get(row.siteId)
    if (!cur || row.createdAtMs > cur.createdAtMs) best.set(row.siteId, row)
  }
  return [...best.values()]
}

/** Waiting commits for this site that are older than the one just published. */
export function olderWaitingShas(rows: { commitSha: string; status: string; createdAtMs: number }[], publishedSha: string, publishedCreatedAtMs: number): string[] {
  return rows.filter((r) => r.status === 'waiting' && r.commitSha !== publishedSha && r.createdAtMs < publishedCreatedAtMs).map((r) => r.commitSha)
}

export type PublishResultBody = {
  siteId: string
  siteName: string
  commitSha: string | null
  lovableProjectId: string | null
  status: PublishStatus
  publishedAt: string | null
  error: string | null
  source: string | null
  prNumber: number | null
  attempts: number
}

export type PublishResponseBody = {
  ok: boolean
  repo: string | null
  results: PublishResultBody[]
}

export function resultOk(status: PublishStatus): boolean {
  return status === 'published' || status === 'waiting' || status === 'deploying' || status === 'none'
}

/** POST status. GET stays 200 when the site exists; the body carries failed and unmapped. */
export function httpStatusForResults(results: { status: PublishStatus }[]): number {
  if (results.length === 0) return 404
  if (results.some((r) => r.status === 'unmapped')) return 422
  if (results.some((r) => r.status === 'failed')) return 502
  if (results.some((r) => r.status === 'waiting' || r.status === 'deploying')) return 202
  return 200
}
