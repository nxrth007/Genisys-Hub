import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Publishing a client site after a merge (src/lib/seo/merge-publish-plan.ts).
// The Lovable call stays in lovable-mcp.ts / lovable.ts; these tests cover
// the rules around it: one publish per commit, the hour Lovable is given,
// the webhook, and where the routes are wired.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = (rel) => readFileSync(join(root, rel), 'utf8')

function loadTs(rel) {
  const abs = join(root, rel)
  const { outputText } = ts.transpileModule(source(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  const localRequire = createRequire(pathToFileURL(abs))
  const req = (id) => (id.startsWith('.') || id.startsWith('@/') ? loadTs(id) : localRequire(id))
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs('src/lib/seo/merge-publish-plan.ts')

const SHA = 'a'.repeat(40)
const SHA2 = 'b'.repeat(40)
const HOUR = 60 * 60_000
const repo = 'nxrth007/tevita-home-quote-hub'

function mergedPr(over = {}) {
  return {
    action: 'closed',
    repository: { full_name: repo, default_branch: 'main' },
    pull_request: {
      number: 12,
      merged: true,
      merge_commit_sha: SHA,
      base: { ref: 'main' },
      ...over,
    },
  }
}

test('a repo name and a GitHub URL both name the repo', () => {
  assert.equal(plan.parseRepoFullName('nxrth007/carrington-construction'), 'nxrth007/carrington-construction')
  assert.equal(plan.parseRepoFullName('https://github.com/nxrth007/jakes-home-care-compass/pull/4'), 'nxrth007/jakes-home-care-compass')
  assert.equal(plan.parseRepoFullName('nxrth007/tevita-home-quote-hub.git'), 'nxrth007/tevita-home-quote-hub')
  assert.equal(plan.parseRepoFullName('not a repo'), null)
  assert.equal(plan.isClientSiteRepo('nxrth007/tevita-home-quote-hub'), true)
  assert.equal(plan.isClientSiteRepo('nxrth007/genisys-hub'), false)
  assert.equal(plan.isClientSiteRepo('other/tevita-home-quote-hub'), false)
})

test('a merged pull request into the default branch is a publish; a close, another branch, or the Hub repo is not', () => {
  const hit = plan.parseGithubDelivery('pull_request', mergedPr())
  assert.equal(hit.kind, 'merge')
  assert.equal(hit.repoFullName, repo)
  assert.equal(hit.commitSha, SHA)
  assert.equal(hit.baseRef, 'main')
  assert.equal(hit.prNumber, 12)

  assert.equal(plan.parseGithubDelivery('pull_request', mergedPr({ merged: false })).reason, 'closed without merging')
  assert.equal(plan.parseGithubDelivery('pull_request', { ...mergedPr(), action: 'opened' }).reason, 'pull request not closed')
  const otherBase = mergedPr()
  otherBase.pull_request.base = { ref: 'develop' }
  assert.match(plan.parseGithubDelivery('pull_request', otherBase).reason, /not main/)
  const hub = mergedPr()
  hub.repository.full_name = 'nxrth007/genisys-hub'
  assert.equal(plan.parseGithubDelivery('pull_request', hub).reason, 'not a client site repo')
  assert.equal(plan.parseGithubDelivery('ping', {}).kind, 'ping')
  assert.equal(plan.parseGithubDelivery('issues', { repository: { full_name: repo, default_branch: 'main' } }).reason, 'event not used')
})

test('a push to the default branch publishes its head, and a nudge or a deleted branch does not', () => {
  const push = {
    ref: 'refs/heads/main',
    after: SHA,
    repository: { full_name: repo, default_branch: 'main' },
    head_commit: { message: 'Add the quote form (#12)' },
  }
  const hit = plan.parseGithubDelivery('push', push)
  assert.equal(hit.kind, 'merge')
  assert.equal(hit.commitSha, SHA)
  assert.equal(hit.prNumber, null)

  assert.equal(plan.parseGithubDelivery('push', { ...push, ref: 'refs/heads/lovable-sync' }).reason, 'push to lovable-sync, not main')
  assert.equal(plan.parseGithubDelivery('push', { ...push, after: '0'.repeat(40) }).reason, 'branch deleted')
  assert.equal(plan.parseGithubDelivery('push', { ...push, head_commit: { message: 'Sync to Lovable\n\n' } }).reason, 'sync nudge')
  assert.equal(plan.normalizeSha(SHA.toUpperCase()), SHA)
  assert.equal(plan.normalizeSha(SHA.slice(0, 7)), null)
})

test('the webhook signature is the GitHub sha256 hmac of the raw body', () => {
  const body = '{"zen":"keep it simple"}'
  const secret = 'whsec-test'
  const header = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
  assert.deepEqual(plan.verifyGithubSignature(secret, header, body), { ok: true })
  assert.equal(plan.verifyGithubSignature(secret, header, body + ' ').ok, false)
  assert.equal(plan.verifyGithubSignature('', header, body).reason, 'no secret')
  assert.equal(plan.verifyGithubSignature(secret, null, body).reason, 'missing signature')
  assert.equal(plan.verifyGithubSignature(secret, 'sha256=abcd', body).reason, 'bad signature')
})

test('one publish per commit: a success is not published again, a failure can be retried by hand or by the engine', () => {
  const fresh = (over) => ({ status: 'published', source: 'webhook', attempts: 1, updatedAtMs: 1000, ...over })
  assert.equal(plan.reserveDecision(null, { source: 'webhook', retry: false }).proceed, true)
  assert.equal(plan.reserveDecision(fresh(), { source: 'poll', retry: false }).reason, 'already published')
  assert.equal(plan.reserveDecision(fresh(), { source: 'api', retry: true }).reason, 'already published')
  assert.equal(plan.reserveDecision(fresh({ source: 'seo', attempts: 1 }), { source: 'seo', retry: true }).reason, 'retry')
  assert.equal(plan.reserveDecision(fresh({ source: 'seo', attempts: 4 }), { source: 'seo', retry: true }).reason, 'already published')
  assert.equal(plan.reserveDecision(fresh({ status: 'deploying', updatedAtMs: 1000 }), { source: 'poll', retry: false }).reason, 'a publish is in progress')
  assert.equal(plan.reserveDecision(fresh({ status: 'deploying', updatedAtMs: plan.DEPLOY_STALE_MS }), { source: 'poll', retry: false }).reason, 'reclaimed a stalled publish')
  assert.equal(plan.reserveDecision(fresh({ status: 'waiting' }), { source: 'poll', retry: false }).proceed, true)
  assert.equal(plan.reserveDecision(fresh({ status: 'unmapped' }), { source: 'poll', retry: false }).reason, 'no Lovable project id')
  assert.equal(plan.reserveDecision(fresh({ status: 'unmapped' }), { source: 'api', retry: false }).proceed, true)
  assert.equal(plan.reserveDecision(fresh({ status: 'failed', source: 'poll' }), { source: 'poll', retry: false }).reason, 'last publish failed')
  assert.equal(plan.reserveDecision(fresh({ status: 'failed', source: 'poll' }), { source: 'api', retry: true }).reason, 'retry after a failed publish')
  assert.equal(plan.reserveDecision(fresh({ status: 'failed', source: 'webhook' }), { source: 'seo', retry: false }).proceed, true)
})

test('Lovable is given an hour, nudged once, and an OAuth refusal is kept word for word', () => {
  const base = { status: 'waiting', deployingForMs: 0, hasProjectId: true, channel: 'mcp', nudged: false, repo, siteName: 'Tevita' }
  assert.equal(plan.decideAdvance({ ...base, ageMs: 1000, synced: false }).action, 'leave')
  assert.equal(plan.decideAdvance({ ...base, ageMs: plan.NUDGE_AFTER_MS, synced: false }).action, 'nudge')
  assert.equal(plan.decideAdvance({ ...base, ageMs: plan.NUDGE_AFTER_MS, synced: false, nudged: true }).action, 'leave')
  assert.equal(plan.decideAdvance({ ...base, ageMs: HOUR, synced: false }).action, 'fail')
  assert.match(plan.decideAdvance({ ...base, ageMs: HOUR, synced: false }).error, /hasn’t picked up the merge from GitHub after an hour/)
  assert.equal(plan.decideAdvance({ ...base, ageMs: 1000, synced: true }).action, 'publish')
  assert.equal(plan.decideAdvance({ ...base, ageMs: 1000, synced: null }).action, 'leave')
  assert.match(plan.decideAdvance({ ...base, ageMs: HOUR, synced: null, channel: null }).error, /isn’t connected/)

  const missing = plan.decideAdvance({ ...base, hasProjectId: false, ageMs: 1000, synced: null, status: 'waiting' })
  assert.equal(missing.action, 'unmapped')
  assert.match(missing.error, new RegExp(repo))
  assert.match(missing.error, /No Lovable project id/)
  assert.equal(plan.decideAdvance({ ...base, hasProjectId: false, ageMs: 1000, synced: null, status: 'unmapped' }).action, 'leave')

  const said = 'The original OAuth grant no longer authorizes this publish.'
  const described = plan.describePublishError(`Lovable won’t publish with the Hub’s sign-in anymore (it said “${said}”, deployment d1). Reconnect Lovable`, true)
  assert.equal(described.reconnect, true)
  assert.match(described.message, /The original OAuth grant no longer authorizes this publish\./)
  const bare = plan.describePublishError(said, false)
  assert.equal(bare.reconnect, true)
  assert.match(bare.message, new RegExp(said))
  assert.match(bare.message, /Reconnect Lovable on the SEO page/)
  assert.equal(plan.shouldRetryPublish(1, false), true)
  assert.equal(plan.shouldRetryPublish(1, true), false)
  assert.equal(plan.shouldRetryPublish(plan.MAX_AUTO_ATTEMPTS, false), false)
})

test('the newest waiting commit is the one published, and older waiting commits are covered by it', () => {
  const now = 1_000_000
  const rows = [
    { siteId: 's1', commitSha: SHA, status: 'waiting', createdAtMs: 10, updatedAtMs: 10 },
    { siteId: 's1', commitSha: SHA2, status: 'waiting', createdAtMs: 20, updatedAtMs: 20 },
    { siteId: 's1', commitSha: 'c'.repeat(40), status: 'deploying', createdAtMs: 30, updatedAtMs: now },
    { siteId: 's2', commitSha: SHA, status: 'published', createdAtMs: 40, updatedAtMs: 40 },
  ]
  const picked = plan.newestPendingPerSite(rows, now)
  assert.deepEqual(picked.map((r) => r.commitSha), [SHA2])
  assert.deepEqual(plan.olderWaitingShas(rows, SHA2, 20), [SHA])

  const stalled = plan.newestPendingPerSite(
    [{ siteId: 's1', commitSha: SHA, status: 'deploying', createdAtMs: 10, updatedAtMs: now - plan.DEPLOY_STALE_MS }],
    now,
  )
  assert.equal(stalled.length, 1)
})

test('the first poll only looks back a short way, and the HTTP status matches the result', () => {
  const now = Date.parse('2026-12-07T12:00:00Z')
  assert.equal(plan.discoveryCursor(null, now), now - plan.CATCH_UP_MS)
  assert.equal(plan.discoveryCursor('2026-12-07T11:00:00Z', now), Date.parse('2026-12-07T11:00:00Z'))
  assert.equal(plan.httpStatusForResults([{ status: 'published' }]), 200)
  assert.equal(plan.httpStatusForResults([{ status: 'waiting' }]), 202)
  assert.equal(plan.httpStatusForResults([{ status: 'unmapped' }]), 422)
  assert.equal(plan.httpStatusForResults([{ status: 'failed' }]), 502)
  assert.equal(plan.httpStatusForResults([]), 404)
  assert.equal(plan.branchMatches(null, 'main', 'main'), true)
  assert.equal(plan.branchMatches('main', 'develop', 'main'), false)
})

test('the publish routes, the webhook, the scheduler, and the merge check are wired to the same record', () => {
  const api = source('src/app/api/client-sites/publish/route.ts')
  assert.match(api, /export async function GET/)
  assert.match(api, /export async function POST/)
  assert.match(api, /requireStaff\(\)/)
  assert.match(api, /readPublishStatus/)
  assert.match(api, /requestPublish/)
  assert.doesNotMatch(source('src/middleware.ts').match(/const PUBLIC_PATHS = \[([\s\S]*?)\n\]/)[1], /client-sites\/publish/)

  const hook = source('src/app/api/webhooks/github/route.ts')
  assert.match(hook, /acceptGithubWebhook/)
  assert.match(hook, /x-hub-signature-256/)
  assert.match(hook, /x-github-event/)
  assert.match(source('src/middleware.ts'), /'\/api\/webhooks\/github'/)

  assert.match(source('src/lib/scheduler.ts'), /maybePublishClientMerges/)
  assert.match(source('src/lib/seo/merge-publish.ts'), /lovableMcpDeploy/)
  assert.match(source('src/lib/seo/merge-publish.ts'), /publishLovableProject/)
  assert.match(source('src/lib/seo/merge-publish.ts'), /lovableHasMerge/)
  assert.match(source('src/lib/seo/github.ts'), /export async function listMergedPullRequests/)

  const pipeline = source('src/lib/seo/pipeline.ts')
  assert.ok(pipeline.indexOf('reservePublish') < pipeline.indexOf('return lovableMcpDeploy'), 'the SEO engine claims the commit before it publishes')
  assert.match(pipeline, /claimSeoPublish\([\s\S]*publishLovableProject/)
  const guard = source('src/lib/seo/domain-guard.ts')
  assert.ok(guard.indexOf('reservePublish') < guard.indexOf('lovableMcpDeploy(projectId)'))

  const merges = source('src/app/api/pending-builds/merges/route.ts')
  assert.match(merges, /enqueueMergePublish\(/)
  assert.match(merges, /state\.mergeCommitSha/)
  assert.match(merges, /source: 'merge-check'/)
})
