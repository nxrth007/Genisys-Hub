import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Credit, debit or prepaid: the card behind each free trial (src/lib/whop-cards.ts).

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
function load(relPath, stubs = {}) {
  const absPath = join(root, relPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (stubs[id]) return stubs[id]
    if (id.startsWith('@/')) return load(`src/${id.slice(2)}.ts`, stubs)
    if (id.startsWith('.')) return load(join(dirname(relPath), `${id}.ts`), stubs)
    return localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const { WHOP_TRIAL_PLAN } = load('src/lib/signup-offer.ts')
class WhopError extends Error {
  constructor(message, status) { super(message); this.status = status }
  get isPermission() { return this.status === 401 || this.status === 403 }
}
const saved = (funding, over = {}) => ({ id: 'pm_1', created_at: '2026-12-30T12:00:00Z', payment_method_type: 'card', card: { brand: 'Visa', last4: '4242', funding_type: funding, three_ds_verified: true, ...over } })
const cards = (memberships, methods, more = {}) =>
  load('src/lib/whop-cards.ts', {
    '@/lib/whop': { WhopError, getWhopCompanyId: async () => 'biz_1', listWhopMembershipsRaw: async () => memberships, listWhopPaymentMethodsRaw: methods, ...more },
  })

test('each sign-up from the page comes back with how its card is funded, and never the card number', async () => {
  const rows = [
    { id: 'mem_1', status: 'trialing', plan: { id: WHOP_TRIAL_PLAN }, member: { id: 'mber_1' } },
    { id: 'mem_2', status: 'trialing', variant_id: WHOP_TRIAL_PLAN, member_id: 'mber_2' },
    { id: 'mem_3', status: 'active', plan: { id: 'plan_someoneElse' }, member: { id: 'mber_3' } },
    { id: 'mem_4', status: 'trialing', plan: { id: WHOP_TRIAL_PLAN } },
  ]
  const asked = []
  const out = await cards(rows, async (id) => (asked.push(id), [saved(id === 'mber_1' ? 'PREPAID' : 'debit')])).trialCards()
  assert.deepEqual(asked, ['mber_1', 'mber_2'], 'only people from the page are looked up')
  assert.deepEqual(out.map((r) => [r.membershipId, r.cards[0]?.funding ?? null, r.problem]), [['mem_1', 'prepaid', null], ['mem_2', 'debit', null], ['mem_4', null, 'Whop named no member']])
  assert.doesNotMatch(JSON.stringify(out), /4242/)
})

test("an unknown card is unknown, not credit or debit; a key without the permission says so", async () => {
  const rows = [{ id: 'mem_1', status: 'trialing', plan: { id: WHOP_TRIAL_PLAN }, member: { id: 'mber_1' } }]
  const [row] = await cards(rows, async () => [saved(null, { three_ds_verified: undefined })]).trialCards()
  assert.equal(row.cards[0].funding, null)
  assert.equal(row.cards[0].bankChecked, null)
  await assert.rejects(cards(rows, async () => { throw new WhopError('missing member:payment_methods:read', 403) }).trialCards(), /member:payment_methods:read/)
  const [late] = await cards(rows, async () => { throw new WhopError('try later', 500) }).trialCards()
  assert.equal(late.problem, 'try later')
})

test('the newest charge on each sign-up says why it was declined and whether the card is prepaid', async () => {
  const pay = (id, mem, planId = WHOP_TRIAL_PLAN) => ({ id, status: 'open', membership: { id: mem }, plan: { id: planId } })
  const asked = []
  const out = await cards([], async () => [], {
    listWhopPaymentsRaw: async () => [pay('pay_new111', 'mem_1'), pay('pay_old111', 'mem_1'), pay('pay_other1', 'mem_9', 'plan_someoneElse'), pay('pay_two111', 'mem_2')],
    getWhopChargeRaw: async (id) => (asked.push(id), { id, status: 'open', total: '297.00', decline_code: 'insufficient_funds', payment_method_details: id === 'pay_new111' ? { card_prepaid: true, card_segment: 'consumer' } : null }),
  }).trialCharges()
  assert.deepEqual(asked, ['pay_new111', 'pay_two111'])
  assert.deepEqual(out.map((c) => [c.membershipId, c.declined, c.prepaid, c.amount]), [['mem_1', 'insufficient_funds', true, 297], ['mem_2', 'insufficient_funds', null, 297]])
})
