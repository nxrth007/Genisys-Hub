import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The onboarding emails from alex@leadgenisys.com (src/lib/onboarding-email-plan.ts): what the
// welcome and the reminders say, and when each reminder is due.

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

const plan = loadTs(join(root, 'src/lib/onboarding-email-plan.ts'))
const DAY = 24 * 60 * 60_000
const T0 = Date.parse('2026-12-01T15:00:00Z')
const at = (days) => new Date(T0 + days * DAY).toISOString()
const rec = (o = {}) => ({ v: 1, customerId: 'cus_1', email: 'maria@example.com', welcomeAt: null, reminders: [], done: null, ...o })

test('the welcome email signs them in from their checkout and lists what to have handy', () => {
  const m = plan.welcomeEmail({ name: 'maria lopez', email: 'maria@example.com', sessionId: 'cs_live_abc123', trialEnd: '2026-12-31T15:00:00Z' })
  assert.match(m.body, /^Hi Maria,/)
  assert.match(m.body, /runs through December 31/)
  assert.match(m.body, /\(https:\/\/clientonboarding\.leadgenisys\.com\/\?session_id=cs_live_abc123\)/)
  assert.match(m.body, /enter the email you signed up with \(maria@example\.com\)/)
  assert.match(m.body, /logo/)
  assert.doesNotMatch(m.body, /extend/)
})

test('a strange session id is never put in the link', () => {
  assert.equal(plan.onboardingLink('cs_live_abc"><script>'), 'https://clientonboarding.leadgenisys.com/')
  assert.equal(plan.onboardingLink(null), 'https://clientonboarding.leadgenisys.com/')
  assert.match(plan.onboardingLink('order_eeb71cbe959d'), /\?session_id=order_eeb71cbe959d$/)
})

test('a reminder offers a longer trial only a week or more after they signed up', () => {
  const early = plan.reminderEmail({ name: 'Maria', email: 'maria@example.com', signedUpAt: at(0), step: 0, now: T0 + 3 * DAY })
  assert.doesNotMatch(early.body, /extend/)
  const late = plan.reminderEmail({ name: 'Maria', email: 'maria@example.com', signedUpAt: at(0), step: 0, now: T0 + 12 * DAY })
  assert.match(late.body, /Since you signed up on December 1, your free trial has been running/)
  assert.match(late.body, /we can extend your trial/)
  assert.match(late.body, /\(https:\/\/clientonboarding\.leadgenisys\.com\/\)/)
})

test('reminders: days 3, 6 and 10, never within 3 days of the last email, then done', () => {
  const next = (record, days, extra = {}) => plan.nextReminder({ signedUpAt: at(0), record, now: T0 + days * DAY, ...extra })
  const welcomed = rec({ welcomeAt: at(0) })
  assert.deepEqual(next(welcomed, 2.9), { kind: 'wait' })
  assert.deepEqual(next(welcomed, 3), { kind: 'send', step: 0 })
  assert.deepEqual(next(rec({ welcomeAt: at(0), reminders: [at(3)] }), 5.9), { kind: 'wait' })
  assert.deepEqual(next(rec({ welcomeAt: at(0), reminders: [at(3)] }), 6), { kind: 'send', step: 1 })
  assert.deepEqual(next(rec({ welcomeAt: at(0), reminders: [at(3), at(8)] }), 10.5), { kind: 'wait' }, 'three days after the last one')
  assert.deepEqual(next(rec({ welcomeAt: at(0), reminders: [at(3), at(8)] }), 11), { kind: 'send', step: 2 })
  assert.equal(next(rec({ reminders: [at(3), at(6), at(10)] }), 30).kind, 'done')
  assert.equal(next(rec({ done: { at: at(4), why: 'their onboarding form is in' } }), 30).kind, 'done')
})

test('the backlog waits for a person; the catch-up sends their first reminder, then the schedule carries on', () => {
  const backlogBefore = T0 + 20 * DAY
  const now = T0 + 21 * DAY
  assert.deepEqual(plan.nextReminder({ signedUpAt: at(0), record: null, now, backlogBefore }), { kind: 'wait' })
  assert.deepEqual(plan.nextReminder({ signedUpAt: at(0), record: null, now, backlogBefore, catchUp: true }), { kind: 'send', step: 0 })
  const after = rec({ reminders: [at(21)] })
  assert.deepEqual(plan.nextReminder({ signedUpAt: at(0), record: after, now: T0 + 23 * DAY, backlogBefore }), { kind: 'wait' })
  assert.deepEqual(plan.nextReminder({ signedUpAt: at(0), record: after, now: T0 + 24 * DAY, backlogBefore }), { kind: 'send', step: 1 })
  assert.deepEqual(plan.nextReminder({ signedUpAt: at(0), record: after, now: T0 + 24 * DAY, backlogBefore, catchUp: true }), { kind: 'wait' }, 'the catch-up only ever sends a first reminder')
  // Under three days in, the catch-up leaves them alone and the automation has them.
  assert.deepEqual(plan.nextReminder({ signedUpAt: at(19), record: null, now, backlogBefore, catchUp: true }), { kind: 'wait' })
  assert.deepEqual(plan.nextReminder({ signedUpAt: at(19), record: null, now: T0 + 22 * DAY, backlogBefore }), { kind: 'send', step: 0 })
  // Someone who signed up after it started is the automation's.
  assert.deepEqual(plan.nextReminder({ signedUpAt: at(21), record: null, now: T0 + 24 * DAY, backlogBefore }), { kind: 'send', step: 0 })
})

test('reminders go 9 AM to 6 PM Eastern', () => {
  assert.equal(plan.emailHoursOk(Date.parse('2026-12-11T13:59:00Z')), false)
  assert.equal(plan.emailHoursOk(Date.parse('2026-12-11T14:00:00Z')), true)
  assert.equal(plan.emailHoursOk(Date.parse('2026-12-11T22:59:00Z')), true)
  assert.equal(plan.emailHoursOk(Date.parse('2026-12-11T23:00:00Z')), false)
})

test('a record that cannot be read is no record', () => {
  assert.equal(plan.readEmailRecord('nope'), null)
  assert.equal(plan.readEmailRecord(JSON.stringify({ v: 1, customerId: 'cus_1' })), null)
  assert.deepEqual(plan.readEmailRecord(JSON.stringify(rec({ reminders: [at(3), 5] }))).reminders, [at(3)])
})

test('someone who paid $1 on Whop is never told their trial is free, and their payment opens the form', () => {
  const welcome = plan.welcomeEmail({ name: 'maria lopez', email: 'maria@example.com', sessionId: 'pay_abcDEF123', trialEnd: '2027-01-23T15:00:00Z', paidTrial: true })
  assert.match(welcome.body, /Your first 30 days have started and run through January 23\./)
  assert.match(welcome.body, /\?session_id=pay_abcDEF123\)/)
  assert.equal(plan.onboardingLink('signup_f1a394e7-5c99-45ab'), `${plan.onboardingLink(null)}?session_id=signup_f1a394e7-5c99-45ab`)
  const late = plan.reminderEmail({ name: 'Maria', email: 'maria@example.com', signedUpAt: at(0), step: 1, now: T0 + 12 * DAY, paidTrial: true })
  assert.match(late.body, /your first 30 days have been running while we wait/)
  assert.match(late.body, /we can extend your trial so you still get the full 30 days/)
  for (const m of [welcome, late]) assert.doesNotMatch(m.body, /\bfree\b/i)
})
