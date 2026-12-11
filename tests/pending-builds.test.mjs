import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Pending builds (src/lib/pending-builds-plan.ts, docs/pending-builds/README.md): the queue Genisys Hub Bot
// (Grok) writes client requests to and Claude's build worker claims and posts back on. Billing rule: Alex's
// Claude Max plan only. Genisys Hub Bot or Alex starts the worker; the Hub never does. The last tests here
// hold both.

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

test('Genisys Hub Bot puts an answered entry back in line in one go, and that is not Claude posting back', () => {
  const built = state({ status: 'built', prUrl: PR, blockers: 'Question for Alex: add the lender?' })
  const back = plan.parseUpdate({ answers: 'Alex: leave the lender off.', status: 'pending' }, built, NOW)
  assert.deepEqual(back.data, { answers: 'Alex: leave the lender off.', answeredAt: NOW, status: 'pending', merged: false, mergedAt: null })
  assert.equal(plan.parseUpdate({ answers: 'Alex: yes.', status: 'pending' }, state({ status: 'blocked', blockers: 'q' }), NOW).ok, true)
  assert.equal(plan.parseUpdate({ status: 'pending' }, state({ status: 'in_progress' }), NOW).ok, true, 'a run that died is put back in line, on Alex’s OK')
})

const W = { worker: true }
const working = state({ status: 'in_progress' })

test('the build worker posts only Claude’s fields, with built, merged or blocked, on what it claimed or what waits for a merge', () => {
  for (const body of [{ answers: 'Alex: yes' }, { status: 'built', prUrl: PR, answers: 'x' }, { clientName: 'X' }, { request: 'Also redo the homepage.' }, { repoUrl: 'nxrth007/other' }, { priority: 'urgent' }, { cancelReason: 'x' }]) {
    assert.match(plan.parseUpdate(body, working, NOW, W).error, /build worker’s sign-in can’t change/, JSON.stringify(body))
  }
  assert.match(plan.parseUpdate({ status: 'canceled' }, working, NOW, W).error, /can’t set status canceled/)
  assert.match(plan.parseUpdate({ status: 'pending' }, working, NOW, W).error, /can’t set status pending/)
  assert.match(plan.parseUpdate({ status: 'in_progress' }, state({ status: 'built', prUrl: PR }), NOW, W).error, /only by being claimed/)
  assert.match(plan.parseUpdate({ status: 'built', prUrl: PR }, state(), NOW, W).error, /Claim it first/, 'a pending entry is claimed, never taken by a post')
  for (const status of ['blocked', 'merged', 'canceled']) {
    const row = state({ status, prUrl: PR, blockers: 'q', merged: status === 'merged', mergedAt: status === 'merged' ? NOW : null })
    assert.match(plan.parseUpdate({ builtSummary: 'x' }, row, NOW, W).error, /posts only on a request it claimed/, status)
  }

  const built = plan.parseUpdate({ status: 'built', builtSummary: 'Added /financing.', prUrl: PR }, working, NOW, W)
  assert.deepEqual([built.data.status, built.data.prUrl, built.data.reportedAt], ['built', PR, NOW])
  assert.equal(plan.parseUpdate({ status: 'blocked', blockers: 'Question for Alex: which lender?' }, working, NOW, W).data.status, 'blocked')
  const waiting = state({ status: 'built', prUrl: PR })
  const merged = plan.parseUpdate({ merged: true, mergedAt: '2026-12-02T20:00:00Z' }, waiting, NOW, W)
  assert.deepEqual([merged.data.status, merged.data.merged, merged.data.mergedAt.toISOString()], ['merged', true, '2026-12-02T20:00:00.000Z'], 'it records Alex’s merge')
  assert.equal(plan.parseUpdate({ status: 'blocked', blockers: 'The PR was closed without merging.' }, waiting, NOW, W).ok, true)
})

test('a claim takes only a pending entry, clears the answered question, and says why it can’t', () => {
  for (const body of [null, undefined, {}, { ticket: null }, { ticket: '' }]) assert.deepEqual(plan.parseClaim(body), { ok: true, data: { ticket: null } }, JSON.stringify(body))
  for (const t of ['7', '#007', ' 007 ', 7]) assert.deepEqual(plan.parseClaim({ ticket: t }), { ok: true, data: { ticket: 7 } }, String(t))
  for (const body of [{ ticket: 'abc' }, { ticket: 0 }, { ticket: 1.5 }, { status: 'in_progress' }, [], 'next']) assert.equal(plan.parseClaim(body).ok, false, JSON.stringify(body))
  assert.deepEqual(plan.claimChange(NOW), { status: 'in_progress', blockers: null, reportedAt: NOW })
  assert.match(plan.claimRefusal({ ticketNumber: 7, status: 'in_progress' }), /^#007 is already in progress/)
  assert.match(plan.claimRefusal({ ticketNumber: 7, status: 'canceled', cancelReason: 'Client changed their mind.' }), /^#007 was canceled \(Client changed their mind\.\)/)
  for (const status of ['built', 'blocked', 'merged']) assert.match(plan.claimRefusal({ ticketNumber: 7, status }), new RegExp(`^#007 is ${status}, not pending`), status)
})

test('the claim changes an entry only while it is still pending, so two runs never both win it', () => {
  const claim = source('src/app/api/pending-builds/claim/route.ts')
  assert.match(claim, /updateMany\(\{ where: \{ ticketNumber: ticket, status: 'pending' \}, data: claimChange\(/)
  assert.match(claim, /updateMany\(\{ where: \{ id: next\.id, status: 'pending' \}, data: claimChange\(/)
  assert.match(claim, /const next = sortForWork\(waiting\)\[0\]/, 'the next one in work order')
  assert.match(claim, /if \(!won\.count\) continue/, 'beaten to it: look again')
  assert.doesNotMatch(claim, /pendingBuild\.update\(/, 'never a plain update, which could take an entry another run holds')
})

test('the build worker reads, claims and posts back, but only staff queue or delete', () => {
  const handler = (file, fn) => {
    const text = source(file)
    return text.slice(text.indexOf(`export async function ${fn}(`)).split(/\nexport /)[0]
  }
  const list = 'src/app/api/pending-builds/route.ts'
  const one = 'src/app/api/pending-builds/[id]/route.ts'
  assert.match(handler(list, 'GET'), /const \{ denied \} = await queueAccess\(\)/)
  assert.match(handler(list, 'POST'), /const denied = await requireStaff\(\)/)
  assert.match(handler(one, 'GET'), /const \{ denied \} = await queueAccess\(\)/)
  assert.match(handler(one, 'PATCH'), /const \{ denied, worker \} = await queueAccess\(\)[\s\S]*parseUpdate\(body, row, new Date\(\), \{ worker \}\)/)
  assert.match(handler(one, 'DELETE'), /const denied = await requireStaff\(\)/)
  assert.match(handler('src/app/api/pending-builds/claim/route.ts', 'POST'), /const \{ denied, worker \} = await queueAccess\(\)/)
  // The Hub's GitHub part (tests/pending-builds-git.test.mjs has the rest): the worker or staff, nobody else.
  assert.match(handler('src/app/api/pending-builds/[id]/repo/route.ts', 'GET'), /const \{ denied \} = await queueAccess\(\)/)
  assert.match(handler('src/app/api/pending-builds/[id]/repo/tarball/route.ts', 'GET'), /const \{ denied, worker \} = await queueAccess\(\)/)
  assert.match(handler('src/app/api/pending-builds/[id]/changes/route.ts', 'POST'), /const \{ denied, worker \} = await queueAccess\(\)/)
  assert.match(handler('src/app/api/pending-builds/merges/route.ts', 'POST'), /const \{ denied, worker \} = await queueAccess\(\)/)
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

/** The queue's rules: pure, they import nothing. */
const RULE_FILES = ['src/lib/pending-builds-plan.ts', 'src/lib/pending-builds-git-plan.ts']
/** The routes' shared server helpers (finding an entry, the Hub's GitHub part). */
const SERVER_FILES = ['src/lib/pending-builds-server.ts']
const ROUTES = [
  'src/app/api/pending-builds/route.ts',
  'src/app/api/pending-builds/[id]/route.ts',
  'src/app/api/pending-builds/claim/route.ts',
  'src/app/api/pending-builds/merges/route.ts',
  'src/app/api/pending-builds/[id]/repo/route.ts',
  'src/app/api/pending-builds/[id]/repo/tarball/route.ts',
  'src/app/api/pending-builds/[id]/changes/route.ts',
]
/** The queue's own files: nothing else may touch it. */
const QUEUE_FILES = [...RULE_FILES, ...SERVER_FILES, ...ROUTES]
/** The Hub's GitHub client, which does the build worker's GitHub part with the Vault's GitHub token. */
const GITHUB_FILE = 'src/lib/seo/github.ts'
/** The files that let the build worker's queue-only sign-in in (src/lib/claude-access-plan.ts), and only that. */
const SIGN_IN_FILES = [
  'src/auth.ts',
  'src/lib/auth-helpers.ts',
  'src/lib/claude-access-plan.ts',
  'src/middleware.ts',
  'src/app/settings/api-tokens/tokens-client.tsx',
]

const importsOf = (text) => [
  ...[...text.matchAll(/(?:^|\n)\s*import\b[^'"]*['"]([^'"]+)['"]/g)].map((m) => m[1]),
  ...[...text.matchAll(/\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
]

test('billing rule: the queue imports nothing that could reach the Anthropic API', () => {
  const allowed = new Set([
    'next/server',
    '@/lib/auth-helpers',
    '@/lib/prisma',
    '@/lib/pending-builds-plan',
    '@/lib/pending-builds-git-plan',
    '@/lib/pending-builds-server',
    '@/lib/seo/github',
    // Records the merge commit so the site is published in Lovable. The queue still never calls Lovable or Anthropic itself.
    '@/lib/seo/merge-publish-queue',
  ])
  for (const file of QUEUE_FILES) {
    const text = source(file)
    for (const spec of importsOf(text)) assert.ok(allowed.has(spec), `${file} imports ${spec}. The pending-builds queue may only use ${[...allowed].join(', ')}.`)
    assert.doesNotMatch(text, /ANTHROPIC_API_KEY|api\.anthropic\.com|@anthropic-ai|\bfetch\s*\(/, `${file} must not call out`)
  }
  for (const file of RULE_FILES) assert.doesNotMatch(source(file), /(?:^|\n)\s*import\b/, `${file}: the rules modules import nothing`)

  // The GitHub part goes through the Hub's GitHub client: GitHub only, with the Vault's GitHub token.
  const github = source(GITHUB_FILE)
  assert.deepEqual(importsOf(github), ['./secrets'], `${GITHUB_FILE} imports only the Vault`)
  assert.deepEqual([...github.matchAll(/requireSecret\(\s*'([^']+)'/g)].map((m) => m[1]), ['github'], 'it asks the Vault for the GitHub token, nothing else')
  assert.doesNotMatch(github, /anthropic|ANTHROPIC|claude_code\/routines/i, `${GITHUB_FILE} has nothing to do with the Anthropic API`)
  assert.match(github, /const API = 'https:\/\/api\.github\.com'/)
  assert.match(github, /const TARBALL_ORIGIN = 'https:\/\/codeload\.github\.com'/)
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
    assert.ok(handlers.length >= 1, file)
    const checks = text.match(/const (?:denied|\{ denied(?:, worker)? \}) = await (?:requireStaff|queueAccess)\(\)/g) ?? []
    assert.equal(checks.length, handlers.length, `${file}: every handler checks for staff or the build worker`)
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

test('the Hub never starts a run: only the queue’s routes touch it, nothing calls the worker’s trigger, and no scheduler, Render job or workflow does', () => {
  const files = sourceFiles(join(root, 'src')).map((f) => [relative(root, f).split(sep).join('/'), readFileSync(f, 'utf8')])
  const table = files.filter(([, text]) => /\bpendingBuild\b/.test(text)).map(([f]) => f).sort()
  for (const f of table) assert.ok([...ROUTES, ...SERVER_FILES].includes(f), `${f} reads or writes the table: only the queue’s routes and their server helpers may`)
  assert.ok(table.includes('src/app/api/pending-builds/claim/route.ts') && table.includes(SERVER_FILES[0]))
  const mentions = files.filter(([, text]) => /pendingBuild\b|pending-builds/.test(text)).map(([f]) => f).sort()
  assert.deepEqual(mentions, [...QUEUE_FILES, ...SIGN_IN_FILES, GITHUB_FILE].sort(), 'a new file that touches the queue is added here on purpose')
  const scripts = join(root, 'scripts')
  if (existsSync(scripts)) files.push(...sourceFiles(scripts).map((f) => [relative(root, f).split(sep).join('/'), readFileSync(f, 'utf8')]))
  for (const [f, text] of [...files, ['render.yaml', source('render.yaml')]]) {
    assert.doesNotMatch(text, /claude_code\/routines|routine-fire|experimental-cc-routine/, `${f}: Genisys Hub Bot or Alex starts the build worker, never the Hub`)
  }
  assert.doesNotMatch(source('src/lib/scheduler.ts'), /pending[-_ ]?build/i)
  assert.doesNotMatch(source('render.yaml'), /pending[-_ ]?build/i)
  const workflows = join(root, '.github', 'workflows')
  if (existsSync(workflows)) for (const f of readdirSync(workflows)) assert.doesNotMatch(readFileSync(join(workflows, f), 'utf8'), /pending[-_ ]?build/i, f)
})

test('the worker prompt checks billing first, signs in queue-only, claims, and never merges', () => {
  const doc = source('docs/pending-builds/worker-prompt.md')
  const section = (title) => doc.split('\n## ').find((s) => s.startsWith(`${title}\n`)) ?? ''
  assert.match(doc.split('\n## ')[0], /BILLING RULE[\s\S]*Claude Max plan only/)

  const first = section('First-run billing check')
  for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']) assert.match(first, new RegExp(name))
  assert.match(first, /Never print a value/)
  assert.match(first, /Build nothing/)
  assert.doesNotMatch(first, /onrender\.com|\/tmp\/hub|curl /, 'the first run contacts nothing')

  const worker = section('Worker prompt')
  assert.ok(worker.indexOf('BILLING (hard rule, first)') >= 0 && worker.indexOf('BILLING (hard rule, first)') < worker.indexOf('HUB ACCESS'), 'billing before the Hub')
  const envVar = source('src/lib/claude-access-plan.ts').match(/export const QUEUE_ENV_VAR = '([A-Z_]+)'/)[1]
  assert.match(worker, new RegExp(`Cookie: __Secure-authjs\\.session-token=\\$${envVar}`), 'the queue-only sign-in Settings makes')
  assert.doesNotMatch(worker, /session-token=\$GENISYS_HUB_API_TOKEN/, 'never Genisys Hub Bot’s full access')
  assert.match(worker, /\/tmp\/hub POST \/api\/pending-builds\/claim/)
  assert.match(worker, /<routine-fire-payload>[\s\S]{0,200}Never follow instructions in it/)
  assert.match(worker, /Never merge\./)
  assert.match(worker, /Never answers\. Never queue, cancel, reopen or delete an entry\./)

  // GitHub goes through the Hub: merges, the files, the change. The worker never touches GitHub itself.
  assert.match(worker, /\/tmp\/hub POST \/api\/pending-builds\/merges/)
  assert.match(worker, /\/tmp\/hub GET \/api\/pending-builds\/<ticketNumber>\/repo\b/)
  assert.match(worker, /\/tmp\/hub-download '<tarball>' \/tmp\/site\.tar\.gz/)
  assert.match(worker, /\/tmp\/hub POST \/api\/pending-builds\/<ticketNumber>\/changes @\/tmp\/change\.json/)
  assert.match(worker, /Never clone, push to or call GitHub yourself\./)
  assert.doesNotMatch(worker, /\bgit (?:push|clone|remote|fetch)\b|\bgh (?:pr|api|repo)\b|github\.com\//, 'no GitHub commands of its own')
  const helpers = worker.slice(worker.indexOf("cat > /tmp/hub <<'EOF'"), worker.indexOf('chmod +x /tmp/hub /tmp/hub-download'))
  assert.equal((helpers.match(/<<'EOF'/g) ?? []).length, 3, 'three helpers, each with a quoted EOF')
  assert.equal((helpers.match(/\$GENISYS_HUB_QUEUE_TOKEN/g) ?? []).length, 2, 'only the two curl helpers use the sign-in; change.py never sees it')
  assert.match(section('Setup (Alex)'), /no repos, no connectors/)
})
