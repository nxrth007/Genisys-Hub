import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Pending builds (src/lib/pending-builds-plan.ts, docs/pending-builds/README.md): the queue Genisys Hub Bot
// (Grok) writes client requests to and Claude posts back on. Billing rule: Alex's Claude Max plan only,
// and Claude picks entries up only when Alex starts it by hand. The last tests here hold both.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const source = (rel) => readFileSync(join(root, rel), 'utf8')

function loadPlan() {
  const { outputText } = ts.transpileModule(source('src/lib/pending-builds-plan.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const m = { exports: {} }
  new Function('module', 'exports', outputText)(m, m.exports)
  return m.exports
}
const plan = loadPlan()
const NOW = new Date('2026-12-02T21:00:00Z')
const PR = 'https://github.com/nxrth007/acme-roofing/pull/12'

test('ticket numbers read #001, #002… and are found again from what a person types', () => {
  assert.equal(plan.formatTicket(1), '#001')
  assert.equal(plan.formatTicket(42), '#042')
  assert.equal(plan.formatTicket(1234), '#1234')
  for (const raw of ['#007', '007', '7', ' 7 ', '%23007']) assert.equal(plan.parseTicketRef(raw), 7, raw)
  for (const raw of ['#000', '0', 'abc', 'cm4x9a0000', '#', '', '7a']) assert.equal(plan.parseTicketRef(raw), null, raw)
})

test('a repo link becomes https://github.com/<owner>/<repo>, and anything else is refused', () => {
  const want = 'https://github.com/nxrth007/acme-roofing'
  for (const raw of [
    'https://github.com/nxrth007/acme-roofing',
    'https://github.com/nxrth007/acme-roofing/',
    'https://github.com/nxrth007/acme-roofing.git',
    'github.com/nxrth007/acme-roofing',
    'http://www.github.com/nxrth007/acme-roofing/tree/main/src',
    ' https://github.com/nxrth007/acme-roofing/pull/3 ',
    'nxrth007/acme-roofing',
  ]) assert.equal(plan.normalizeRepoUrl(raw), want, raw)
  for (const raw of ['https://gitlab.com/nxrth007/acme', 'https://github.com/nxrth007', 'acme-roofing', 'https://acme.lovable.app', '', null, 42]) {
    assert.equal(plan.normalizeRepoUrl(raw), null, String(raw))
  }
})

test('a PR link is kept only when it is a pull request', () => {
  assert.equal(plan.normalizePrUrl(`${PR}/files`), PR)
  assert.equal(plan.normalizePrUrl('github.com/nxrth007/acme-roofing/pull/12#discussion'), PR)
  for (const raw of ['https://github.com/nxrth007/acme-roofing', 'https://github.com/nxrth007/acme-roofing/issues/3', 'pull/3', null]) {
    assert.equal(plan.normalizePrUrl(raw), null, String(raw))
  }
})

test('only the six statuses and four priorities, however they are typed', () => {
  assert.deepEqual([...plan.STATUSES], ['pending', 'in_progress', 'built', 'merged', 'blocked', 'canceled'])
  assert.deepEqual([...plan.PRIORITIES], ['low', 'normal', 'high', 'urgent'])
  assert.equal(plan.normalizeStatus('In Progress'), 'in_progress')
  assert.equal(plan.normalizeStatus('in-progress'), 'in_progress')
  assert.equal(plan.normalizeStatus('BLOCKED'), 'blocked')
  assert.equal(plan.normalizeStatus('Cancelled'), 'canceled')
  assert.equal(plan.normalizeStatus('withdrawn'), 'canceled')
  assert.equal(plan.normalizeStatus('done'), null)
  assert.equal(plan.normalizePriority('Urgent'), 'urgent')
  assert.equal(plan.normalizePriority('asap'), null)
  assert.deepEqual(plan.parseStatusFilter('pending, blocked,pending'), { ok: true, data: ['pending', 'blocked'] })
  assert.equal(plan.parseStatusFilter('pending,done').ok, false)
  for (const s of plan.STATUSES) assert.ok(plan.STATUS_MEANING[s], `${s} has a meaning`)
})

test('times: an offset is kept, a time without one is ET (winter and summer), and both read back in ET', () => {
  assert.equal(plan.parseMoment('2026-12-02T15:04:00-05:00').toISOString(), '2026-12-02T20:04:00.000Z')
  assert.equal(plan.parseMoment('2026-12-02T20:04:00Z').toISOString(), '2026-12-02T20:04:00.000Z')
  assert.equal(plan.parseMoment('2026-12-02 15:04').toISOString(), '2026-12-02T20:04:00.000Z', 'EST is UTC-5')
  assert.equal(plan.parseMoment('2026-07-01T15:04').toISOString(), '2026-07-01T19:04:00.000Z', 'EDT is UTC-4')
  assert.equal(plan.parseMoment('2026-12-02').toISOString(), '2026-12-02T05:00:00.000Z', 'a date alone is midnight ET')
  for (const raw of ['yesterday', '12/02/2026', '2026-02-30', '2026-12-02 25:00', '', null]) assert.equal(plan.parseMoment(raw), null, String(raw))
  assert.equal(plan.etLabel(new Date('2026-12-02T20:04:00Z')), 'Dec 2, 2026, 3:04 PM ET')
  assert.equal(plan.etLabel(new Date('2026-07-01T19:04:00Z')), 'Jul 1, 2026, 3:04 PM ET')
})

test('?since= reads a time the same way, so "what’s new since 9 AM" means 9 AM ET', () => {
  assert.equal(plan.parseSince('2026-12-02T09:00').data.toISOString(), '2026-12-02T14:00:00.000Z')
  assert.equal(plan.parseSince('2026-12-02T14:00:00Z').data.toISOString(), '2026-12-02T14:00:00.000Z')
  for (const raw of ['this morning', '9am', '']) assert.equal(plan.parseSince(raw).ok, false, raw)
})

const entry = (over = {}) => ({ clientName: 'Acme Roofing', repoUrl: 'nxrth007/acme-roofing', request: 'Add a financing page.', ...over })

test('a new entry needs the client, the repo and the request; priority and time have defaults', () => {
  const r = plan.parseNewEntry(entry({ clientName: '  Acme   Roofing ', clientQuote: 'can u add financing' }), NOW)
  assert.equal(r.ok, true)
  assert.deepEqual(r.data, {
    clientName: 'Acme Roofing',
    repoUrl: 'https://github.com/nxrth007/acme-roofing',
    request: 'Add a financing page.',
    clientQuote: 'can u add financing',
    priority: 'normal',
    receivedAt: null,
  })
  const urgent = plan.parseNewEntry(entry({ priority: 'Urgent', receivedAt: '2026-12-02 09:30' }), NOW)
  assert.equal(urgent.data.priority, 'urgent')
  assert.equal(urgent.data.receivedAt.toISOString(), '2026-12-02T14:30:00.000Z', 'received 9:30 AM ET')
  for (const [over, why] of [
    [{ clientName: '' }, 'no client'],
    [{ repoUrl: 'https://acme.lovable.app' }, 'not a GitHub repo'],
    [{ request: '   ' }, 'no request'],
    [{ priority: 'asap' }, 'unknown priority'],
    [{ receivedAt: '2026-12-03T12:00:00Z' }, 'in the future'],
    [{ status: 'built' }, 'Claude’s field on a new entry'],
    [{ answers: 'Alex: yes' }, 'answers come later, to Claude’s questions'],
    [{ repo: 'nxrth007/acme-roofing' }, 'a typo'],
  ]) assert.equal(plan.parseNewEntry(entry(over), NOW).ok, false, why)
  assert.match(plan.parseNewEntry(entry({ prurl: 'x' }), NOW).error, /Unknown field: prurl/)
  assert.equal(plan.parseNewEntry(null, NOW).ok, false)
  assert.equal(plan.parseNewEntry([], NOW).ok, false)
})

const state = (over = {}) => ({ status: 'pending', prUrl: null, merged: false, mergedAt: null, blockers: null, cancelReason: null, ...over })

test('Claude posts back: in progress, then built with what it built and the PR link', () => {
  const a = plan.parseUpdate({ status: 'in progress' }, state(), NOW)
  assert.deepEqual(a.data, { status: 'in_progress', merged: false, mergedAt: null, reportedAt: NOW })
  const b = plan.parseUpdate({ status: 'built', builtSummary: 'Added /financing.', prUrl: `${PR}/files` }, state({ status: 'in_progress' }), NOW)
  assert.equal(b.ok, true)
  assert.equal(b.data.status, 'built')
  assert.equal(b.data.prUrl, PR)
  assert.equal(b.data.builtSummary, 'Added /financing.')
  assert.equal(b.data.reportedAt, NOW)
  assert.match(plan.parseUpdate({ prUrl: 'https://github.com/nxrth007/acme-roofing' }, state(), NOW).error, /pull request link/)
})

test('merged goes with status merged, a date and the PR link; it only records what Alex decided', () => {
  const built = state({ status: 'built', prUrl: PR })
  const m = plan.parseUpdate({ merged: true }, built, NOW)
  assert.deepEqual([m.data.status, m.data.merged, m.data.mergedAt.toISOString()], ['merged', true, NOW.toISOString()], 'the date defaults to now')
  assert.equal(plan.parseUpdate({ merged: 'yes', mergedAt: '2026-12-02 10:00' }, built, NOW).data.mergedAt.toISOString(), '2026-12-02T15:00:00.000Z')
  assert.equal(plan.parseUpdate({ status: 'merged' }, built, NOW).data.merged, true, 'status merged means merged')
  assert.match(plan.parseUpdate({ merged: true }, state({ status: 'built' }), NOW).error, /PR link/)
  assert.equal(plan.parseUpdate({ status: 'merged', merged: false }, built, NOW).ok, false)
  assert.equal(plan.parseUpdate({ status: 'blocked', merged: true, blockers: 'x' }, built, NOW).ok, false)
  assert.match(plan.parseUpdate({ mergedAt: '2026-12-02 10:00' }, built, NOW).error, /merged: true/)
  assert.equal(plan.parseUpdate({ merged: 'maybe' }, built, NOW).ok, false)

  const wasMerged = state({ status: 'merged', prUrl: PR, merged: true, mergedAt: NOW })
  const undo = plan.parseUpdate({ merged: false }, wasMerged, NOW)
  assert.deepEqual([undo.data.status, undo.data.merged, undo.data.mergedAt], ['built', false, null], 'a merge posted by mistake is undone')
  assert.equal(plan.parseUpdate({ status: 'in_progress' }, wasMerged, NOW).ok, false, 'a merged entry stays merged unless merged: false says otherwise')
  assert.equal(plan.parseUpdate({ blockers: 'Follow-up question' }, wasMerged, NOW).ok, true)
})

test('blocked says what is in the way, and blockers clear with null', () => {
  assert.match(plan.parseUpdate({ status: 'blocked' }, state(), NOW).error, /blockers/)
  const b = plan.parseUpdate({ status: 'blocked', blockers: 'Question for Alex: which lender?' }, state(), NOW)
  assert.deepEqual([b.data.status, b.data.blockers], ['blocked', 'Question for Alex: which lender?'])
  const going = plan.parseUpdate({ status: 'in_progress', blockers: null }, state({ status: 'blocked', blockers: 'x' }), NOW)
  assert.deepEqual([going.data.status, going.data.blockers], ['in_progress', null])
  assert.equal(plan.parseUpdate({ blockers: null }, state({ status: 'blocked', blockers: 'x' }), NOW).ok, false, 'still blocked needs a reason')
})

test('Genisys Hub Bot can correct its own fields, and that is not Claude posting back', () => {
  assert.deepEqual(plan.parseUpdate({ priority: 'High', clientQuote: '' }, state(), NOW).data, { priority: 'high', clientQuote: null })
  assert.equal(plan.parseUpdate({ repoUrl: 'nxrth007/acme-roofing-v2' }, state(), NOW).data.repoUrl, 'https://github.com/nxrth007/acme-roofing-v2')
  assert.equal(plan.parseUpdate({}, state(), NOW).ok, false, 'nothing to change')
  assert.match(plan.parseUpdate({ prURL: PR }, state(), NOW).error, /Unknown field: prURL/)
  assert.equal(plan.parseUpdate({ receivedAt: null }, state(), NOW).ok, false)
  assert.equal(plan.parseUpdate({ clientName: ' ' }, state(), NOW).ok, false)
})

test('Genisys Hub Bot relays Alex’s answers with the time; Claude’s next post is newer than them', () => {
  const asked = state({ status: 'blocked', blockers: 'Question for Alex: which lender?' })
  assert.deepEqual(plan.parseUpdate({ answers: 'Alex: leave the lender off.' }, asked, NOW).data, { answers: 'Alex: leave the lender off.', answeredAt: NOW }, 'not news from Claude: no reportedAt')
  for (const cleared of [null, '', '  ']) assert.deepEqual(plan.parseUpdate({ answers: cleared }, asked, NOW).data, { answers: null, answeredAt: null })
  assert.equal(plan.parseUpdate({ answers: 42 }, asked, NOW).ok, false)
  const later = new Date(NOW.getTime() + 60_000)
  assert.equal(plan.parseUpdate({ status: 'in_progress', blockers: null }, asked, later).data.reportedAt, later, 'picking it back up is Claude posting back')
})

test('a request the client takes back is canceled: Claude builds nothing more on it until it is reopened', () => {
  const c = plan.parseUpdate({ status: 'Cancelled', cancelReason: 'Client changed their mind.' }, state(), NOW)
  assert.deepEqual(c.data, { status: 'canceled', merged: false, mergedAt: null, cancelReason: 'Client changed their mind.' }, 'not news from Claude: no reportedAt')
  assert.equal(plan.parseUpdate({ status: 'withdrawn' }, state({ status: 'blocked', blockers: 'x' }), NOW).data.status, 'canceled')
  assert.equal(plan.parseUpdate({ status: 'canceled' }, state({ status: 'built', prUrl: PR }), NOW).ok, true, 'a built PR can still be withdrawn (Claude closes it)')
  assert.match(plan.parseUpdate({ status: 'canceled' }, state({ status: 'merged', prUrl: PR, merged: true, mergedAt: NOW }), NOW).error, /merged request can’t be canceled/)

  const canceled = state({ status: 'canceled', cancelReason: 'Client changed their mind.' })
  for (const body of [{ status: 'in_progress' }, { status: 'built', prUrl: PR }, { status: 'blocked', blockers: 'x' }, { merged: true, prUrl: PR }]) {
    assert.match(plan.parseUpdate(body, canceled, NOW).error, /was canceled \(Client changed their mind\.\).*reopened with status pending/, JSON.stringify(body))
  }
  const note = plan.parseUpdate({ builtSummary: 'Closed the PR without merging it.' }, canceled, NOW)
  assert.equal(note.data.reportedAt, NOW, 'Claude can still say it closed the PR')
  assert.deepEqual(plan.parseUpdate({ cancelReason: 'Went with a cheaper quote.' }, canceled, NOW).data, { cancelReason: 'Went with a cheaper quote.' })
  assert.deepEqual(plan.parseUpdate({ status: 'pending' }, canceled, NOW).data, { status: 'pending', merged: false, mergedAt: null, cancelReason: null }, 'reopened, the reason goes')
  assert.match(plan.parseUpdate({ cancelReason: 'x' }, state(), NOW).error, /cancelReason goes with status canceled/)
})

test('only an entry Claude never posted on, still pending or canceled, can be deleted', () => {
  assert.deepEqual([...plan.DELETABLE_STATUSES], ['pending', 'canceled'])
  assert.equal(plan.deleteRefusal({ status: 'pending', reportedAt: null }), null)
  assert.equal(plan.deleteRefusal({ status: 'canceled', reportedAt: null }), null)
  for (const status of ['pending', 'canceled']) assert.match(plan.deleteRefusal({ status, reportedAt: NOW }), /already posted/, status)
  for (const status of ['in_progress', 'built', 'merged', 'blocked']) assert.match(plan.deleteRefusal({ status, reportedAt: null }), /Only a pending or canceled entry/, status)
  assert.match(
    source('src/app/api/pending-builds/[id]/route.ts'),
    /deleteMany\(\{ where: \{ id: row\.id, reportedAt: null, status: \{ in: DELETABLE_STATUSES \} \} \}\)/,
    'the delete itself checks the rule again, so a post from Claude a moment earlier keeps the entry',
  )
})

test('the list puts open work first, most urgent then oldest, and merged or canceled entries last, latest first', () => {
  const at = (iso) => new Date(iso)
  const rows = [
    { ticketNumber: 1, status: 'merged', priority: 'urgent', receivedAt: at('2026-11-01T00:00:00Z'), mergedAt: at('2026-11-02T00:00:00Z') },
    { ticketNumber: 2, status: 'pending', priority: 'normal', receivedAt: at('2026-11-03T00:00:00Z'), mergedAt: null },
    { ticketNumber: 3, status: 'pending', priority: 'urgent', receivedAt: at('2026-11-05T00:00:00Z'), mergedAt: null },
    { ticketNumber: 4, status: 'blocked', priority: 'normal', receivedAt: at('2026-11-01T00:00:00Z'), mergedAt: null },
    { ticketNumber: 5, status: 'merged', priority: 'low', receivedAt: at('2026-11-04T00:00:00Z'), mergedAt: at('2026-11-06T00:00:00Z') },
    { ticketNumber: 6, status: 'canceled', priority: 'urgent', receivedAt: at('2026-11-02T00:00:00Z'), mergedAt: null, updatedAt: at('2026-11-07T00:00:00Z') },
  ]
  assert.deepEqual(plan.sortForWork(rows).map((r) => r.ticketNumber), [3, 4, 2, 6, 5, 1])
})

test('the example entry is clearly marked, valid, and exactly what the API returns for it', () => {
  const ex = JSON.parse(source('docs/pending-builds/example-entry.json'))
  assert.match(ex._example, /^EXAMPLE ONLY/)
  assert.match(ex.clientName, /EXAMPLE/)
  assert.equal(ex.ticketNumber, 0, 'below #001, so it can never be taken for a real ticket')
  const input = Object.fromEntries(plan.ENTRY_FIELDS.map((k) => [k, ex[k]]))
  assert.equal(plan.parseNewEntry(input, NOW).ok, true)
  const time = (v) => (v ? new Date(v) : null)
  const times = Object.fromEntries(['receivedAt', 'mergedAt', 'reportedAt', 'answeredAt', 'createdAt', 'updatedAt'].map((k) => [k, time(ex[k])]))
  const view = plan.entryView({ ...ex, ...times })
  const shown = Object.fromEntries(Object.entries(ex).filter(([k]) => k !== '_example'))
  assert.deepEqual(shown, view, 'docs/pending-builds/example-entry.json drifted from entryView')
  assert.ok(times.answeredAt > times.reportedAt, 'it shows an answer from Alex that Claude hasn’t picked up yet')
})

/** The queue's own files: nothing else may touch it. */
const QUEUE_FILES = ['src/lib/pending-builds-plan.ts', 'src/app/api/pending-builds/route.ts', 'src/app/api/pending-builds/[id]/route.ts']
const ROUTES = QUEUE_FILES.slice(1)

test('billing rule: the queue imports nothing that could reach the Anthropic API', () => {
  const allowed = new Set(['next/server', '@/lib/auth-helpers', '@/lib/prisma', '@/lib/pending-builds-plan'])
  for (const file of QUEUE_FILES) {
    const text = source(file)
    const specs = [
      ...[...text.matchAll(/(?:^|\n)\s*import\b[^'"]*['"]([^'"]+)['"]/g)].map((m) => m[1]),
      ...[...text.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
    ]
    for (const spec of specs) assert.ok(allowed.has(spec), `${file} imports ${spec}. The pending-builds queue may only use ${[...allowed].join(', ')}.`)
    assert.doesNotMatch(text, /ANTHROPIC_API_KEY|api\.anthropic\.com|@anthropic-ai|\bfetch\s*\(/, `${file} must not call out`)
  }
  assert.doesNotMatch(source(QUEUE_FILES[0]), /(?:^|\n)\s*import\b/, 'the rules module imports nothing')
})

test('the rule is always in sight: the README opens with it, the table carries it, every answer repeats it', () => {
  assert.match(plan.BILLING_RULE, /Claude Max plan only/)
  assert.match(plan.BILLING_RULE, /no code, env vars or Render jobs that call the Anthropic API/)
  const readme = source('docs/pending-builds/README.md')
  const top = readme.split('\n## ')[0]
  assert.match(top, /BILLING RULE/)
  assert.match(top, /Claude Max plan only/)
  assert.match(source('prisma/schema.prisma'), /BILLING RULE: Alex's Claude Max plan only/)
  for (const file of ROUTES) {
    const text = source(file)
    const handlers = text.match(/export async function (?:GET|POST|PATCH|PUT|DELETE)\b/g) ?? []
    assert.ok(handlers.length >= 2, file)
    assert.equal((text.match(/const denied = await requireStaff\(\)/g) ?? []).length, handlers.length, `${file}: every handler checks for staff`)
    assert.match(text, /billingRule: BILLING_RULE/)
  }
  const middleware = source('src/middleware.ts')
  const publicBlock = middleware.match(/const PUBLIC_PATHS = \[([\s\S]*?)\n\]/)[1]
  assert.doesNotMatch(publicBlock, /pending-builds/, 'the queue needs a sign-in')
})

function sourceFiles(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) {
      if (name !== 'generated' && name !== 'node_modules') out.push(...sourceFiles(full))
    } else if (/\.(?:ts|tsx|mjs|js)$/.test(name)) out.push(full)
  }
  return out
}

test('no automatic pickup: only the queue’s own files touch it, and no scheduler, Render job or workflow does', () => {
  const touching = sourceFiles(join(root, 'src'))
    .filter((f) => /pendingBuild\b|pending-builds/.test(readFileSync(f, 'utf8')))
    .map((f) => relative(root, f).split(sep).join('/'))
    .sort()
  assert.deepEqual(touching, [...QUEUE_FILES].sort(), 'Claude picks pending builds up only when Alex starts it by hand')
  assert.doesNotMatch(source('src/lib/scheduler.ts'), /pending[-_ ]?build/i)
  assert.doesNotMatch(source('render.yaml'), /pending[-_ ]?build/i)
  const workflows = join(root, '.github', 'workflows')
  if (existsSync(workflows)) for (const f of readdirSync(workflows)) assert.doesNotMatch(readFileSync(join(workflows, f), 'utf8'), /pending[-_ ]?build/i, f)
})
