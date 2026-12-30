import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The "didn't finish signing up" text (src/lib/signup-nudge-plan.ts): which Stripe checkouts count
// as unfinished, when a text may go, and what it says. Sending it is tests/stripe-signup-alerts.test.mjs's.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shared = new Map()

/** A src module; its src imports load for real (pure modules). */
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

const plan = loadTs(join(root, 'src/lib/signup-nudge-plan.ts'))
// 2 PM Eastern on a winter weekday.
const NOW = Date.parse('2026-12-01T19:00:00Z')
const MIN = 60_000
const secs = (ms) => Math.floor(ms / 1000)

test('the text for the free trial: from Ethan, $0 today, the checkout link, and a call for anyone with questions', () => {
  assert.equal(
    plan.signupNudgeText('Maria Lopez', 'stripe'),
    [
      "Hey Maria, it's Ethan from Lead Genisys. Saw you didn't finish signing up. Let's get you booking more jobs! It's $0 today, free for 30 days, cancel anytime:",
      'https://free.leadgenisys.com/signup',
      '',
      'Questions first? Book a quick call with me:',
      'https://contractors.leadgenisys.com',
      '',
      'Reply STOP to opt out.',
    ].join('\n'),
  )
  assert.match(plan.signupNudgeText('ABC Roofing LLC'), /^Hey there, /)
  assert.match(plan.signupNudgeText(null), /^Hey there, /)
  assert.match(plan.signupNudgeText('JOSE GARCIA'), /^Hey Jose, /)
})

test('plain characters only, so it stays the cheap SMS encoding', () => {
  assert.match(plan.signupNudgeText('Maximiliano Bartholomew'), /^[\x20-\x7E\n]+$/)
})

test('texts go out between 11 AM and 8 PM Eastern: inside 8 AM to 9 PM anywhere in the mainland US', () => {
  const et = (iso) => plan.nudgeHoursOk(Date.parse(iso))
  assert.equal(et('2026-12-01T15:59:00Z'), false, '10:59 AM EST')
  assert.equal(et('2026-12-01T16:00:00Z'), true, '11 AM EST (8 AM Pacific)')
  assert.equal(et('2026-12-02T00:59:00Z'), true, '7:59 PM EST')
  assert.equal(et('2026-12-02T01:00:00Z'), false, '8 PM EST')
  assert.equal(et('2026-07-01T15:00:00Z'), true, '11 AM EDT in summer')
  assert.equal(et('2026-07-01T14:59:00Z'), false, '10:59 AM EDT')
  assert.equal(et('2026-12-01T08:00:00Z'), false, '3 AM')
})

const checkout = (id, over = {}) => ({ id, object: 'checkout.session', mode: 'subscription', status: 'open', livemode: true, created: secs(NOW - 40 * MIN), customer: `cus_${id}`, ...over })
const SINCE = NOW - 6 * 60 * MIN

test('an unfinished checkout counts once it has been open half an hour, until Stripe closes it a day later', () => {
  const list = {
    data: [
      checkout('ready'),
      checkout('fresh', { created: secs(NOW - 20 * MIN) }),
      checkout('old', { created: secs(NOW - 25 * 60 * MIN) }),
      checkout('before', { created: secs(SINCE - MIN) }),
      checkout('done', { status: 'complete' }),
      checkout('expired', { status: 'expired' }),
      checkout('payment', { mode: 'payment' }),
      checkout('test', { livemode: false }),
    ],
  }
  const out = plan.unfinishedCheckouts(list, { sinceMs: SINCE, now: NOW })
  assert.deepEqual(out.map((u) => u.customerId), ['cus_ready'])
  assert.equal(out[0].sessionId, 'ready')
})

test('someone who finished on another try is left out, and one try per person is kept (their newest)', () => {
  const list = {
    data: [
      checkout('a1', { customer: 'cus_A', created: secs(NOW - 50 * MIN) }),
      checkout('a2', { customer: 'cus_A', created: secs(NOW - 35 * MIN) }),
      checkout('b1', { customer: 'cus_B' }),
      checkout('b2', { customer: 'cus_B', status: 'complete', created: secs(NOW - 10 * MIN) }),
    ],
  }
  const out = plan.unfinishedCheckouts(list, { sinceMs: SINCE, now: NOW })
  assert.deepEqual(out.map((u) => [u.customerId, u.sessionId]), [['cus_A', 'a2']])
  assert.deepEqual(plan.unfinishedCheckouts(null, { sinceMs: SINCE, now: NOW }), [])
})

test('an unfinished $1 card check counts like the $0 checkout; other payments never do', () => {
  const hold = { mode: 'payment', metadata: { purpose: 'trial_card_verification' } }
  const list = {
    data: [
      checkout('c1', { customer: 'cus_C', ...hold }),
      checkout('d1', { customer: 'cus_D', ...hold }),
      checkout('d2', { customer: 'cus_D', ...hold, status: 'complete', created: secs(NOW - 10 * MIN) }),
      checkout('e1', { customer: 'cus_E', mode: 'payment', metadata: {} }),
    ],
  }
  assert.deepEqual(plan.unfinishedCheckouts(list, { sinceMs: SINCE, now: NOW }).map((u) => u.customerId), ['cus_C'])
})

test('the phone they typed, any US way; no phone or a foreign one means no text', () => {
  for (const typed of ['(512) 555-0123', '512.555.0123', '+1 512 555 0123']) {
    const p = plan.planSignupNudge({ phone: typed, name: 'Maria Lopez' })
    assert.equal(p.send, true, typed)
    assert.equal(p.to, '+15125550123')
    assert.deepEqual([p.firstName, p.lastName], ['Maria', 'Lopez'])
    assert.equal(p.message, plan.signupNudgeText('Maria Lopez'))
  }
  assert.deepEqual(plan.planSignupNudge({ phone: null, name: 'Maria' }), { send: false, why: 'there is no phone number on the sign-up' })
  assert.equal(plan.planSignupNudge({ phone: '+44 20 7946 0958', name: 'Maria' }).send, false)
})

// ---- the follow-ups: days 2 and 5 after the first text ----

test('the follow-ups: Ethan again on day 2, a last one on day 5, each with both links and STOP', () => {
  assert.equal(
    plan.signupFollowUpText(0, 'Maria Lopez', 'stripe'),
    [
      'Hey Maria, Ethan again from Lead Genisys. Your free month is still open: 30 days free, $0 today, cancel anytime. Finish signing up here:',
      'https://free.leadgenisys.com/signup',
      '',
      'Rather see how it works first? Grab a quick call with me:',
      'https://contractors.leadgenisys.com',
      '',
      'Reply STOP to opt out.',
    ].join('\n'),
  )
  assert.equal(
    plan.signupFollowUpText(1, 'Maria Lopez', 'stripe'),
    [
      'Hey Maria, last one from me (Ethan at Lead Genisys). If booking more jobs is on your list this month, your free 30 days is still here:',
      'https://free.leadgenisys.com/signup',
      '',
      "Or book a quick call and I'll walk you through it:",
      'https://contractors.leadgenisys.com',
      '',
      'Reply STOP to opt out.',
    ].join('\n'),
  )
  for (const step of [0, 1]) {
    assert.match(plan.signupFollowUpText(step, 'ABC Roofing LLC'), /^Hey there, /)
    assert.match(plan.signupFollowUpText(step, 'Maximiliano Bartholomew'), /^[\x20-\x7E\n]+$/, 'plain characters only')
    assert.notEqual(plan.signupFollowUpText(step, 'Maria'), plan.signupNudgeText('Maria'), 'not the first text again')
  }
  assert.deepEqual(plan.FOLLOW_UP_DAYS, [2, 5])
})

const DAY = 24 * 60 * MIN
const FIRST = '2026-12-01T18:32:00.000Z'
const run = (over = {}) => ({ sent: [FIRST], skipped: [], ...over })
const at = (days, extraMs = 0) => Date.parse(FIRST) + days * DAY + extraMs

test('each follow-up is due on its day and for two days after; then it is passed over; then the run is done', () => {
  assert.deepEqual(plan.nextFollowUp(run(), at(0, 60 * MIN)), { kind: 'wait', dueAt: '2026-12-03T18:32:00.000Z' })
  assert.deepEqual(plan.nextFollowUp(run(), at(2)), { kind: 'send', step: 0 })
  assert.deepEqual(plan.nextFollowUp(run(), at(3, 23 * 60 * MIN)), { kind: 'send', step: 0 }, 'nearly two days late still goes')
  const late = plan.nextFollowUp(run(), at(4, MIN))
  assert.equal(late.kind, 'skip', 'more than two days late is passed over')
  assert.equal(late.step, 0)
  assert.match(late.why, /2026-12-03/)
  const second = run({ sent: [FIRST, '2026-12-03T18:35:00.000Z'] })
  assert.deepEqual(plan.nextFollowUp(second, at(4)), { kind: 'wait', dueAt: '2026-12-06T18:32:00.000Z' })
  assert.deepEqual(plan.nextFollowUp(second, at(5)), { kind: 'send', step: 1 })
  assert.deepEqual(plan.nextFollowUp(run({ skipped: [{ step: 0, why: 'late' }] }), at(5)), { kind: 'send', step: 1 }, 'a passed-over day 2 still gets its day 5')
  assert.deepEqual(plan.nextFollowUp(run({ sent: [FIRST, '2026-12-03T18:35:00.000Z', '2026-12-06T18:35:00.000Z'] }), at(5, MIN)), { kind: 'done' })
  assert.deepEqual(plan.nextFollowUp(run({ skipped: [{ step: 0, why: 'late' }, { step: 1, why: 'late' }] }), at(9)), { kind: 'done' })
})

test('a stored run reads back; anything unreadable is null', () => {
  const stored = { v: 1, customerId: 'cus_1', sessionId: 'cs_1', to: '+15125550123', name: 'Maria Lopez', firstName: 'Maria', lastName: 'Lopez', contactId: 'contact_1', sent: [FIRST], skipped: [] }
  assert.deepEqual(plan.readNudgeSequence(JSON.stringify(stored)), stored)
  assert.deepEqual(plan.readNudgeSequence(stored), stored)
  assert.deepEqual(plan.readNudgeSequence(JSON.stringify({ ...stored, skipped: [{ step: 0, why: 'late' }] })).skipped, [{ step: 0, why: 'late' }])
  assert.equal(plan.readNudgeSequence('not json'), null)
  assert.equal(plan.readNudgeSequence(JSON.stringify({ ...stored, v: 2 })), null)
  assert.equal(plan.readNudgeSequence(JSON.stringify({ ...stored, sent: [] })), null)
  assert.equal(plan.readNudgeSequence(JSON.stringify({ ...stored, sent: ['yesterday'] })), null)
  assert.equal(plan.readNudgeSequence(JSON.stringify({ ...stored, to: '' })), null)
  assert.equal(plan.signupPhoneKey('(512) 555-0123'), '+15125550123')
  assert.equal(plan.signupPhoneKey('+44 20 7946 0958'), null)
  assert.equal(plan.signupPhoneKey(null), null)
})

// ---- $1 for the first 30 days (Tagada) ----

test('while the page sells the $1 month, no text says free or $0, and each names what comes after', () => {
  assert.equal(
    plan.signupNudgeText('Maria Lopez', 'tagada').split('\n')[0],
    "Hey Maria, it's Ethan from Lead Genisys. Saw you didn't finish signing up. Let's get you booking more jobs! It's $1 for your first 30 days, then $297/mo, cancel anytime:",
  )
  for (const text of [plan.signupNudgeText('Maria Lopez', 'tagada'), plan.signupFollowUpText(0, 'Maria Lopez', 'tagada'), plan.signupFollowUpText(1, 'Maria Lopez', 'tagada')]) {
    // The page's own address is free.leadgenisys.com.
    assert.doesNotMatch(text.replaceAll('free.leadgenisys.com', ''), /\bfree\b|\$0/i)
    assert.match(text, /\$1\b/)
    assert.ok(text.includes('https://free.leadgenisys.com/signup'))
    assert.match(text, /^[\x20-\x7E\n]+$/, 'plain characters only')
  }
})

test('the free trial on Whop reads like the one on Stripe, and never mentions $1', () => {
  for (const words of [(o) => plan.signupNudgeText('Maria', o), (o) => plan.signupFollowUpText(0, 'Maria', o), (o) => plan.signupFollowUpText(1, 'Maria', o)]) {
    assert.equal(words('whop'), words('stripe'))
    assert.doesNotMatch(words('whop'), /\$1\b/)
  }
  assert.match(plan.signupNudgeText('Maria', 'whop'), /It's \$0 today, free for 30 days, cancel anytime:/)
})

test('texts use the offer that is live unless told otherwise', () => {
  const { SIGNUP_OFFER } = loadTs(join(root, 'src/lib/signup-offer.ts'))
  assert.equal(plan.signupNudgeText('Maria'), plan.signupNudgeText('Maria', SIGNUP_OFFER))
  assert.equal(plan.signupFollowUpText(0, 'Maria'), plan.signupFollowUpText(0, 'Maria', SIGNUP_OFFER))
})
