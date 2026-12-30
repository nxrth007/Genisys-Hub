import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Whop sign-ups from free.leadgenisys.com (src/lib/whop-signup-plan.ts): who may onboard, who may
// start, what is kept, who is texted. Both of Whop's answer shapes are covered.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shared = new Map()
function loadTs(absPath) {
  if (shared.has(absPath)) return shared.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  shared.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/whop-signup-plan.ts'))
const { WHOP_TRIAL_PLAN, WHOP_FREE_PLANS, WHOP_DOLLAR_PLAN } = loadTs(join(root, 'src/lib/signup-offer.ts'))
const END = '2027-01-23T18:00:00.000Z'
const META = { signup_id: 'f1a394e7-5c99-45ab-890f-7df7116c00ab', name: 'Maria Lopez', phone: '(512) 555-0123', terms_version: '2026-12-24', terms_accepted_at: '2026-12-24T18:00:00.000Z' }

const oldPayment = (over = {}) => ({ id: 'pay_abcDEF123', status: 'paid', user: { email: 'Maria@Example.com', name: null }, membership: { id: 'mem_1', status: 'trialing' }, plan: { id: WHOP_TRIAL_PLAN }, metadata: META, paid_at: '2026-12-24T18:01:00Z', ...over })
const newPayment = (over = {}) => ({ id: 'pay_abcDEF123', status: 'paid', customer_email: 'maria@example.com', membership_id: 'mem_1', variant_id: WHOP_TRIAL_PLAN, metadata: META, three_ds_verified: true, paid_at: '2026-12-24T18:01:00Z', ...over })
const oldMembership = (over = {}) => ({ id: 'mem_1', status: 'trialing', user: { email: 'maria@example.com' }, plan: { id: WHOP_TRIAL_PLAN }, metadata: META, created_at: '2026-12-24T18:01:00Z', renewal_period_end: END, ...over })
const newMembership = (over = {}) => ({ id: 'mem_1', status: 'trialing', user_id: 'user_1', variant_id: WHOP_TRIAL_PLAN, metadata: META, created_at: '2026-12-24T18:01:00Z', current_period_end: END, phone_number: '+15125550123', ...over })

test('a paid $1 with a running membership may onboard, in either of the shapes Whop answers in', () => {
  for (const [p, m] of [[oldPayment(), oldMembership()], [newPayment(), newMembership()]]) {
    const out = plan.judgePayment(plan.readPayment(p), plan.readMembership(m))
    assert.deepEqual(out, { valid: true, email: 'maria@example.com', name: 'Maria Lopez', phone: '(512) 555-0123', membershipId: 'mem_1', subscriptionStatus: 'trialing', trialEnd: END, livemode: true })
  }
  assert.equal(plan.readPayment(newPayment()).bankChecked, true)
  assert.equal(plan.readPayment(oldPayment()).bankChecked, null, 'the old shape does not say')
})

test('an unpaid, declined or ended sign-up may not; one that is only a moment behind is asked again', () => {
  const judge = (p, m) => plan.judgePayment(plan.readPayment(p), m && plan.readMembership(m))
  for (const status of ['open', 'pending']) assert.deepEqual([judge(newPayment({ status }), newMembership()).valid, judge(newPayment({ status }), newMembership()).retry], [false, true], status)
  for (const status of ['void', 'uncollectible', 'failed']) assert.deepEqual([judge(newPayment({ status }), newMembership()).valid, judge(newPayment({ status }), newMembership()).retry], [false, false], status)
  assert.equal(judge(newPayment({ membership_id: null }), null).retry, true)
  for (const status of ['canceled', 'expired', 'past_due']) assert.equal(judge(newPayment(), newMembership({ status })).valid, false, status)
})

test('a free trial onboards by the page\'s own id, since Whop has no payment for it', () => {
  const list = (over) => [plan.readMembership(oldMembership(over))]
  const yes = plan.judgeSignup(list(), META.signup_id)
  assert.deepEqual([yes.valid, yes.email, yes.name, yes.subscriptionStatus, yes.trialEnd], [true, 'maria@example.com', 'Maria Lopez', 'trialing', END])
  const other = plan.judgeSignup(list(), 'someone-else-1')
  assert.deepEqual([other.valid, other.retry], [false, true], 'Whop may be a moment behind')
  const card = plan.judgeSignup(list({ status: 'drafted' }), META.signup_id)
  assert.deepEqual([card.valid, card.retry], [false, true], 'still at the card step')
  for (const status of ['canceled', 'expired', 'past_due']) assert.deepEqual([plan.judgeSignup(list({ status }), META.signup_id).valid, plan.judgeSignup(list({ status }), META.signup_id).retry], [false, false], status)
  const twice = [oldMembership({ id: 'mem_0', status: 'drafted' }), oldMembership()].map(plan.readMembership)
  assert.equal(plan.judgeSignup(twice, META.signup_id).membershipId, 'mem_1')
  for (const id of ['signup_', 'signup_abc/../x', 'signup_<script>', 'pay_abcDEF123']) assert.equal(plan.SIGNUP_SESSION_ID.test(id), false, id)
  assert.equal(plan.SIGNUP_SESSION_ID.test(plan.signupSessionId(META.signup_id)), true)
})

test('an email alone finds its newest running membership, whatever the capitals', () => {
  const list = [oldMembership({ id: 'mem_old', status: 'canceled', created_at: '2026-01-01T00:00:00Z' }), oldMembership()].map(plan.readMembership)
  assert.equal(plan.judgeEmail(list, ' MARIA@example.com').membershipId, 'mem_1')
  assert.equal(plan.judgeEmail(list, 'someone@else.com').valid, false)
  assert.equal(plan.judgeEmail(list.slice(0, 1), 'maria@example.com').valid, false)
})

test('one trial per person: an account or a used trial is turned away, someone from a plan sold elsewhere is not', () => {
  const list = (over) => [plan.readMembership(oldMembership(over))]
  for (const status of ['trialing', 'active', 'past_due']) assert.equal(plan.startRefusal(list({ status }), 'maria@example.com'), plan.ALREADY_A_MEMBER, status)
  for (const status of ['canceled', 'expired']) assert.equal(plan.startRefusal(list({ status }), 'Maria@example.com'), plan.TRIAL_USED, status)
  assert.equal(plan.startRefusal(list({ status: 'canceled', plan: { id: 'plan_theOldOne' }, metadata: {} }), 'maria@example.com'), null)
  // Whop would charge these the full $297 today, on a page that says $0.
  for (const id of [...WHOP_FREE_PLANS, WHOP_DOLLAR_PLAN]) assert.equal(plan.startRefusal(list({ status: 'canceled', plan: { id }, metadata: {} }), 'maria@example.com'), plan.TRIAL_USED, id)
  assert.equal(plan.startRefusal(list({ status: 'drafted', metadata: {} }), 'maria@example.com'), null, 'opened the checkout once, never joined')
  assert.equal(plan.startRefusal(list({}), 'other@example.com'), null)
  assert.equal(plan.startRefusal([], 'maria@example.com'), null)
})

const NOW = Date.parse('2026-12-28T19:00:00Z')
const body = (over = {}) => ({ name: 'Maria  Lopez', email: 'Maria@Example.com', phone: '(512) 555-0123', signup_id: META.signup_id, terms_accepted_at: '2026-12-28T18:59:58.000Z', terms_version: '2026-12-24', terms_text: '$1 today for my first 30 days, then $297 per month', device_id: 'HnGkOifamdCsCu8ijzi4Qg', ...over })
const readStart = (over, o = {}) => plan.readStart(body(over), { now: NOW, ip: '203.0.113.7', userAgent: 'Test/1.0', ...o })

test('a start keeps who, what they agreed to, and when', () => {
  const { ok, start } = readStart()
  assert.equal(ok, true)
  assert.deepEqual(start, {
    v: 1, signupId: META.signup_id, name: 'Maria Lopez', email: 'maria@example.com', phone: '(512) 555-0123', firstAt: '2026-12-28T19:00:00.000Z', at: '2026-12-28T19:00:00.000Z',
    terms: { version: '2026-12-24', text: '$1 today for my first 30 days, then $297 per month', acceptedAt: '2026-12-28T18:59:58.000Z' },
    ip: '203.0.113.7', userAgent: 'Test/1.0', deviceId: 'HnGkOifamdCsCu8ijzi4Qg',
  })
  assert.deepEqual(plan.parseStart(JSON.stringify(start)), start)
  assert.equal(plan.parseStart('{"v":1}'), null)
  assert.equal(plan.parseStart('not json'), null)
})

test('a start without the terms, a real email or a phone is refused with words for the person', () => {
  for (const [over, words] of [
    [{ name: '' }, /full name/], [{ email: 'maria' }, /email/], [{ phone: '555-0123' }, /phone/],
    [{ terms_accepted_at: null }, /Terms/], [{ terms_text: '' }, /Terms/], [{ signup_id: '<script>' }, /refresh/],
  ]) {
    const out = readStart(over)
    assert.equal(out.ok, false)
    assert.match(out.error, words)
  }
  assert.equal(plan.readStart(null, { now: NOW, ip: null, userAgent: null }).ok, false)
  assert.equal(readStart({ name: 'x'.repeat(5000) }).start.name.length, 120, 'nothing endless is kept')
  assert.equal(readStart({ device_id: 'a b' }).start.deviceId, null)
})

test('"didn\'t finish" is for people half an hour to a day after starting who have no membership', () => {
  const MIN = 60_000
  const s = (email, minutesAgo, over = {}) => ({ ...readStart({ email }, { now: NOW - minutesAgo * MIN }).start, signupId: `id-${email}`, ...over })
  const starts = [s('ready@x.co', 40), s('fresh@x.co', 20), s('old@x.co', 25 * 60), s('paid@x.co', 40), s('paid-elsewhere@x.co', 40, { signupId: META.signup_id }), s('left@x.co', 40)]
  const members = [
    oldMembership({ id: 'mem_a', user: { email: 'paid@x.co' }, metadata: {} }),
    oldMembership({ id: 'mem_b', user: { email: 'their-whop-account@x.co' } }),
    oldMembership({ id: 'mem_c', status: 'canceled', user: { email: 'left@x.co' }, metadata: {} }),
  ].map(plan.readMembership)
  const due = plan.unfinishedStarts(starts, members, { now: NOW, afterMs: 30 * MIN, maxAgeMs: 24 * 60 * MIN })
  assert.deepEqual(due.map((x) => x.email), ['ready@x.co', 'left@x.co'])
})

test("the team's text: who, free or $1, when the $297 comes, and what went wrong", () => {
  const text = (over) => plan.trialSignupText({ name: 'Maria Lopez', email: 'maria@example.com', trialEnd: END, paidTrial: false, bankChecked: true, welcomeMissed: null, link: 'https://hub.example/payments', ...over })
  assert.equal(text(), 'Genisys: New sign-up! Maria Lopez (maria@example.com) started the 30-day free trial on Whop; the $297 charge is Jan 23. https://hub.example/payments')
  assert.equal(text({ paidTrial: true }), 'Genisys: New sign-up! Maria Lopez (maria@example.com) paid $1 on Whop and started their first 30 days; the $297 charge is Jan 23. https://hub.example/payments')
  assert.match(text({ bankChecked: false }), /Their bank skipped the 3D Secure check\./)
  assert.match(text({ welcomeMissed: 'there is no phone number on the sign-up' }), /Their welcome text didn't go out: there is no phone number on the sign-up\./)
  assert.match(text({ name: null }), /New sign-up! maria@example\.com started/)
})

test('only sign-ups from the page are welcomed, not a payment link of an older plan', () => {
  assert.equal(plan.fromSignupPage(plan.readMembership(newMembership({ metadata: {} }))), true)
  assert.equal(plan.fromSignupPage(plan.readMembership(newMembership({ variant_id: 'plan_theOldOne' }))), true)
  assert.equal(plan.fromSignupPage(plan.readMembership(newMembership({ variant_id: 'plan_theOldOne', metadata: null }))), false)
})
