import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath) {
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, createRequire(pathToFileURL(absPath)))
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/client-messages-plan.ts'))

const client = (o = {}) => ({ id: 'c1', contactName: 'Philip Sampson', phones: ['(908) 220-4681'], emails: ['bf@example.com'], membershipIds: [], ...o })
const mem = (o = {}) => ({
  id: 'mem_1',
  status: 'active',
  customerName: null,
  customerEmail: 'bf@example.com',
  customerUsername: null,
  productTitle: null,
  renewalPrice: null,
  joinedAt: '2026-11-01T00:00:00Z',
  periodEndsAt: null,
  cancelAtPeriodEnd: false,
  canceledAt: null,
  cancellationReason: null,
  ...o,
})
const thread = (o = {}) => ({
  id: 't1',
  contactId: 'k1',
  contactName: null,
  phone: null,
  email: null,
  lastMessageBody: 'hi',
  lastMessageAt: 1,
  lastMessageType: 'TYPE_SMS',
  lastMessageDirection: 'inbound',
  unreadCount: 0,
  ...o,
})

test('Whop statuses map to the Hub’s words', () => {
  assert.equal(plan.statusOf(mem()), 'paying')
  assert.equal(plan.statusOf(mem({ status: 'trialing' })), 'trialing')
  assert.equal(plan.statusOf(mem({ status: 'past_due' })), 'past_due')
  assert.equal(plan.statusOf(mem({ status: 'unresolved' })), 'past_due')
  assert.equal(plan.statusOf(mem({ cancelAtPeriodEnd: true })), 'canceling')
  assert.equal(plan.statusOf(mem({ status: 'canceled' })), 'canceled')
  assert.equal(plan.statusOf(mem({ status: 'completed' })), 'canceled')
  assert.equal(plan.statusOf(mem({ status: 'expired' })), 'canceled')
})

test('a canceled membership drops the client out of servicing', () => {
  const p = plan.billingFor(client({ membershipIds: ['mem_E5'] }), [mem({ id: 'mem_E5', status: 'canceled', customerEmail: 'other@x.com' })])
  assert.equal(p.status, 'canceled')
  assert.equal(p.matchedBy, 'membership on file')
  assert.ok(!plan.SERVICING.includes(p.status))
})

test('a live membership beats an older ended one', () => {
  const p = plan.billingFor(client(), [mem({ id: 'old', status: 'canceled', joinedAt: '2026-12-20T00:00:00Z' }), mem({ id: 'new', status: 'active', joinedAt: '2026-11-01T00:00:00Z' })])
  assert.equal(p.membershipId, 'new')
  assert.equal(p.status, 'paying')
})

test('no membership is "none"; a shared name never matches', () => {
  assert.equal(plan.billingFor(client({ emails: [] }), [mem({ customerEmail: 'x@y.com' })]).status, 'none')
  const byName = mem({ customerEmail: 'x@y.com', customerName: 'Philip Sampson' })
  assert.equal(plan.billingFor(client({ emails: [] }), [byName]).status, 'paying')
  assert.equal(plan.billingFor(client({ emails: [] }), [byName], new Set(['philip sampson'])).status, 'none')
})

test('two GHL contacts for one client fold into one row, newest first', () => {
  const andre = client({ id: 'andre', contactName: 'Andre Malloy', phones: ['+1 910 709 5797'], emails: ['crew@example.com'] })
  const g = plan.groupThreads([andre], [
    thread({ id: 'a', contactName: 'Andre Mallpy', phone: '9107095797', lastMessageAt: 5 }),
    thread({ id: 'b', contactName: 'Andre Malloy', email: 'CREW@example.com', lastMessageAt: 9 }),
    thread({ id: 'c', contactName: 'Someone Else', phone: '5550001111' }),
  ])
  assert.deepEqual(g.get('andre').map((t) => t.id), ['b', 'a'])
  assert.equal(g.get('andre')[1].matchedOn, 'phone')
  assert.equal(g.size, 1)
})

test('a GHL contact found by lookup matches a thread with nothing else in common', () => {
  const g = plan.groupThreads([client()], [thread({ id: 'z', contactId: 'kZ', contactName: 'Phil S' })], new Map([['c1', ['kZ']]]))
  assert.equal(g.get('c1')[0].matchedOn, 'contact')
})

test('GHL dates come as numbers or strings', () => {
  assert.equal(plan.toMs(1798152364128), 1798152364128)
  assert.equal(plan.toMs('1798152364128'), 1798152364128)
  assert.equal(plan.toMs('2026-12-24T22:46:04.128Z'), Date.parse('2026-12-24T22:46:04.128Z'))
  assert.equal(plan.toMs(null), null)
})
