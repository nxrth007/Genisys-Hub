/**
 * Pending builds (Alex, 2026-12-02): the queue between Genisys Hub Bot (Grok) and Claude Code.
 * docs/pending-builds/README.md has the whole flow; this file holds its rules.
 *
 * BILLING RULE (a hard rule): pending builds run on Alex's Claude Max plan only. No direct Anthropic
 * API calls with API keys, no API credits, and no code, env vars or Render jobs that call the
 * Anthropic API. tests/pending-builds.test.mjs fails if the queue's files import anything else, and
 * if anything but them (a scheduler, a Render job, a workflow) touches the queue.
 *
 * - Genisys Hub Bot is the filter. A client request too heavy for a quick endpoint-level edit
 *   becomes an entry (POST /api/pending-builds), with the next ticket number (#001, #002…).
 * - Claude's build worker, a Claude Code cloud task on Alex's Max plan (docs/pending-builds/
 *   worker-prompt.md), runs when Genisys Hub Bot fires its trigger: after it queues a request or
 *   passes on Alex's answer (Alex, 2026-12-02). Alex can also start a run by hand. The Hub itself
 *   never starts one: no cron, weekly or Render job here. A run claims one entry at a time
 *   (POST /api/pending-builds/claim), so two runs never build the same request. It builds on the
 *   site's files the Hub hands it, and the Hub commits the change and opens a PR in the entry's repo
 *   with its own GitHub access (src/lib/pending-builds-git-plan.ts). The run posts back
 *   (PATCH /api/pending-builds/<ticket or id>): what it built, the PR link, and any blockers or
 *   questions. It never merges: Alex merges on GitHub, and the next run records it.
 * - The worker signs in with a queue-only sign-in (src/lib/claude-access-plan.ts). It reaches nothing
 *   but these routes, and here it may change only Claude's status back (WORKER_FIELDS).
 * - Genisys Hub Bot reads the entries (GET, ?since= for what Claude posted since its last look) to
 *   report back to Alex. It writes Alex's replies to Claude's questions in `answers` and puts the
 *   entry back to pending, cancels a request the client takes back (status canceled), and may delete
 *   an entry Claude never touched (a test, or a mistake).
 *
 * Pure: the tests load it.
 */

export const BILLING_RULE =
  'Hard rule: pending builds run on Alex’s Claude Max plan only. No direct Anthropic API calls with API keys, no API credits, and no code, env vars or Render jobs that call the Anthropic API.'

export const FLOW =
  'Genisys Hub Bot queues client requests too heavy for a quick edit and fires Claude’s build worker, a Claude Code cloud task on Alex’s Max plan; Alex can also start a run by hand. The Hub itself never starts a run. Each run claims one request at a time (POST /api/pending-builds/claim) and builds it on the site’s files the Hub hands it; the Hub commits the change and opens a PR in the entry’s repo with its own GitHub access. The run posts back on the entry and never merges: Alex merges on GitHub, and the next run records it.'

export const STATUSES = ['pending', 'in_progress', 'built', 'merged', 'blocked', 'canceled'] as const
export type BuildStatus = (typeof STATUSES)[number]

/** What each status means. Every list carries it, so Genisys Hub Bot can say it in plain words. */
export const STATUS_MEANING: Record<BuildStatus, string> = {
  pending: 'Queued. Claude hasn’t started it.',
  in_progress: 'Claude is building it.',
  built: 'Built: the PR is open and waits for Alex.',
  merged: 'The PR was merged.',
  blocked: 'Stuck: blockers says what Claude needs.',
  canceled: 'Withdrawn (cancelReason says why). Claude skips it.',
}

/**
 * The statuses Claude sets as it works. Genisys Hub Bot sets only canceled, or pending to reopen a
 * canceled request. Claude can't move a canceled request on until it's reopened.
 */
const CLAUDE_STATUSES: readonly string[] = ['in_progress', 'built', 'merged', 'blocked']

export const PRIORITIES = ['low', 'normal', 'high', 'urgent'] as const
export type BuildPriority = (typeof PRIORITIES)[number]

/** What Genisys Hub Bot writes when it queues a request (and may correct later). */
export const ENTRY_FIELDS = ['clientName', 'repoUrl', 'request', 'clientQuote', 'priority', 'receivedAt'] as const
/** What Genisys Hub Bot adds later: Alex's replies to Claude's questions, and why a request was canceled. */
export const BOT_FIELDS = ['answers', 'cancelReason'] as const
/** What Claude posts back on an entry. */
export const STATUS_BACK_FIELDS = ['status', 'builtSummary', 'prUrl', 'merged', 'mergedAt', 'blockers'] as const
/**
 * All the build worker's queue-only sign-in may change: Claude's status back, with Claude's statuses.
 * The bot's fields and Alex's answers stay theirs, so nothing a client writes can get the worker to
 * forge an answer from Alex, rewrite a request or cancel one.
 */
export const WORKER_FIELDS: readonly string[] = STATUS_BACK_FIELDS
/** The statuses the build worker sets by PATCH. A request goes in_progress only by being claimed. */
export const WORKER_STATUSES: readonly string[] = ['built', 'merged', 'blocked']
/**
 * The entries the build worker posts on: the one it claimed (in_progress), and one waiting for Alex's
 * merge (built), to record the merge or say its PR was closed. A pending one is claimed first.
 */
export const WORKER_POSTS_ON: readonly string[] = ['in_progress', 'built']
/** Claude's fields besides status: any of them stamps reportedAt. */
const CLAUDE_FIELDS = ['builtSummary', 'prUrl', 'merged', 'mergedAt', 'blockers']

/** The same request posted again within this many minutes (a bot's retry) answers the first entry, not a new ticket. */
export const DUPLICATE_MINUTES = 10

const MAX_NAME = 120
const MAX_TEXT = 5000
/** A time a little ahead of the Hub's clock is a clock difference; further ahead is a mistake. */
const FUTURE_SLACK_MS = 10 * 60_000
const EARLIEST = Date.UTC(2025, 0, 1)
const ET = 'America/New_York'

type Result<T> = { ok: true; data: T } | { ok: false; error: string }
type Field<T> = { ok: true; value: T } | { ok: false; error: string }
const fail = (error: string): { ok: false; error: string } => ({ ok: false, error })

// ---------------------------------------------------------------------------
// Ticket numbers
// ---------------------------------------------------------------------------

/** The ticket number as people say it: 1 → "#001", 1234 → "#1234". */
export function formatTicket(n: number): string {
  return `#${String(n).padStart(3, '0')}`
}

/** "#007", "007" or "7" (or "%23007" from a URL) → 7. Null when it isn't a ticket number. */
export function parseTicketRef(raw: string): number | null {
  const m = /^(?:#|%23)?(\d{1,9})$/i.exec(raw.trim())
  if (!m) return null
  const n = Number(m[1])
  return n >= 1 ? n : null
}

// ---------------------------------------------------------------------------
// Links
// ---------------------------------------------------------------------------

const SHORT_REPO = /^([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})$/
const REPO_LINK = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})(?:[/?#].*)?$/i
const PR_LINK = /^(?:https?:\/\/)?(?:www\.)?github\.com\/([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100})\/pull\/(\d{1,7})(?:[/?#].*)?$/i

/**
 * The repo a PR goes to, as https://github.com/<owner>/<repo>: from its link (a ".git" ending, a
 * trailing slash or a deeper page dropped) or "owner/repo". Null when it isn't a GitHub repo.
 */
export function normalizeRepoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  const m = SHORT_REPO.exec(s) ?? REPO_LINK.exec(s)
  if (!m) return null
  const repo = m[2].replace(/\.git$/i, '')
  if (!repo || repo === '.' || repo === '..') return null
  return `https://github.com/${m[1]}/${repo}`
}

/** A pull request link, as https://github.com/<owner>/<repo>/pull/<n> (anything after the number dropped). Null when it isn't one. */
export function normalizePrUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const m = PR_LINK.exec(raw.trim())
  return m ? `https://github.com/${m[1]}/${m[2]}/pull/${m[3]}` : null
}

// ---------------------------------------------------------------------------
// Status and priority
// ---------------------------------------------------------------------------

const words = (raw: string) => raw.trim().toLowerCase().replace(/[\s-]+/g, '_')

/** Other words for a status that people (and bots) use. */
const STATUS_ALIASES: Record<string, BuildStatus> = { cancelled: 'canceled', withdrawn: 'canceled' }

/** "In progress", "in-progress" or "in_progress" → "in_progress"; "cancelled" or "withdrawn" → "canceled". Null when it isn't a status. */
export function normalizeStatus(raw: unknown): BuildStatus | null {
  if (typeof raw !== 'string') return null
  const s = words(raw)
  if (STATUS_ALIASES[s]) return STATUS_ALIASES[s]
  return (STATUSES as readonly string[]).includes(s) ? (s as BuildStatus) : null
}

/** "High" → "high". Null when it isn't low, normal, high or urgent. */
export function normalizePriority(raw: unknown): BuildPriority | null {
  if (typeof raw !== 'string') return null
  const s = words(raw)
  return (PRIORITIES as readonly string[]).includes(s) ? (s as BuildPriority) : null
}

/** ?status=pending,blocked → those statuses, each once. */
export function parseStatusFilter(raw: string): Result<BuildStatus[]> {
  const out: BuildStatus[] = []
  for (const part of raw.split(',').map((p) => p.trim()).filter(Boolean)) {
    const s = normalizeStatus(part)
    if (!s) return fail(`Unknown status "${part}". Use ${STATUSES.join(', ')}.`)
    if (!out.includes(s)) out.push(s)
  }
  return out.length ? { ok: true, data: out } : fail(`Give at least one status: ${STATUSES.join(', ')}.`)
}

/**
 * ?since=<time> → the entries Claude posted on at or after it (reportedAt): what's new since the bot's
 * last look. The same formats as receivedAt; "2026-12-02T09:00" (no offset) is read as ET.
 */
export function parseSince(raw: string): Result<Date> {
  const d = parseMoment(raw)
  return d ? { ok: true, data: d } : fail('since must be a time like "2026-12-02T09:00" (read as ET) or "2026-12-02T14:00:00Z".')
}

// ---------------------------------------------------------------------------
// Times (Genisys tells time in ET)
// ---------------------------------------------------------------------------

/** How far ET is from UTC at that moment, in minutes: -300 in winter, -240 in summer. */
function etOffsetMinutes(at: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: ET,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(at))
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value)
  return Math.round((Date.UTC(n('year'), n('month') - 1, n('day'), n('hour'), n('minute'), n('second')) - at) / 60_000)
}

/** A wall-clock time in ET as the moment it names. */
function fromEtWallClock(y: number, mo: number, d: number, h: number, mi: number): number {
  const asUtc = Date.UTC(y, mo - 1, d, h, mi)
  const first = asUtc - etOffsetMinutes(asUtc) * 60_000
  return asUtc - etOffsetMinutes(first) * 60_000
}

/**
 * A moment as sent: an ISO time with its offset (or Z) as given. A time without one
 * ("2026-12-02 15:04", "2026-12-02T15:04", or just "2026-12-02") is read as ET. Null when it can't be read.
 */
export function parseMoment(raw: unknown): Date | null {
  if (typeof raw !== 'string') return null
  const s = raw.trim()
  const wall = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?)?$/.exec(s)
  if (wall) {
    const [y, mo, d, h, mi] = [wall[1], wall[2], wall[3], wall[4] ?? '0', wall[5] ?? '0'].map(Number)
    if (mo < 1 || mo > 12 || h > 23 || mi > 59 || d < 1 || new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return null
    return new Date(fromEtWallClock(y, mo, d, h, mi))
  }
  if (!/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) return null
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : new Date(t)
}

/** A moment as Genisys reads it: "Dec 2, 2026, 3:04 PM ET". */
export function etLabel(d: Date): string {
  const text = new Intl.DateTimeFormat('en-US', { timeZone: ET, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(d)
  // Newer ICU puts a narrow no-break space before AM/PM; a plain space reads the same everywhere.
  return `${text.replace(/[  ]/g, ' ')} ET`
}

// ---------------------------------------------------------------------------
// Checking what the bots send
// ---------------------------------------------------------------------------

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

function unknownFields(body: Record<string, unknown>, allowed: readonly string[]): string | null {
  const extra = Object.keys(body).filter((k) => !allowed.includes(k))
  if (!extra.length) return null
  return `Unknown field${extra.length > 1 ? 's' : ''}: ${extra.join(', ')}. Use only ${allowed.join(', ')}.`
}

/** One line of text: runs of spaces and line breaks become one space. */
function nameField(v: unknown, key: string): Field<string> {
  if (typeof v !== 'string' || !v.trim()) return fail(`${key} is required: the client’s name.`)
  const value = v.replace(/\s+/g, ' ').trim()
  return value.length > MAX_NAME ? fail(`${key} is longer than ${MAX_NAME} characters.`) : { ok: true, value }
}

/** Free text, line breaks kept. Required: a blank one is refused. */
function textField(v: unknown, key: string, what: string): Field<string> {
  if (typeof v !== 'string' || !v.trim()) return fail(`${key} is required: ${what}.`)
  const value = v.replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return value.length > MAX_TEXT ? fail(`${key} is longer than ${MAX_TEXT} characters.`) : { ok: true, value }
}

/** Free text that may be left out: null, "" or only spaces clear it. */
function optionalText(v: unknown, key: string): Field<string | null> {
  if (v === null || v === undefined || (typeof v === 'string' && !v.trim())) return { ok: true, value: null }
  if (typeof v !== 'string') return fail(`${key} must be text (or null).`)
  return textField(v, key, 'text')
}

function repoField(v: unknown): Field<string> {
  const value = normalizeRepoUrl(v)
  return value ? { ok: true, value } : fail('repoUrl must be a GitHub repo: https://github.com/<owner>/<repo> (or "owner/repo").')
}

function priorityField(v: unknown): Field<BuildPriority> {
  const value = normalizePriority(v)
  return value ? { ok: true, value } : fail(`priority must be ${PRIORITIES.join(', ')}.`)
}

function momentField(v: unknown, key: string, now: Date): Field<Date> {
  const value = parseMoment(v)
  if (!value) return fail(`${key} must be a time like "2026-12-02T15:04:00-05:00", or "2026-12-02 15:04" read as ET.`)
  if (value.getTime() > now.getTime() + FUTURE_SLACK_MS) return fail(`${key} is in the future.`)
  if (value.getTime() < EARLIEST) return fail(`${key} is before 2025.`)
  return { ok: true, value }
}

/** true/false, or "yes"/"no" as a person would say it. Null when it's neither. */
function yesNo(v: unknown): boolean | null {
  if (typeof v === 'boolean') return v
  if (typeof v !== 'string') return null
  const s = v.trim().toLowerCase()
  if (s === 'yes' || s === 'true') return true
  if (s === 'no' || s === 'false') return false
  return null
}

export type NewEntry = {
  clientName: string
  repoUrl: string
  request: string
  clientQuote: string | null
  priority: BuildPriority
  /** Null: it came in now. */
  receivedAt: Date | null
}

/** A new entry from Genisys Hub Bot: the client, the repo, what was asked (and their words), how urgent, when. */
export function parseNewEntry(body: unknown, now: Date = new Date()): Result<NewEntry> {
  if (!isObject(body)) return fail('Send a JSON object.')
  const extra = unknownFields(body, ENTRY_FIELDS)
  if (extra) return fail(extra)
  const clientName = nameField(body.clientName, 'clientName')
  if (!clientName.ok) return clientName
  const repoUrl = repoField(body.repoUrl)
  if (!repoUrl.ok) return repoUrl
  const request = textField(body.request, 'request', 'what the client asked for, in plain words')
  if (!request.ok) return request
  const clientQuote = optionalText(body.clientQuote, 'clientQuote')
  if (!clientQuote.ok) return clientQuote
  let priority: BuildPriority = 'normal'
  if (body.priority !== undefined && body.priority !== null && body.priority !== '') {
    const p = priorityField(body.priority)
    if (!p.ok) return p
    priority = p.value
  }
  let receivedAt: Date | null = null
  if (body.receivedAt !== undefined && body.receivedAt !== null && body.receivedAt !== '') {
    const r = momentField(body.receivedAt, 'receivedAt', now)
    if (!r.ok) return r
    receivedAt = r.value
  }
  return { ok: true, data: { clientName: clientName.value, repoUrl: repoUrl.value, request: request.value, clientQuote: clientQuote.value, priority, receivedAt } }
}

/** An entry as it stands: what a change has to keep consistent with. */
export type EntryState = {
  status: string
  prUrl: string | null
  merged: boolean
  mergedAt: Date | null
  blockers: string | null
  cancelReason: string | null
}

/** What a PATCH writes: only the fields it changes. */
export type EntryChange = {
  clientName?: string
  repoUrl?: string
  request?: string
  clientQuote?: string | null
  priority?: BuildPriority
  receivedAt?: Date
  status?: BuildStatus
  builtSummary?: string | null
  prUrl?: string | null
  merged?: boolean
  mergedAt?: Date | null
  blockers?: string | null
  reportedAt?: Date
  answers?: string | null
  answeredAt?: Date | null
  cancelReason?: string | null
}

/**
 * A change to an entry. Genisys Hub Bot corrects its own fields, writes Alex's replies (answers), or
 * cancels and reopens a request; Claude posts back. Merged and the status stay in step (merged: true
 * is status merged, with a date and the PR link); blocked says what's in the way; a canceled request
 * takes no more work until it's reopened. Claude's statuses and fields stamp reportedAt, so the bot
 * can tell there's news; the bot's own changes never do.
 *
 * `worker`: the change comes from the build worker's queue-only sign-in, which may send only
 * WORKER_FIELDS with WORKER_STATUSES, only on WORKER_POSTS_ON entries, and starts a request by
 * claiming it, never by PATCH.
 */
export function parseUpdate(body: unknown, current: EntryState, now: Date = new Date(), opts: { worker?: boolean } = {}): Result<EntryChange> {
  if (!isObject(body)) return fail('Send a JSON object.')
  const allowed = [...ENTRY_FIELDS, ...BOT_FIELDS, ...STATUS_BACK_FIELDS]
  const extra = unknownFields(body, allowed)
  if (extra) return fail(extra)
  if (!Object.keys(body).length) return fail(`Nothing to change. Fields: ${allowed.join(', ')}.`)
  if (opts.worker) {
    const notTheirs = Object.keys(body).filter((k) => !WORKER_FIELDS.includes(k))
    if (notTheirs.length) return fail(`The build worker’s sign-in can’t change ${notTheirs.join(', ')}. It posts back only ${WORKER_FIELDS.join(', ')}.`)
    if (current.status === 'pending') return fail(`${CLAIM_FIRST} Claim it first (POST /api/pending-builds/claim).`)
    if (!WORKER_POSTS_ON.includes(current.status)) {
      return fail(`The build worker posts only on a request it claimed (in_progress) or one waiting for Alex’s merge (built). This one is ${current.status}.`)
    }
  }
  const has = (k: string) => Object.prototype.hasOwnProperty.call(body, k)
  const change: EntryChange = {}

  // Genisys Hub Bot's own fields: a correction.
  if (has('clientName')) {
    const f = nameField(body.clientName, 'clientName')
    if (!f.ok) return f
    change.clientName = f.value
  }
  if (has('repoUrl')) {
    const f = repoField(body.repoUrl)
    if (!f.ok) return f
    change.repoUrl = f.value
  }
  if (has('request')) {
    const f = textField(body.request, 'request', 'what the client asked for, in plain words')
    if (!f.ok) return f
    change.request = f.value
  }
  if (has('clientQuote')) {
    const f = optionalText(body.clientQuote, 'clientQuote')
    if (!f.ok) return f
    change.clientQuote = f.value
  }
  if (has('priority')) {
    const f = priorityField(body.priority)
    if (!f.ok) return f
    change.priority = f.value
  }
  if (has('receivedAt')) {
    const f = momentField(body.receivedAt, 'receivedAt', now)
    if (!f.ok) return f
    change.receivedAt = f.value
  }
  // Alex's replies to Claude's questions, relayed by the bot. Claude reads them when it picks the entry up.
  if (has('answers')) {
    const f = optionalText(body.answers, 'answers')
    if (!f.ok) return f
    change.answers = f.value
    change.answeredAt = f.value ? now : null
  }
  let cancelReason: string | null | undefined
  if (has('cancelReason')) {
    const f = optionalText(body.cancelReason, 'cancelReason')
    if (!f.ok) return f
    cancelReason = f.value
  }

  // Claude's status back.
  let status: BuildStatus | undefined
  if (has('status')) {
    const s = normalizeStatus(body.status)
    if (!s) return fail(`status must be ${STATUSES.join(', ')}.`)
    if (opts.worker && !WORKER_STATUSES.includes(s)) {
      return fail(
        s === 'in_progress'
          ? `${CLAIM_FIRST} A request goes in_progress only by being claimed (POST /api/pending-builds/claim).`
          : `The build worker’s sign-in can’t set status ${s}. It sets ${WORKER_STATUSES.join(', ')}.`,
      )
    }
    status = s
  }
  if (has('builtSummary')) {
    const f = optionalText(body.builtSummary, 'builtSummary')
    if (!f.ok) return f
    change.builtSummary = f.value
  }
  if (has('prUrl')) {
    if (body.prUrl === null || body.prUrl === '') change.prUrl = null
    else {
      const pr = normalizePrUrl(body.prUrl)
      if (!pr) return fail('prUrl must be a pull request link: https://github.com/<owner>/<repo>/pull/<number>.')
      change.prUrl = pr
    }
  }
  let merged: boolean | undefined
  if (has('merged')) {
    const m = yesNo(body.merged)
    if (m === null) return fail('merged must be true or false (yes or no).')
    merged = m
  }
  let mergedAt: Date | null | undefined
  if (has('mergedAt')) {
    if (body.mergedAt === null || body.mergedAt === '') mergedAt = null
    else {
      const f = momentField(body.mergedAt, 'mergedAt', now)
      if (!f.ok) return f
      mergedAt = f.value
    }
  }
  if (has('blockers')) {
    const f = optionalText(body.blockers, 'blockers')
    if (!f.ok) return f
    change.blockers = f.value
  }

  // Merged and the status move together. A merge is Alex's call: Claude only records it.
  const touchesMerge = status !== undefined || merged !== undefined || mergedAt !== undefined
  let nextStatus: string = status ?? current.status
  let nextMerged = merged ?? current.merged
  if (merged === true && status === undefined) nextStatus = 'merged'
  if (status === 'merged' && merged === undefined) nextMerged = true
  if (merged === false && status === undefined && current.status === 'merged') nextStatus = 'built'
  // A canceled request takes no more work until the bot reopens it (status pending).
  if (current.status === 'canceled' && nextStatus !== 'canceled' && nextStatus !== 'pending') {
    const why = current.cancelReason ? ` (${current.cancelReason})` : ''
    return fail(`This request was canceled${why}. Nothing more is built on it unless it’s reopened with status pending.`)
  }
  if (nextStatus === 'canceled' && nextMerged) return fail('A merged request can’t be canceled: its PR is already merged.')
  if (nextMerged && nextStatus !== 'merged') {
    return fail('A merged entry’s status is merged. To undo a merge posted by mistake, send merged: false with the status it should have.')
  }
  if (!nextMerged && nextStatus === 'merged') return fail('Status merged needs merged: true.')
  let nextMergedAt = mergedAt !== undefined ? mergedAt : current.mergedAt
  if (nextMerged) nextMergedAt = nextMergedAt ?? now
  else if (mergedAt) return fail('mergedAt goes with merged: true.')
  else nextMergedAt = null

  const nextPr = change.prUrl !== undefined ? change.prUrl : current.prUrl
  if (nextMerged && !nextPr) return fail('A merged entry needs its PR link (prUrl).')
  const nextBlockers = change.blockers !== undefined ? change.blockers : current.blockers
  if (nextStatus === 'blocked' && !nextBlockers) return fail('Status blocked needs blockers: what’s in the way, or the question for Alex.')

  // Why it was canceled goes only with status canceled, and goes away when it's reopened.
  if (nextStatus === 'canceled') {
    if (cancelReason !== undefined) change.cancelReason = cancelReason
  } else {
    if (cancelReason) return fail('cancelReason goes with status canceled.')
    if (current.cancelReason || cancelReason === null) change.cancelReason = null
  }

  if (touchesMerge) {
    change.status = nextStatus as BuildStatus
    change.merged = nextMerged
    change.mergedAt = nextMergedAt
  }
  // News for the bot: Claude's statuses and fields only, never the bot's own cancel, reopen or answers.
  if ((status !== undefined && CLAUDE_STATUSES.includes(status)) || CLAUDE_FIELDS.some(has)) change.reportedAt = now
  return { ok: true, data: change }
}

/** The statuses an entry can be deleted in (deleteRefusal's rule; the route's delete is guarded by it too). */
export const DELETABLE_STATUSES: BuildStatus[] = ['pending', 'canceled']

/**
 * Why an entry can't be deleted, or null when it can. Only an entry Claude never posted on, still
 * pending or canceled, can go: a test, or a mistake. A request the client takes back is canceled
 * instead, so there's a record. Deleted ticket numbers aren't reused.
 */
export function deleteRefusal(row: { status: string; reportedAt: Date | null }): string | null {
  if (row.reportedAt) return 'Claude has already posted on this entry, so it stays. Set status canceled (with a cancelReason) instead.'
  if (!(DELETABLE_STATUSES as string[]).includes(row.status)) return `Only a pending or canceled entry can be deleted; this one is ${row.status}.`
  return null
}

// ---------------------------------------------------------------------------
// Claiming: how a run takes a request (POST /api/pending-builds/claim)
// ---------------------------------------------------------------------------

/** How many times "claim the next one" tries again when another run takes that entry first. */
export const CLAIM_ATTEMPTS = 5

/** Why the worker claims instead of setting in_progress itself. */
const CLAIM_FIRST = 'Two runs must never take the same request.'

/** The claim's body: nothing (the next request in work order) or { ticket } for one request. */
export function parseClaim(body: unknown): Result<{ ticket: number | null }> {
  if (body === null || body === undefined) return { ok: true, data: { ticket: null } }
  if (!isObject(body)) return fail('Send nothing to claim the next request, or {"ticket":"7"} to claim that one.')
  const extra = unknownFields(body, ['ticket'])
  if (extra) return fail(extra)
  const raw = body.ticket
  if (raw === undefined || raw === null || raw === '') return { ok: true, data: { ticket: null } }
  const ticket = typeof raw === 'number' ? (Number.isInteger(raw) && raw >= 1 ? raw : null) : typeof raw === 'string' ? parseTicketRef(raw) : null
  return ticket ? { ok: true, data: { ticket } } : fail('ticket must be a ticket number, like "7" or "#007".')
}

/**
 * What a claim writes, only onto a pending entry: Claude has started it (news for the bot), and the
 * question Alex has answered is cleared, so the bot doesn't pass it on again.
 */
export function claimChange(now: Date): { status: BuildStatus; blockers: null; reportedAt: Date } {
  return { status: 'in_progress', blockers: null, reportedAt: now }
}

/** Why a ticket can't be claimed: only a pending entry can. */
export function claimRefusal(row: { ticketNumber: number; status: string; cancelReason?: string | null }): string {
  const t = formatTicket(row.ticketNumber)
  if (row.status === 'in_progress') return `${t} is already in progress: another run has it.`
  if (row.status === 'canceled') {
    const why = row.cancelReason ? ` (${row.cancelReason})` : ''
    return `${t} was canceled${why}. Nothing is built on it unless it’s reopened with status pending.`
  }
  return `${t} is ${row.status}, not pending, so there’s nothing to claim. Genisys Hub Bot puts an entry back to pending when Alex answers its question.`
}

// ---------------------------------------------------------------------------
// What the API answers
// ---------------------------------------------------------------------------

/** A PendingBuild row (prisma/schema.prisma). */
export type PendingBuildRow = {
  id: string
  ticketNumber: number
  clientName: string
  repoUrl: string
  request: string
  clientQuote: string | null
  priority: string
  receivedAt: Date
  status: string
  builtSummary: string | null
  prUrl: string | null
  merged: boolean
  mergedAt: Date | null
  blockers: string | null
  reportedAt: Date | null
  answers: string | null
  answeredAt: Date | null
  cancelReason: string | null
  createdAt: Date
  updatedAt: Date
}

/** One entry as the API gives it: the ticket as #001, and every time in ET as well as ISO. */
export function entryView(row: PendingBuildRow) {
  return {
    id: row.id,
    ticket: formatTicket(row.ticketNumber),
    ticketNumber: row.ticketNumber,
    clientName: row.clientName,
    repoUrl: row.repoUrl,
    request: row.request,
    clientQuote: row.clientQuote,
    priority: row.priority,
    receivedAt: row.receivedAt.toISOString(),
    receivedAtEt: etLabel(row.receivedAt),
    status: row.status,
    cancelReason: row.cancelReason,
    builtSummary: row.builtSummary,
    prUrl: row.prUrl,
    merged: row.merged,
    mergedAt: row.mergedAt ? row.mergedAt.toISOString() : null,
    mergedAtEt: row.mergedAt ? etLabel(row.mergedAt) : null,
    blockers: row.blockers,
    reportedAt: row.reportedAt ? row.reportedAt.toISOString() : null,
    reportedAtEt: row.reportedAt ? etLabel(row.reportedAt) : null,
    answers: row.answers,
    answeredAt: row.answeredAt ? row.answeredAt.toISOString() : null,
    answeredAtEt: row.answeredAt ? etLabel(row.answeredAt) : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }
}

const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 }

type SortRow = Pick<PendingBuildRow, 'status' | 'priority' | 'receivedAt' | 'ticketNumber' | 'mergedAt'> & { updatedAt?: Date }
const closed = (r: SortRow) => (r.status === 'merged' || r.status === 'canceled' ? 1 : 0)
const closedAt = (r: SortRow) => (r.mergedAt ?? r.updatedAt)?.getTime() ?? 0

/** Work order: open entries first, most urgent then oldest; merged and canceled ones last, the latest first. */
export function sortForWork<T extends SortRow>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const am = closed(a)
    const bm = closed(b)
    if (am !== bm) return am - bm
    if (am) return closedAt(b) - closedAt(a) || b.ticketNumber - a.ticketNumber
    return (
      (PRIORITY_RANK[a.priority] ?? 2) - (PRIORITY_RANK[b.priority] ?? 2) ||
      a.receivedAt.getTime() - b.receivedAt.getTime() ||
      a.ticketNumber - b.ticketNumber
    )
  })
}
