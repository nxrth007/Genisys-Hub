/**
 * Pending builds through the Hub's own GitHub access (Alex, 2026-12-02: "build option 1").
 *
 * Claude's build worker, a Claude Code cloud task on Alex's Max plan, can't reach the client site repos:
 * the cloud task's GitHub connection is another account's, and Alex won't attach every client repo to the
 * task by hand. So the Hub does the GitHub part, with the token the SEO engine already uses
 * (src/lib/seo/github.ts):
 *
 *   GET  /api/pending-builds/<ticket>/repo           the repo, the branch and the commit to build on
 *   GET  /api/pending-builds/<ticket>/repo/tarball   that commit's files, streamed from GitHub
 *   POST /api/pending-builds/<ticket>/changes        the worker's changed files → one commit on the
 *                                                    build's branch, and its pull request
 *   POST /api/pending-builds/merges                  Alex's merges (and closed PRs) recorded on built entries
 *
 * What no client's words can get the worker to do through these: choose the repo (the entry's repoUrl,
 * which only Genisys Hub Bot sets, and only a client site repo), choose the branch (claude/pending-build-
 * <ticket>, then -2, -3… once a pull request from it was merged or closed), touch the default branch,
 * change .github/ (GitHub Actions run on a push) or .git paths, or merge, close or delete anything. The Hub
 * never merges a build: Alex does, on GitHub.
 *
 * BILLING RULE (hard rule): Alex's Claude Max plan only; nothing here calls the Anthropic API.
 *
 * Pure: the tests load it (tests/pending-builds-git.test.mjs).
 */

type Result<T> = { ok: true; data: T } | { ok: false; error: string }
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })
const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

/** "#007", as src/lib/pending-builds-plan.ts formats a ticket (kept apart so this module imports nothing). */
export function ticketLabel(n: number): string {
  return `#${String(n).padStart(3, '0')}`
}

// ---------------------------------------------------------------------------
// The repo and the branch
// ---------------------------------------------------------------------------

/** An entry's repoUrl as stored (https://github.com/<owner>/<repo>) → "<owner>/<repo>". Null when it isn't one. */
export function repoFullName(repoUrl: string | null | undefined): string | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/.exec((repoUrl ?? '').trim())
  if (!m || m[2] === '.' || m[2] === '..') return null
  return `${m[1]}/${m[2]}`
}

/** A pull request link as stored (https://github.com/<owner>/<repo>/pull/<n>) → its repo and number. Null when it isn't one. */
export function pullRequestRef(prUrl: string | null | undefined): { fullName: string; number: number } | null {
  const m = /^https:\/\/github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/pull\/([1-9]\d{0,6})$/.exec((prUrl ?? '').trim())
  return m ? { fullName: `${m[1]}/${m[2]}`, number: Number(m[3]) } : null
}

/** GitHub names are case-insensitive. */
export function sameRepo(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

export const BUILD_BRANCH_PREFIX = 'claude/pending-build-'
/** How many branches one ticket goes through (-2, -3…) before the Hub stops looking and asks. */
export const MAX_BRANCH_ATTEMPTS = 20

/** The build's branch: claude/pending-build-7, then claude/pending-build-7-2, -3… */
export function buildBranch(ticketNumber: number, attempt = 1): string {
  return attempt <= 1 ? `${BUILD_BRANCH_PREFIX}${ticketNumber}` : `${BUILD_BRANCH_PREFIX}${ticketNumber}-${attempt}`
}

/** Whether a branch is one of this ticket's build branches. */
export function isBuildBranch(name: string, ticketNumber: number): boolean {
  const first = buildBranch(ticketNumber)
  if (name === first) return true
  if (!name.startsWith(`${first}-`)) return false
  const k = name.slice(first.length + 1)
  return /^[1-9]\d*$/.test(k) && Number(k) >= 2 && Number(k) <= MAX_BRANCH_ATTEMPTS
}

/** A pull request from one of the build's branches, as the Hub reads it from GitHub. */
export type BranchPull = {
  number: number
  url: string
  state: 'open' | 'closed'
  merged: boolean
  headRef: string
  baseRef: string
}

/**
 * What one of the ticket's branches means for the build:
 *  - an open pull request from it: add to that (`open_pr`);
 *  - a pull request from it that was merged or closed: Alex has decided that one, so the build goes on the
 *    next branch, from the default branch (`next`);
 *  - the branch with no pull request (an earlier run committed and stopped): carry on with it (`branch`);
 *  - neither: start it from the default branch (`new`).
 */
export type BranchVerdict = { use: 'open_pr'; pull: BranchPull } | { use: 'next'; done: BranchPull[] } | { use: 'branch' } | { use: 'new' }

export function branchVerdict(exists: boolean, pulls: BranchPull[]): BranchVerdict {
  const open = pulls.filter((p) => p.state === 'open').sort((a, b) => b.number - a.number)[0]
  if (open) return { use: 'open_pr', pull: open }
  if (pulls.length) return { use: 'next', done: [...pulls].sort((a, b) => a.number - b.number) }
  return exists ? { use: 'branch' } : { use: 'new' }
}

/** Where a build goes, as the Hub found it on GitHub (src/lib/pending-builds-server.ts). */
export type BuildTarget = {
  /** owner/repo: the entry's repoUrl. */
  repo: string
  defaultBranch: string
  branch: string
  branchExists: boolean
  /** The commit to build on: the branch's head, or the default branch's for a new branch. */
  headSha: string
  /** The open pull request this build adds to. */
  pullRequest: BranchPull | null
  /** This ticket's pull requests that were merged or closed, oldest first. */
  earlier: BranchPull[]
}

/** Why the Hub won't fetch or commit for this entry, or null when it will. Only a claimed request is built. */
export function buildRefusal(row: { ticketNumber: number; status: string; repoUrl: string }): { status: number; error: string } | null {
  const t = ticketLabel(row.ticketNumber)
  if (row.status !== 'in_progress') {
    return {
      status: 409,
      error: `${t} is ${row.status}. The Hub fetches and commits a site only for a request that has been claimed (in_progress): POST /api/pending-builds/claim first.`,
    }
  }
  if (!repoFullName(row.repoUrl)) return { status: 400, error: `${t}'s repoUrl (${row.repoUrl}) isn't a GitHub repo. Post blocked: Genisys Hub Bot corrects repoUrl.` }
  return null
}

/** What GET /api/pending-builds/<ticket>/repo answers. */
export function repoView(ticketNumber: number, t: BuildTarget) {
  const n = ticketNumber
  const note = t.pullRequest
    ? `This build adds to the open pull request ${t.pullRequest.url}. The files are ${t.branch} as it stands, earlier work included.`
    : t.branchExists
      ? `An earlier run committed to ${t.branch} without a pull request. The files are that branch as it stands; the Hub opens the pull request when you send the change.`
      : `A new branch, ${t.branch}, from ${t.defaultBranch}. The files are ${t.defaultBranch} as it stands.`
  return {
    ticket: ticketLabel(n),
    repo: t.repo,
    defaultBranch: t.defaultBranch,
    branch: t.branch,
    branchExists: t.branchExists,
    baseSha: t.headSha,
    pullRequest: t.pullRequest ? { url: t.pullRequest.url, number: t.pullRequest.number } : null,
    earlierPullRequests: t.earlier.map((p) => ({ url: p.url, merged: p.merged })),
    tarball: `/api/pending-builds/${n}/repo/tarball?sha=${t.headSha}`,
    changes: `/api/pending-builds/${n}/changes`,
    note,
  }
}

// ---------------------------------------------------------------------------
// The worker's change (POST /api/pending-builds/<ticket>/changes)
// ---------------------------------------------------------------------------

export const CHANGE_FIELDS = ['baseSha', 'title', 'message', 'body', 'files', 'deletes'] as const

export const CHANGE_LIMITS = {
  /** The request as sent. Next.js cuts request bodies at 10 MB (proxyClientMaxBodySize), so this stays under it. */
  bodyChars: 8_000_000,
  files: 100,
  deletes: 100,
  fileBytes: 5_000_000,
  totalBytes: 5_500_000,
  title: 100,
  message: 2_000,
  body: 10_000,
} as const

export const TOO_BIG =
  'Send it in parts: name some of the paths at the end of the change.py line, send that, commit it locally ("sent"), then send the rest with the commitSha the Hub answered as baseSha.'

/** Why the build worker may not write or delete this path, or null when it may. */
export function pathRefusal(p: unknown): string | null {
  if (typeof p !== 'string' || !p) return 'Every path must be a non-empty text.'
  const shown = p.length > 80 ? `${p.slice(0, 80)}…` : p
  if (p.length > 400) return `${shown}: a path can be at most 400 characters.`
  if (/[\x00-\x1f\x7f]/.test(p)) return `${shown}: a path can't hold control characters.`
  if (p.startsWith('/') || p.includes('\\')) return `${shown}: give a path inside the repo, with / between folders.`
  const segs = p.split('/')
  if (segs.some((s) => s === '' || s === '.' || s === '..')) return `${shown}: no empty, "." or ".." folders.`
  if (segs.some((s) => /^\.git[. ]*$/i.test(s) || /^git~\d+$/i.test(s))) return `${shown}: nothing inside .git.`
  if (segs[0].toLowerCase() === '.github') return `${shown}: the build worker can't change .github/ (GitHub Actions run on a push).`
  if (segs.length === 1 && segs[0].toLowerCase() === '.gitmodules') return `${shown}: the build worker can't change submodules.`
  return null
}

/** Decoded size of a base64 text, or null when it isn't plain base64. */
export function base64Bytes(s: string): number | null {
  if (s.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return null
  const pad = s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0
  return (s.length / 4) * 3 - pad
}

const SHA = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/

export function isCommitSha(s: string): boolean {
  return SHA.test(s)
}

export type ChangeRequest = {
  baseSha: string
  title: string
  message: string
  body: string
  files: { path: string; base64: string; bytes: number }[]
  deletes: string[]
}

/** One line, a few words: the Hub puts the ticket in front, so a "#007:" the worker added is dropped. */
function titleField(v: unknown): { ok: true; value: string } | { ok: false; error: string } {
  if (typeof v !== 'string' || !v.trim()) return fail('title is required: the change in a few words (the Hub puts the ticket in front).')
  const value = v.replace(/\s+/g, ' ').trim().replace(/^#\d{1,9}\s*[:\-–]?\s*/, '').trim()
  if (!value) return fail('title needs words besides the ticket number.')
  return value.length > CHANGE_LIMITS.title ? fail(`title is longer than ${CHANGE_LIMITS.title} characters.`) : { ok: true, value }
}

function longText(v: unknown, key: string, max: number): { ok: true; value: string } | { ok: false; error: string } {
  if (v === undefined || v === null) return { ok: true, value: '' }
  if (typeof v !== 'string') return fail(`${key} must be text.`)
  const value = v.replace(/\r\n?/g, '\n').trim()
  return value.length > max ? fail(`${key} is longer than ${max} characters.`) : { ok: true, value }
}

/** The worker's change: the commit it was made on, a title, the PR's description, and the files written or deleted. */
export function parseChanges(raw: unknown): Result<ChangeRequest> {
  if (!isObject(raw)) return fail('Send a JSON object: { baseSha, title, body?, message?, files: [{ path, content (base64) }], deletes?: [paths] }.')
  const extra = Object.keys(raw).filter((k) => !(CHANGE_FIELDS as readonly string[]).includes(k))
  if (extra.length) return fail(`Unknown field${extra.length > 1 ? 's' : ''}: ${extra.join(', ')}. Use only ${CHANGE_FIELDS.join(', ')}.`)

  const baseSha = typeof raw.baseSha === 'string' ? raw.baseSha.trim().toLowerCase() : ''
  if (!isCommitSha(baseSha)) return fail('baseSha must be the full commit id the files came from (baseSha from GET …/repo, or the commitSha of your last change).')
  const title = titleField(raw.title)
  if (!title.ok) return title
  const message = longText(raw.message, 'message', CHANGE_LIMITS.message)
  if (!message.ok) return message
  const body = longText(raw.body, 'body', CHANGE_LIMITS.body)
  if (!body.ok) return body

  const rawFiles = raw.files === undefined || raw.files === null ? [] : raw.files
  const rawDeletes = raw.deletes === undefined || raw.deletes === null ? [] : raw.deletes
  if (!Array.isArray(rawFiles)) return fail('files must be a list of { path, content } (content in base64).')
  if (!Array.isArray(rawDeletes)) return fail('deletes must be a list of paths.')
  if (!rawFiles.length && !rawDeletes.length) return fail('Nothing to send: files and deletes are both empty.')
  if (rawFiles.length > CHANGE_LIMITS.files) return fail(`More than ${CHANGE_LIMITS.files} files in one change. ${TOO_BIG}`)
  if (rawDeletes.length > CHANGE_LIMITS.deletes) return fail(`More than ${CHANGE_LIMITS.deletes} deletes in one change. ${TOO_BIG}`)

  const seen = new Set<string>()
  const files: ChangeRequest['files'] = []
  let total = 0
  for (const f of rawFiles) {
    if (!isObject(f)) return fail('Each file is { path, content } with content in base64.')
    const odd = Object.keys(f).filter((k) => k !== 'path' && k !== 'content')
    if (odd.length) return fail(`Unknown file field${odd.length > 1 ? 's' : ''}: ${odd.join(', ')}. A file is { path, content }.`)
    const refusal = pathRefusal(f.path)
    if (refusal) return fail(refusal)
    const path = f.path as string
    if (seen.has(path)) return fail(`${path} is in the change twice.`)
    seen.add(path)
    if (typeof f.content !== 'string') return fail(`${path}: content must be the file's bytes in base64.`)
    const bytes = base64Bytes(f.content)
    if (bytes === null) return fail(`${path}: content isn't base64 (no line breaks or spaces).`)
    if (bytes > CHANGE_LIMITS.fileBytes) return fail(`${path} is bigger than ${CHANGE_LIMITS.fileBytes / 1_000_000} MB, the most one file can be.`)
    total += bytes
    if (total > CHANGE_LIMITS.totalBytes) return fail(`The files add up to more than ${CHANGE_LIMITS.totalBytes / 1_000_000} MB. ${TOO_BIG}`)
    files.push({ path, base64: f.content, bytes })
  }
  const deletes: string[] = []
  for (const p of rawDeletes) {
    const refusal = pathRefusal(p)
    if (refusal) return fail(refusal)
    const path = p as string
    if (seen.has(path)) return fail(`${path} is in the change twice (written and deleted, or deleted twice).`)
    seen.add(path)
    deletes.push(path)
  }
  return { ok: true, data: { baseSha, title: title.value, message: message.value, body: body.value, files, deletes } }
}

/** The pull request's title: "#007: <title>". */
export function prTitle(ticketNumber: number, title: string): string {
  return `${ticketLabel(ticketNumber)}: ${title}`
}

/** The commit message: the worker's message (else the title), with the ticket in front. */
export function commitMessage(ticketNumber: number, title: string, message: string): string {
  const t = ticketLabel(ticketNumber)
  const text = message.trim() || title
  return text.startsWith(t) ? text : `${t}: ${text}`
}

/** The line every build's pull request ends with: Alex decides, nothing merges or publishes by itself. */
export function prFooter(ticketNumber: number, clientName: string): string {
  return `Pending build ${ticketLabel(ticketNumber)} (${clientName}). Alex reviews and merges. Committed by the Genisys Hub for Claude's build worker; nothing here merges or publishes by itself.`
}

/** The pull request's description: what the worker wrote, then the footer. */
export function prBody(ticketNumber: number, clientName: string, body: string): string {
  const footer = prFooter(ticketNumber, clientName)
  return body.trim() ? `${body.trim()}\n\n---\n${footer}` : footer
}

// ---------------------------------------------------------------------------
// Recording Alex's merges (POST /api/pending-builds/merges)
// ---------------------------------------------------------------------------

/**
 * What a built entry's pull request says now: still open (nothing to record), merged (record it, with
 * GitHub's time), or closed without merging (blocked, with the question for Alex). The patch goes through
 * parseUpdate as the build worker's post.
 */
export function mergeOutcome(
  pr: { state: 'open' | 'closed'; merged: boolean; mergedAt: string | null },
  prUrl: string,
): { kind: 'open' } | { kind: 'merged'; patch: { merged: true; mergedAt?: string } } | { kind: 'closed'; patch: { status: 'blocked'; blockers: string } } {
  if (pr.merged) return { kind: 'merged', patch: pr.mergedAt ? { merged: true, mergedAt: pr.mergedAt } : { merged: true } }
  if (pr.state === 'closed') {
    return { kind: 'closed', patch: { status: 'blocked', blockers: `The pull request ${prUrl} was closed without merging. Build it again, or cancel the request?` } }
  }
  return { kind: 'open' }
}
