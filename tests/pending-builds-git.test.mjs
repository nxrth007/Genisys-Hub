import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// The Hub's GitHub part of pending builds (src/lib/pending-builds-git-plan.ts, docs/pending-builds/README.md →
// The Hub's GitHub part): Claude's build worker has no GitHub access, so the Hub hands it a site's files and
// commits its change for a pull request, with the Vault's GitHub token. The repo is the entry's, the branch
// is the ticket's, and nothing merges, closes or deletes. GitHub is faked here: nothing leaves this machine.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = (rel) => readFileSync(join(root, rel), 'utf8')

/** A module transpiled to CommonJS, with its imports answered from `deps` (anything else fails loudly). */
function load(rel, deps = {}) {
  const { outputText } = ts.transpileModule(source(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const m = { exports: {} }
  const req = (spec) => {
    if (spec in deps) return deps[spec]
    throw new Error(`${rel} imports ${spec}, which this test doesn't provide`)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = load('src/lib/pending-builds-plan.ts')
const git = load('src/lib/pending-builds-git-plan.ts')
const gh = load('src/lib/seo/github.ts', {
  './secrets': {
    requireSecret: async () => {
      throw new Error('the tests set their own token')
    },
  },
})
gh.setGitHubTokenForTesting('test-token-not-a-real-one')

const NOW = new Date('2026-12-02T21:00:00Z')
const REPO = 'nxrth007/acme-roofing'
const B = 'a'.repeat(40) // the commit the worker built on
const T = 'b'.repeat(40) // its tree
const NEW_TREE = 'c'.repeat(40)
const C = 'd'.repeat(40) // the new commit
const BLOB = 'e'.repeat(40)
const b64 = (s) => Buffer.from(s).toString('base64')
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]).toString('base64')

// ---------------------------------------------------------------------------
// The rules
// ---------------------------------------------------------------------------

test('tickets read the same as the queue’s, and repo and PR links come apart into what GitHub needs', () => {
  for (const n of [1, 7, 42, 999, 1234]) assert.equal(git.ticketLabel(n), plan.formatTicket(n))
  assert.equal(git.repoFullName(plan.normalizeRepoUrl('nxrth007/acme-roofing')), REPO)
  assert.equal(git.repoFullName('https://github.com/nxrth007/acme-roofing.git/x'), null, 'only the stored form')
  for (const raw of ['nxrth007/acme-roofing', 'https://gitlab.com/a/b', '', null, undefined, 'https://github.com/nxrth007/..']) assert.equal(git.repoFullName(raw), null, String(raw))
  assert.deepEqual(git.pullRequestRef(plan.normalizePrUrl('github.com/nxrth007/acme-roofing/pull/12/files')), { fullName: REPO, number: 12 })
  assert.equal(git.pullRequestRef('https://github.com/nxrth007/acme-roofing/issues/12'), null)
  assert.equal(git.pullRequestRef(null), null)
  assert.equal(git.sameRepo('NXRTH007/Acme-Roofing', REPO), true)
})

test('a ticket’s branches are claude/pending-build-<n>, then -2, -3…, and GitHub’s side accepts exactly those', () => {
  assert.equal(git.buildBranch(7), 'claude/pending-build-7')
  assert.equal(git.buildBranch(7, 1), 'claude/pending-build-7')
  assert.equal(git.buildBranch(7, 2), 'claude/pending-build-7-2')
  for (const [name, yes] of [
    ['claude/pending-build-7', true],
    ['claude/pending-build-7-2', true],
    ['claude/pending-build-7-20', true],
    ['claude/pending-build-7-21', false],
    ['claude/pending-build-7-1', false],
    ['claude/pending-build-7-02', false],
    ['claude/pending-build-70', false],
    ['claude/pending-build-7-x', false],
    ['main', false],
  ]) assert.equal(git.isBuildBranch(name, 7), yes, name)

  const m = source('src/lib/seo/github.ts').match(/const BUILD_BRANCH_RE = (\/.+\/)\r?\n/)
  const re = new Function(`return ${m[1]}`)()
  for (const n of [1, 7, 123456789]) for (let k = 1; k <= git.MAX_BRANCH_ATTEMPTS; k++) assert.ok(re.test(git.buildBranch(n, k)), git.buildBranch(n, k))
  for (const name of ['main', 'master', 'claude/pending-build-0', 'claude/pending-build-7/x', 'claude/other', 'lovable-sync', 'claude/pending-build-7-100']) assert.ok(!re.test(name), name)
})

const pull = (number, state, merged = false) => ({ number, url: `https://github.com/${REPO}/pull/${number}`, state, merged, headRef: 'claude/pending-build-7', baseRef: 'main' })

test('each branch: add to its open PR, move past a merged or closed one, carry on with a PR-less branch, or start one', () => {
  assert.deepEqual(git.branchVerdict(false, []), { use: 'new' })
  assert.deepEqual(git.branchVerdict(true, []), { use: 'branch' }, 'an earlier run committed and stopped before the PR')
  assert.deepEqual(git.branchVerdict(true, [pull(3, 'closed', true), pull(5, 'open')]), { use: 'open_pr', pull: pull(5, 'open') })
  assert.deepEqual(git.branchVerdict(true, [pull(9, 'closed'), pull(3, 'closed', true)]), { use: 'next', done: [pull(3, 'closed', true), pull(9, 'closed')] }, 'Alex decided those: a fresh branch')
  assert.deepEqual(git.branchVerdict(false, [pull(3, 'closed', true)]).use, 'next', 'the branch was deleted after the merge')
})

test('only a claimed request is built, and only from a GitHub repo', () => {
  const row = { ticketNumber: 7, status: 'in_progress', repoUrl: `https://github.com/${REPO}` }
  assert.equal(git.buildRefusal(row), null)
  for (const status of ['pending', 'built', 'blocked', 'merged', 'canceled']) {
    const r = git.buildRefusal({ ...row, status })
    assert.equal(r.status, 409, status)
    assert.match(r.error, new RegExp(`^#007 is ${status}\\..*claim`), status)
  }
  assert.equal(git.buildRefusal({ ...row, repoUrl: 'not a repo' }).status, 400)
})

test('the repo answer says where to build, what to download, and whether it adds to an open PR', () => {
  const target = { repo: REPO, defaultBranch: 'main', branch: 'claude/pending-build-7-2', branchExists: false, headSha: B, pullRequest: null, earlier: [pull(3, 'closed', true)] }
  const v = git.repoView(7, target)
  assert.deepEqual(
    { ...v, note: undefined },
    {
      ticket: '#007',
      repo: REPO,
      defaultBranch: 'main',
      branch: 'claude/pending-build-7-2',
      branchExists: false,
      baseSha: B,
      pullRequest: null,
      earlierPullRequests: [{ url: `https://github.com/${REPO}/pull/3`, merged: true }],
      tarball: `/api/pending-builds/7/repo/tarball?sha=${B}`,
      changes: '/api/pending-builds/7/changes',
      note: undefined,
    },
  )
  assert.match(v.note, /A new branch, claude\/pending-build-7-2, from main/)
  assert.match(git.repoView(7, { ...target, branchExists: true, pullRequest: pull(5, 'open') }).note, /adds to the open pull request .*\/pull\/5/)
  assert.match(git.repoView(7, { ...target, branchExists: true }).note, /without a pull request/)
})

test('paths: inside the repo, never .git, .github or submodules', () => {
  for (const ok of ['src/App.tsx', 'index.html', '.gitignore', '.gitattributes', 'docs/.github/notes.md', 'public/img/logo 2.png', '.env.example']) assert.equal(git.pathRefusal(ok), null, ok)
  for (const [p, why] of [
    ['', /non-empty/],
    [42, /non-empty/],
    ['/etc/passwd', /inside the repo/],
    ['src\\App.tsx', /inside the repo/],
    ['a//b', /no empty/],
    ['./a', /no empty/],
    ['a/../b', /no empty/],
    ['.git/config', /\.git/],
    ['src/.git/hooks/pre-commit', /\.git/],
    ['.GIT/config', /\.git/],
    ['.git./x', /\.git/],
    ['git~1/config', /\.git/],
    ['.github/workflows/deploy.yml', /GitHub Actions/],
    ['.GitHub/dependabot.yml', /GitHub Actions/],
    ['.gitmodules', /submodules/],
    ['a\u0000b', /control characters/],
    ['x'.repeat(401), /400 characters/],
  ]) assert.match(git.pathRefusal(p), why, String(p).slice(0, 40))
})

test('base64 is read strictly, and its size known without decoding', () => {
  assert.equal(git.base64Bytes(''), 0)
  assert.equal(git.base64Bytes('YQ=='), 1)
  assert.equal(git.base64Bytes('YWI='), 2)
  assert.equal(git.base64Bytes('YWJj'), 3)
  assert.equal(git.base64Bytes(PNG), 12)
  for (const bad of ['YQ', 'Y Q==', 'YQ==\n', 'YQ=a', '****']) assert.equal(git.base64Bytes(bad), null, bad)
})

const change = (over = {}) => ({
  baseSha: B,
  title: 'Add a financing page',
  body: 'Adds /financing with the lender’s details.',
  files: [{ path: 'src/pages/Financing.tsx', content: b64('export default function Financing() {}\n') }],
  ...over,
})

test('a change: the commit it was made on, a title, the PR text, and the files, nothing else', () => {
  const ok = git.parseChanges(change({ baseSha: B.toUpperCase(), title: '  #007:  Add a   financing page ', deletes: ['src/old.tsx'] }))
  assert.equal(ok.ok, true)
  assert.deepEqual(ok.data, {
    baseSha: B,
    title: 'Add a financing page',
    message: '',
    body: 'Adds /financing with the lender’s details.',
    files: [{ path: 'src/pages/Financing.tsx', base64: b64('export default function Financing() {}\n'), bytes: 39 }],
    deletes: ['src/old.tsx'],
  })
  assert.equal(git.parseChanges(change({ title: '2026 pricing update' })).data.title, '2026 pricing update', 'a title that starts with a number keeps it')
  assert.equal(git.parseChanges(change({ files: [], deletes: ['src/old.tsx'] })).ok, true, 'a change can be only deletes')

  for (const [body, why] of [
    [null, /JSON object/],
    [[], /JSON object/],
    [change({ repo: 'nxrth007/other' }), /Unknown field: repo/],
    [change({ branch: 'main' }), /Unknown field: branch/],
    [change({ baseSha: 'abc1234' }), /baseSha must be the full commit id/],
    [change({ baseSha: undefined }), /baseSha/],
    [change({ title: ' ' }), /title is required/],
    [change({ title: '#007:' }), /title needs words/],
    [change({ title: 'x'.repeat(101) }), /longer than 100/],
    [change({ body: 7 }), /body must be text/],
    [change({ files: 'src/a.ts' }), /files must be a list/],
    [change({ deletes: 'src/a.ts' }), /deletes must be a list/],
    [change({ files: [] }), /Nothing to send/],
    [change({ files: [{ path: 'a.ts', content: b64('x'), mode: '100755' }] }), /Unknown file field: mode/],
    [change({ files: [{ path: 'a.ts', content: 'not base64!' }] }), /isn't base64/],
    [change({ files: [{ path: 'a.ts', content: b64('x') }, { path: 'a.ts', content: b64('y') }] }), /a\.ts is in the change twice/],
    [change({ files: [{ path: 'a.ts', content: b64('x') }], deletes: ['a.ts'] }), /written and deleted/],
    [change({ files: [{ path: '.github/workflows/ci.yml', content: b64('on: push') }] }), /GitHub Actions/],
    [change({ files: [], deletes: ['.git/config'] }), /\.git/],
    [change({ files: Array.from({ length: 101 }, (_, i) => ({ path: `f${i}.txt`, content: b64('x') })) }), /More than 100 files.*in parts/],
  ]) assert.match(git.parseChanges(body).error, why, JSON.stringify(body)?.slice(0, 80))
})

test('a change stays under what one request can carry: 5 MB a file, 5.5 MB in all, 8 MB as sent', () => {
  const bigFile = 'A'.repeat(Math.ceil((git.CHANGE_LIMITS.fileBytes + 1) / 3) * 4)
  assert.ok(git.base64Bytes(bigFile) > git.CHANGE_LIMITS.fileBytes)
  assert.match(git.parseChanges(change({ files: [{ path: 'big.bin', content: bigFile }] })).error, /bigger than 5 MB/)
  const three = 'A'.repeat((3_000_000 / 3) * 4)
  const two = git.parseChanges(change({ files: [{ path: 'a.bin', content: three }, { path: 'b.bin', content: three }] }))
  assert.match(two.error, /more than 5\.5 MB.*in parts/)
  assert.ok(git.CHANGE_LIMITS.bodyChars < 10 * 1024 * 1024, 'under the 10 MB Next.js lets through to a route')
  assert.ok((git.CHANGE_LIMITS.totalBytes * 4) / 3 < git.CHANGE_LIMITS.bodyChars, 'the most the files may add up to fits in one request')
})

test('the PR and the commit carry the ticket, and the PR says Alex decides', () => {
  assert.equal(git.prTitle(7, 'Add a financing page'), '#007: Add a financing page')
  assert.equal(git.commitMessage(7, 'Add a financing page', ''), '#007: Add a financing page')
  assert.equal(git.commitMessage(7, 'x', 'Add the page\n\nWith the lender.'), '#007: Add the page\n\nWith the lender.')
  assert.equal(git.commitMessage(7, 'x', '#007 Add the page'), '#007 Add the page')
  const body = git.prBody(7, 'Acme Roofing', 'Adds /financing.')
  assert.match(body, /^Adds \/financing\.\n\n---\nPending build #007 \(Acme Roofing\)\. Alex reviews and merges\./)
  assert.match(body, /nothing here merges or publishes by itself/)
  assert.equal(git.prBody(7, 'Acme Roofing', '  '), git.prFooter(7, 'Acme Roofing'))
})

const built = { status: 'built', prUrl: `https://github.com/${REPO}/pull/12`, merged: false, mergedAt: null, blockers: null, cancelReason: null }

test('recording merges: a merged PR becomes merged with GitHub’s time, a closed one asks Alex, an open one waits', () => {
  const merged = git.mergeOutcome({ state: 'closed', merged: true, mergedAt: '2026-12-02T20:00:00Z' }, built.prUrl)
  assert.deepEqual(merged, { kind: 'merged', patch: { merged: true, mergedAt: '2026-12-02T20:00:00Z' } })
  const m = plan.parseUpdate(merged.patch, built, NOW, { worker: true })
  assert.deepEqual([m.data.status, m.data.merged, m.data.mergedAt.toISOString()], ['merged', true, '2026-12-02T20:00:00.000Z'], 'it passes the worker’s own rules')
  assert.equal(plan.parseUpdate(git.mergeOutcome({ state: 'closed', merged: true, mergedAt: null }, built.prUrl).patch, built, NOW, { worker: true }).data.mergedAt, NOW)

  const closed = git.mergeOutcome({ state: 'closed', merged: false, mergedAt: null }, built.prUrl)
  assert.equal(closed.kind, 'closed')
  const c = plan.parseUpdate(closed.patch, built, NOW, { worker: true })
  assert.deepEqual([c.data.status, c.data.blockers], ['blocked', `The pull request ${built.prUrl} was closed without merging. Build it again, or cancel the request?`])

  assert.deepEqual(git.mergeOutcome({ state: 'open', merged: false, mergedAt: null }, built.prUrl), { kind: 'open' })
})

// ---------------------------------------------------------------------------
// Finding where a build goes (src/lib/pending-builds-server.ts), with GitHub stubbed
// ---------------------------------------------------------------------------

const MAIN = '1'.repeat(40)
class StubRefusal extends Error {}
class StubGitHubError extends Error {
  constructor(status, githubMessage = null) {
    super(`GitHub ${status}`)
    this.status = status
    this.githubMessage = githubMessage
  }
}

function server({ branches = {}, pulls = {} } = {}) {
  const github = {
    getRepo: async () => ({ defaultBranch: 'main' }),
    branchExists: async (_repo, b) => b in branches,
    pullRequestsFromBranch: async (_repo, b) => pulls[b] ?? [],
    getBranchHead: async (_repo, b) => ({ sha: b === 'main' ? MAIN : branches[b] }),
    isClientRepo: (n) => /^nxrth007\//i.test(n) && n.toLowerCase() !== 'nxrth007/genisys-hub',
    BuildRefusal: StubRefusal,
    GitHubError: StubGitHubError,
  }
  return load('src/lib/pending-builds-server.ts', {
    'next/server': { NextResponse: { json: (body, init) => ({ body, status: init?.status ?? 200 }) } },
    '@/lib/prisma': { prisma: {} },
    '@/lib/pending-builds-plan': plan,
    '@/lib/pending-builds-git-plan': git,
    '@/lib/seo/github': github,
  })
}

test('where a build goes: a new branch from the default branch, the open PR, a PR-less branch, or past what Alex decided', async () => {
  const fresh = await server().findBuildTarget(REPO, 7)
  assert.deepEqual(fresh, { repo: REPO, defaultBranch: 'main', branch: 'claude/pending-build-7', branchExists: false, headSha: MAIN, pullRequest: null, earlier: [] })

  const open = await server({ branches: { 'claude/pending-build-7': B }, pulls: { 'claude/pending-build-7': [pull(5, 'open')] } }).findBuildTarget(REPO, 7)
  assert.deepEqual([open.branch, open.branchExists, open.headSha, open.pullRequest.number], ['claude/pending-build-7', true, B, 5], 'adds to the open PR, on its branch')

  const afterMerge = await server({ pulls: { 'claude/pending-build-7': [pull(5, 'closed', true)] } }).findBuildTarget(REPO, 7)
  assert.deepEqual([afterMerge.branch, afterMerge.branchExists, afterMerge.headSha, afterMerge.earlier.map((p) => p.number)], ['claude/pending-build-7-2', false, MAIN, [5]], 'a follow-up starts fresh from main')

  const resumed = await server({
    branches: { 'claude/pending-build-7': B, 'claude/pending-build-7-2': C },
    pulls: { 'claude/pending-build-7': [pull(5, 'closed')] },
  }).findBuildTarget(REPO, 7)
  assert.deepEqual([resumed.branch, resumed.branchExists, resumed.headSha, resumed.pullRequest], ['claude/pending-build-7-2', true, C, null], 'an earlier run’s commits without a PR are carried on')

  const allPulls = Object.fromEntries(Array.from({ length: git.MAX_BRANCH_ATTEMPTS }, (_, i) => [git.buildBranch(7, i + 1), [pull(i + 1, 'closed')]]))
  const s = server({ pulls: allPulls })
  assert.equal(await s.findBuildTarget(REPO, 7), null)
  assert.equal(s.tooManyBranches(7).status, 409)
})

test('the routes’ answers: GitHub’s trouble in words the worker can act on, and only client repos', () => {
  const s = server()
  assert.equal(s.repoRefusal(7, REPO), null)
  assert.match(s.repoRefusal(7, 'nxrth007/Genisys-Hub'), /isn't a client site repo/)
  assert.match(s.repoRefusal(7, 'someone/else'), /isn't a client site repo/)
  assert.deepEqual([s.githubFailure(new StubRefusal('Can’t write link: it’s a symlink.'), REPO).status], [400])
  for (const [status, want, words] of [
    [404, 404, /can't find/],
    [401, 503, /Vault/],
    [403, 503, /Vault/],
    [422, 409, /moved on/],
    [409, 409, /moved on/],
    [500, 502, /Try once more/],
  ]) {
    const r = s.githubFailure(new StubGitHubError(status), REPO)
    assert.equal(r.status, want, String(status))
    assert.match(r.body.error, words, String(status))
    assert.ok(r.body.billingRule, 'every answer carries the billing rule')
  }
  assert.equal(s.githubFailure(new Error('GitHub Token is not configured.'), REPO).status, 502)
})

// ---------------------------------------------------------------------------
// GitHub's side (src/lib/seo/github.ts), against a fake GitHub
// ---------------------------------------------------------------------------

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Replace fetch with scripted answers for one test; returns the calls made. */
async function withGitHub(routes, run) {
  const calls = []
  const real = globalThis.fetch
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url))
    const method = init.method ?? 'GET'
    const call = { method, url: u.toString(), path: u.pathname + u.search, headers: init.headers ?? {}, body: init.body ? JSON.parse(init.body) : undefined, redirect: init.redirect }
    calls.push(call)
    for (const [m, re, answer] of routes) if (m === method && re.test(call.path)) return answer(call)
    return json({ message: 'Not Found' }, 404)
  }
  try {
    await run(calls)
  } finally {
    globalThis.fetch = real
  }
}

const TREE = [
  { path: 'src', mode: '040000', type: 'tree', sha: '2'.repeat(40) },
  { path: 'src/App.tsx', mode: '100644', type: 'blob', sha: '3'.repeat(40) },
  { path: 'src/pages', mode: '040000', type: 'tree', sha: '4'.repeat(40) },
  { path: 'run.sh', mode: '100755', type: 'blob', sha: '5'.repeat(40) },
  { path: 'link', mode: '120000', type: 'blob', sha: '6'.repeat(40) },
  { path: 'vendor', mode: '040000', type: 'tree', sha: '7'.repeat(40) },
  { path: 'vendor/lib', mode: '160000', type: 'commit', sha: '8'.repeat(40) },
  { path: 'public', mode: '040000', type: 'tree', sha: '9'.repeat(40) },
  { path: 'public/logo.png', mode: '100644', type: 'blob', sha: '0'.repeat(40) },
]

const R = `/repos/${REPO}`
const githubRoutes = ({ newTree = NEW_TREE } = {}) => [
  ['GET', new RegExp(`^${R}/git/commits/${B}$`), () => json({ sha: B, tree: { sha: T } })],
  ['GET', new RegExp(`^${R}/git/trees/${T}\\?recursive=1$`), () => json({ sha: T, tree: TREE, truncated: false })],
  ['POST', new RegExp(`^${R}/git/blobs$`), () => json({ sha: BLOB }, 201)],
  ['POST', new RegExp(`^${R}/git/trees$`), () => json({ sha: newTree }, 201)],
  ['POST', new RegExp(`^${R}/git/commits$`), () => json({ sha: C }, 201)],
  ['POST', new RegExp(`^${R}/git/refs$`), () => json({ ref: 'refs/heads/claude/pending-build-7' }, 201)],
  ['PATCH', new RegExp(`^${R}/git/refs/heads/claude/pending-build-7$`), () => json({ ref: 'refs/heads/claude/pending-build-7' })],
]

const commitArgs = (over = {}) => ({
  fullName: REPO,
  defaultBranch: 'main',
  branch: 'claude/pending-build-7',
  baseSha: B,
  mode: 'create',
  files: [{ path: 'src/App.tsx', base64: b64('export const App = () => "Financing"\n') }],
  deletes: [],
  message: '#007: Add a financing page',
  ...over,
})

test('a change becomes one commit on the base: text inline, binaries as blobs, modes kept, deletes dropped, a new branch created', async () => {
  await withGitHub(githubRoutes(), async (calls) => {
    const result = await gh.commitBuildChanges(
      commitArgs({
        files: [
          { path: 'src/App.tsx', base64: b64('export const App = () => "Financing"\n') },
          { path: 'run.sh', base64: b64('#!/bin/sh\necho hi\n') },
          { path: 'public/new.png', base64: PNG },
          { path: 'src/pages/Financing.tsx', base64: b64('﻿export default 1\r\n') },
        ],
        deletes: ['public/logo.png'],
      }),
    )
    assert.deepEqual(result, { commitSha: C, unchanged: false })
    const tree = calls.find((c) => c.method === 'POST' && c.path.endsWith('/git/trees')).body
    assert.equal(tree.base_tree, T)
    assert.deepEqual(tree.tree, [
      { path: 'src/App.tsx', mode: '100644', type: 'blob', content: 'export const App = () => "Financing"\n' },
      { path: 'run.sh', mode: '100755', type: 'blob', content: '#!/bin/sh\necho hi\n' },
      { path: 'public/new.png', mode: '100644', type: 'blob', sha: BLOB },
      { path: 'src/pages/Financing.tsx', mode: '100644', type: 'blob', content: '﻿export default 1\r\n' },
      { path: 'public/logo.png', mode: '100644', type: 'blob', sha: null },
    ])
    assert.deepEqual(calls.find((c) => c.path.endsWith('/git/blobs')).body, { content: PNG, encoding: 'base64' })
    const commit = calls.find((c) => c.method === 'POST' && c.path.endsWith('/git/commits')).body
    assert.deepEqual([commit.tree, commit.parents, commit.author.name, commit.message], [NEW_TREE, [B], 'Genisys Build Worker', '#007: Add a financing page'])
    assert.deepEqual(calls.find((c) => c.method === 'POST' && c.path.endsWith('/git/refs')).body, { ref: 'refs/heads/claude/pending-build-7', sha: C })
    assert.ok(!calls.some((c) => c.method === 'PATCH'), 'a new branch is created, never moved')
    for (const c of calls) assert.equal(new URL(c.url).origin, 'https://api.github.com')
  })
})

test('carrying on moves the branch forward without force, and a change that changes nothing commits nothing', async () => {
  await withGitHub(githubRoutes(), async (calls) => {
    await gh.commitBuildChanges(commitArgs({ mode: 'advance' }))
    assert.deepEqual(calls.find((c) => c.method === 'PATCH').body, { sha: C, force: false })
    assert.ok(!calls.some((c) => c.method === 'POST' && c.path.endsWith('/git/refs')))
  })
  await withGitHub(githubRoutes({ newTree: T }), async (calls) => {
    assert.deepEqual(await gh.commitBuildChanges(commitArgs()), { commitSha: B, unchanged: true })
    assert.ok(!calls.some((c) => c.path.endsWith('/git/commits') && c.method === 'POST'), 'no commit')
    assert.ok(!calls.some((c) => c.path.includes('/git/refs')), 'no branch')
  })
})

test('what a change can’t do: another branch, the Hub’s or another owner’s repo, .github, symlinks, submodules, folders', async () => {
  for (const [over, why] of [
    [{ branch: 'main' }, /only on claude\/pending-build-<ticket> branches/],
    [{ branch: 'claude/other' }, /only on claude\/pending-build/],
    [{ branch: 'claude/pending-build-7', defaultBranch: 'claude/pending-build-7' }, /only on claude\/pending-build/],
    [{ files: [{ path: '.github/workflows/ci.yml', base64: b64('on: push') }] }, /GitHub Actions/],
    [{ files: [{ path: 'link', base64: b64('x') }] }, /it's a symlink/],
    [{ files: [{ path: 'vendor/lib/x.js', base64: b64('x') }] }, /vendor\/lib is a submodule/],
    [{ files: [{ path: 'src', base64: b64('x') }] }, /it's a folder/],
    [{ files: [{ path: 'run.sh/x', base64: b64('x') }] }, /run\.sh is a file/],
    [{ files: [], deletes: ['nope.txt'] }, /no file there/],
    [{ files: [], deletes: ['src'] }, /it's a folder/],
    [{ files: [{ path: 'public/new.png', base64: PNG }, { path: 'link', base64: b64('x') }] }, /symlink/],
    [{ files: [], deletes: [] }, /No files/],
  ]) {
    await withGitHub(githubRoutes(), async (calls) => {
      await assert.rejects(gh.commitBuildChanges(commitArgs(over)), (err) => err.name === 'BuildRefusal' && why.test(err.message), JSON.stringify(over))
      assert.ok(!calls.some((c) => c.method !== 'GET'), `${JSON.stringify(over)}: nothing written to GitHub`)
    })
  }
  for (const fullName of ['nxrth007/Genisys-Hub', 'someone/acme-roofing']) {
    await withGitHub(githubRoutes(), async (calls) => {
      await assert.rejects(gh.commitBuildChanges(commitArgs({ fullName })), /Refusing to write/)
      assert.equal(calls.length, 0, `${fullName}: not even a read`)
    })
  }
})

test('the files come from GitHub’s tarball link, streamed, and the Hub’s token never goes past api.github.com', async () => {
  const SHA = 'f'.repeat(40)
  const link = `https://codeload.github.com/${REPO}/legacy.tar.gz/${SHA}?token=SHORT-LIVED`
  await withGitHub(
    [
      ['GET', new RegExp(`^${R}/tarball/${SHA}$`), () => new Response(null, { status: 302, headers: { location: link } })],
      ['GET', new RegExp(`^/${REPO}/legacy\\.tar\\.gz/${SHA}\\?token=SHORT-LIVED$`), () => new Response(Buffer.from('tarball-bytes'), { status: 200, headers: { 'content-length': '13' } })],
    ],
    async (calls) => {
      const { body, size } = await gh.streamTarball(REPO, SHA)
      assert.equal(size, 13)
      assert.equal(Buffer.from(await new Response(body).arrayBuffer()).toString(), 'tarball-bytes')
      assert.equal(calls.length, 2)
      assert.equal(calls[0].redirect, 'manual', 'the redirect is followed by hand, so the token isn’t sent along')
      assert.match(calls[0].headers.Authorization, /^Bearer test-token/)
      assert.equal(new URL(calls[1].url).origin, 'https://codeload.github.com')
      assert.equal(calls[1].headers.Authorization, undefined, 'the Hub’s token never goes to the download link')
    },
  )
  await withGitHub([['GET', new RegExp(`^${R}/tarball/`), () => new Response(null, { status: 302, headers: { location: 'https://files.example.com/x.tgz' } })]], async (calls) => {
    await assert.rejects(gh.streamTarball(REPO, SHA), /pointed at https:\/\/files\.example\.com/)
    assert.equal(calls.length, 1, 'a download link anywhere else is never followed')
  })
  await withGitHub([], async (calls) => {
    await assert.rejects(gh.streamTarball('nxrth007/Genisys-Hub', SHA), /only client site repos/)
    await assert.rejects(gh.streamTarball(REPO, 'main'), /not a git object id/)
    assert.equal(calls.length, 0)
  })
  await withGitHub([], async () => {
    await assert.rejects(gh.streamTarball(REPO, SHA), (err) => err.name === 'GitHubError' && err.status === 404)
  })
})

test('a branch’s pull requests: open and closed, from the repo itself, newest first', async () => {
  const raw = (number, state, merged_at) => ({ number, state, merged_at, html_url: `https://github.com/${REPO}/pull/${number}`, head: { ref: 'claude/pending-build-7', sha: B }, base: { ref: 'main' }, mergeable: null })
  await withGitHub([['GET', new RegExp(`^${R}/pulls\\?`), () => json([raw(3, 'closed', '2026-12-01T10:00:00Z'), raw(5, 'open', null)])]], async (calls) => {
    const pulls = await gh.pullRequestsFromBranch(REPO, 'claude/pending-build-7')
    const q = new URL(calls[0].url).searchParams
    assert.deepEqual([q.get('state'), q.get('head')], ['all', 'nxrth007:claude/pending-build-7'])
    assert.deepEqual(pulls.map((p) => [p.number, p.state, p.merged, p.mergedAt]), [[5, 'open', false, null], [3, 'closed', true, '2026-12-01T10:00:00Z']])
  })
})

// ---------------------------------------------------------------------------
// The routes, read as source: the repo comes from the entry, and nothing merges, closes or deletes
// ---------------------------------------------------------------------------

const REPO_ROUTE = 'src/app/api/pending-builds/[id]/repo/route.ts'
const TARBALL_ROUTE = 'src/app/api/pending-builds/[id]/repo/tarball/route.ts'
const CHANGES_ROUTE = 'src/app/api/pending-builds/[id]/changes/route.ts'
const MERGES_ROUTE = 'src/app/api/pending-builds/merges/route.ts'

test('the routes build only a claimed entry, in its own repo, and never merge, close or delete anything', () => {
  for (const f of [REPO_ROUTE, TARBALL_ROUTE, CHANGES_ROUTE, MERGES_ROUTE, 'src/lib/pending-builds-server.ts']) {
    assert.doesNotMatch(source(f), /mergePullRequest|closePullRequest|deleteBranch|mergeBranchInto|pushEmptyCommit|commitToNewBranch/, f)
  }
  for (const f of [REPO_ROUTE, TARBALL_ROUTE, CHANGES_ROUTE]) {
    const text = source(f)
    assert.match(text, /const refused = buildRefusal\(row\)\s*if \(refused\) return/, `${f}: only a claimed entry`)
    assert.match(text, /const fullName = repoFullName\(row\.repoUrl\) as string\s*const notClient = repoRefusal\(row\.ticketNumber, fullName\)\s*if \(notClient\) return/, `${f}: the entry's own repo, a client's`)
  }
  const changes = source(CHANGES_ROUTE)
  assert.ok(changes.indexOf('buildRefusal(row)') < changes.indexOf('req.text()'), 'the entry is checked before the body is read')
  assert.doesNotMatch(changes, /change\.(?:repo|branch|fullName)|raw\.(?:repo|branch)/, 'nothing in the body names a repo or branch')
  assert.match(changes, /branch: target\.branch,\s*baseSha: change\.baseSha,\s*mode: target\.branchExists \? 'advance' : 'create'/)
  assert.match(changes, /updateMany\(\{ where: \{ id: row\.id, status: 'in_progress' \}, data: \{ prUrl, reportedAt: new Date\(\) \} \}\)/, 'the PR link lands only on the still-claimed entry')
  const merges = source(MERGES_ROUTE)
  assert.match(merges, /parseUpdate\(outcome\.patch, row, new Date\(\), \{ worker: true \}\)/, 'a merge record follows the worker’s own rules')
  assert.match(merges, /updateMany\(\{ where: \{ id: row\.id, status: 'built' \}, data: change\.data \}\)/)
  assert.match(merges, /!sameRepo\(pr\.fullName, repo\) \|\| !isClientRepo\(pr\.fullName\)/, 'a PR is read only in the entry’s own client repo')

  const github = source('src/lib/seo/github.ts')
  assert.doesNotMatch(github, /force:\s*true/, 'nothing is ever force-pushed')
  const build = github.slice(github.indexOf('export async function commitBuildChanges'))
  assert.match(build, /assertClientRepo\(o\.fullName\)/)
  assert.match(build, /!BUILD_BRANCH_RE\.test\(o\.branch\) \|\| o\.branch === o\.defaultBranch/)
})
