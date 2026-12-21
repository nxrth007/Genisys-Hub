import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'

// A missed call reaches the owner right away at any hour (Alex, 2026-12-21). The caller's text waits for the
// morning at night, and the owner's alerts used to wait behind it. The real modules, with stand-ins for the
// database and for sending.
const nodeRequire = createRequire(import.meta.url)
function loadSource(path, dependencies = {}) {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const compiledModule = { exports: {} }
  const load = (name) => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    if (name === 'date-fns-tz') return nodeRequire(name)
    return new Proxy({}, { get(_t, prop) { throw new Error(`Unexpected dependency: ${name}.${String(prop)}`) } })
  }
  runInThisContext(`(function(require, module, exports) {${outputText}\n})`, { filename: path })(load, compiledModule, compiledModule.exports)
  return compiledModule.exports
}

const kit = loadSource('lib/hl/missed-call-kit.ts')
const newKit = loadSource('lib/hl/client-kit.ts', {
  './review-kit': loadSource('lib/hl/review-kit.ts'),
  './optout-kit': loadSource('lib/hl/optout-kit.ts'),
  './templates': { CHAT_FIELDS: [], CHAT_SETTINGS: {}, QUOTE_FORM_FIELDS: [], QUOTE_FORM_SETTINGS: {} },
})
  .clientKitWorkflows({ quote: 'q', chat: 'c', reviewRequest: 'r', survey: 's', pipeline: 'pipe1' })
  .find((w) => w.key === 'missed_call').steps

// The workflow as every sub-account had it before: the caller's text first.
const old = () => [
  { id: 'missed_delay', type: 'wait', config: { amount: 0.2, unit: 'minutes' }, next: 'missed_opp' },
  { id: 'missed_opp', type: 'create_opportunity', config: { pipelineId: 'pipe1', stageId: 'missed_call_lead' }, next: 'missed_text' },
  { id: 'missed_text', type: 'send_sms', config: { body: 'Sorry I missed your call' }, next: 'missed_email' },
  { id: 'missed_email', type: 'internal_email', config: { subject: 'Missed Call Lead', body: 'Our own words' }, next: 'missed_owner_text' },
  { id: 'missed_owner_text', type: 'internal_sms', config: { body: 'You just missed a call' }, next: 'missed_wait' },
  { id: 'missed_wait', type: 'wait', config: { amount: 2, unit: 'minutes' }, next: 'missed_follow' },
  { id: 'missed_follow', type: 'send_sms', config: { body: 'Any questions?' }, next: null },
]
const walk = (steps) => {
  const out = []
  for (let s = steps[0]; s && out.length < 20; s = steps.find((x) => x.id === s.next)) out.push(s.id)
  return out
}
const ORDER = ['missed_delay', 'missed_opp', 'missed_email', 'missed_owner_text', 'missed_text', 'missed_wait', 'missed_follow']

test('new sub-accounts and existing ones end up in the same order: the owner first', () => {
  assert.deepEqual(walk(newKit), ORDER)
  const before = old()
  const p = kit.patchMissedCall(before)
  assert.equal(p.changed, true)
  assert.deepEqual(walk(p.value), ORDER)
  // A run under way keeps its place by position, and nothing but the links changes.
  assert.deepEqual(p.value.map((s) => ({ ...s, next: undefined })), old().map((s) => ({ ...s, next: undefined })))
  assert.deepEqual(before, old(), 'the input isn’t changed in place')
  // Run again, or on a new sub-account: nothing to do.
  assert.equal(kit.patchMissedCall(p.value).note, 'already up to date')
  assert.equal(kit.patchMissedCall(newKit).note, 'already up to date')
})

test('a workflow someone rebuilt is left alone', () => {
  const without = (id) => old().filter((s) => s.id !== id)
  const reordered = old().map((s) => (s.id === 'missed_text' ? { ...s, next: 'missed_wait' } : s))
  const forked = [...old(), { id: 'x', type: 'if_else', config: {}, next: null, branches: [], elseNext: 'missed_text' }]
  const plain = old().map((s) => ({ ...s, next: undefined }))
  for (const steps of [without('missed_text'), without('missed_email'), without('missed_owner_text'), reordered, forked, plain, []]) {
    const p = kit.patchMissedCall(steps)
    assert.equal(p.changed, false)
    assert.equal(p.value, steps)
    assert.match(p.note, /left as it is/)
  }
  // Steps added around the kit's own path are fine.
  const extra = [...old().map((s) => (s.id === 'missed_opp' ? { ...s, next: 'tag' } : s)), { id: 'tag', type: 'add_tag', config: { tag: 'x' }, next: 'missed_text' }]
  assert.deepEqual(walk(kit.patchMissedCall(extra).value), ['missed_delay', 'missed_opp', 'tag', ...ORDER.slice(2)])
})

/** A time zone where it's about this hour now, so the engine's quiet hours can be tested at any time of day. */
const zoneAt = (hour) => {
  let off = (hour - new Date().getUTCHours() + 24) % 24
  if (off > 12) off -= 24
  return off === 0 ? 'Etc/GMT' : `Etc/GMT${off > 0 ? '-' : '+'}${Math.abs(off)}`
}

/** One missed call through the real engine. Returns what was sent, in order, and the run. */
function world(steps, timezone, at = {}) {
  const sent = []
  const workflow = { id: 'w1', name: 'Auto Missed Call Text-Back', status: 'published', steps, meta: { stopOnResponse: true }, account: { name: 'Junior' } }
  const run = { id: 'r1', workflowId: 'w1', accountId: 'a1', contactId: 'c1', status: 'running', step: 0, log: [], context: { trigger: 'missed_call' }, createdAt: new Date(), lockedAt: null, nextRunAt: null, ...at }
  const contact = { id: 'c1', accountId: 'a1', phone: '+15125550123', firstName: null, lastName: null, fields: {}, tags: [] }
  const settings = new Map()
  const prisma = {
    hlWorkflow: {
      findMany: async () => [workflow],
      update: async ({ data }) => Object.assign(workflow, data),
    },
    hlWorkflowRun: {
      findMany: async ({ where }) => (run.status === where.status && run.step === where.step ? [run] : []),
      findUnique: async () => ({ ...run, workflow: { ...workflow }, contact, account: { id: 'a1', timezone, profile: {}, archivedAt: null } }),
      update: async ({ data }) => Object.assign(run, data),
      updateMany: async ({ where, data }) => {
        const ids = where.id?.in ?? [where.id]
        if (!ids.includes(run.id) || (where.step !== undefined && where.step !== run.step)) return { count: 0 }
        Object.assign(run, data)
        return { count: 1 }
      },
    },
    hlPipeline: { findFirst: async () => ({ id: 'pipe1', name: 'Customer Pipeline', stages: [{ id: 'missed_call_lead', name: 'Missed Call Lead' }] }) },
    hlOpportunity: { findFirst: async () => ({ id: 'o1', stageId: 'missed_call_lead' }) },
    hlContact: { findUnique: async () => contact },
    appSetting: {
      findUnique: async ({ where }) => settings.get(where.key) ?? null,
      create: async ({ data }) => settings.set(data.key, data),
      update: async ({ where, data }) => settings.set(where.key, { ...settings.get(where.key), ...data }),
    },
    $transaction: async (ops) => Promise.all(ops),
  }
  const send = (what) => async () => (sent.push(what), { ok: true, detail: 'Sent' })
  const engine = loadSource('lib/hl/automation.ts', {
    '@/lib/prisma': { prisma },
    './accounts': { readProfile: () => ({ notifyPhone: '+15125550199', notifyEmail: 'owner@example.com' }) },
    './churned': { accountChurned: async () => false, CHURNED_OFF: 'off' },
    './merge': { renderTemplate: (s) => s },
    './links': { trackedLink: () => '' },
    './phone': { phoneList: (s) => [s], emailList: (s) => [s] },
    './messages': { sendInternalEmail: send('owner email'), sendInternalSms: send('owner text'), sendSmsToContact: send('caller text') },
  })
  const fix = loadSource('lib/hl/missed-call-fixes.ts', { '@/lib/prisma': { prisma }, './automation': engine, './missed-call-kit': kit })
  return { sent, run, workflow, settings, fix, go: () => engine.advanceRun('r1') }
}

test('at 2 AM the owner is told right away and only the caller’s text waits for the morning', async () => {
  // How it was: nobody is told until the morning.
  const was = world(old(), zoneAt(2))
  await was.go()
  await was.go()
  assert.deepEqual(was.sent, [])
  assert.equal(was.run.status, 'waiting')

  for (const steps of [newKit, kit.patchMissedCall(old()).value]) {
    const w = world(steps, zoneAt(2))
    await w.go() // the 12-second delay
    assert.deepEqual([w.sent, w.run.status], [[], 'waiting'])
    await w.go()
    assert.deepEqual(w.sent, ['owner email', 'owner text'])
    assert.equal(w.run.status, 'waiting')
    assert.equal(steps[w.run.step].id, 'missed_text')
    assert.ok(w.run.nextRunAt.getTime() - Date.now() > 5 * 3_600_000, 'waits for 9 AM')
  }
})

test('in the daytime the owner and the caller both hear at once, then the follow-up', async () => {
  const w = world(kit.patchMissedCall(old()).value, zoneAt(14))
  await w.go()
  await w.go()
  assert.deepEqual(w.sent, ['owner email', 'owner text', 'caller text'])
  await w.go()
  assert.deepEqual(w.sent, ['owner email', 'owner text', 'caller text', 'caller text'])
  assert.equal(w.run.status, 'done')
})

test('the one-time update tells the owner about a call already waiting for the morning, once', async () => {
  const w = world(old(), zoneAt(2))
  await w.go()
  await w.go() // parked at the caller's text, in the old order
  assert.deepEqual([w.run.step, w.sent], [2, []])
  assert.equal(await w.fix.maybeFixMissedCallAlerts(), 1)
  assert.deepEqual(walk(w.workflow.steps), ORDER)
  assert.match(w.settings.get('hl.missedCallFix.v1').value, /^done .*: 1 of 1 workflows updated, 0 left as they are, 1 waiting run\(s\) sent to the owner now$/)
  assert.ok(w.run.nextRunAt.getTime() <= Date.now(), 'due now')
  await w.go()
  assert.deepEqual(w.sent, ['owner email', 'owner text'])
  assert.equal(w.workflow.steps[w.run.step].id, 'missed_text', 'and the caller’s text waits as before')
  assert.equal(await w.fix.maybeFixMissedCallAlerts(), 0, 'only once')
})

test('a run whose owner was already told isn’t sent back', async () => {
  const log = [{ type: 'wait', ok: true }, { type: 'internal_email', ok: true }, { type: 'internal_sms', ok: true }]
  const w = world(old(), zoneAt(2), { status: 'waiting', step: 2, log, nextRunAt: new Date(Date.now() + 3_600_000) })
  await w.fix.maybeFixMissedCallAlerts()
  assert.equal(w.run.step, 2)
  assert.ok(w.run.nextRunAt.getTime() > Date.now())
})
