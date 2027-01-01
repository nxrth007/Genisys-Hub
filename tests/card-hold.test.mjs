import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The $1 card check for the free trial on Tagada (src/lib/card-hold*.ts, tagada-pay.ts): approve, see nothing
// was collected, cancel, see it's cancelled, start the trial. Against a stand-in Tagada; nothing leaves here.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
function load(relPath, stubs = {}, seen = new Map()) {
  if (seen.has(relPath)) return seen.get(relPath).exports
  const absPath = join(root, relPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const m = { exports: {} }
  seen.set(relPath, m)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => (stubs[id] ? stubs[id] : id.startsWith('@/') ? load(`src/${id.slice(2)}.ts`, stubs, seen) : id.startsWith('.') ? load(join(dirname(relPath), `${id}.ts`), stubs, seen) : localRequire(id))
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const MIN = 60_000
const DAY = 86_400_000
const STORE = 'store_b8157330bf18'
const SIGNUP = 'signup-maria-1'
const plan = load('src/lib/card-hold-plan.ts')

class TagadaUnavailable extends Error {}
class TagadaRefused extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code }
}

/** A Hub with a stand-in Tagada. `o` says how Tagada and the bank behave. */
function setup(o = {}) {
  const log = []
  const rows = new Map()
  const out = { log, rows, texts: [], emails: [], subs: [], payments: new Map() }
  const state = { funding: 'credit', bank: 'approve', start: { signupId: SIGNUP, email: 'maria@example.com', name: 'Maria Lopez', phone: '(512) 555-0123', at: new Date().toISOString() }, ...o }
  const matches = (row, where) =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'OR') return v.some((w) => matches(row, w))
      if (v && typeof v === 'object' && !(v instanceof Date)) {
        if ('in' in v) return v.in.includes(row[k])
        if ('not' in v) return row[k] !== v.not
        return row[k] != null && (!v.lt || row[k] < v.lt) && (!v.gt || row[k] > v.gt) && (!v.lte || row[k] <= v.lte)
      }
      return (row[k] ?? null) === v
    })
  const cardHold = {
    create: async ({ data }) => {
      const row = { id: `hold${rows.size + 1}`, state: 'open', releaseTries: 0, trialTries: 0, releasedAt: null, subscriptionId: null, leaseUntil: null, remindedAt: null, toldAt: null, nextChargeAt: null, createdAt: new Date(state.now ?? Date.now()), updatedAt: new Date(), ...data }
      rows.set(row.id, row)
      return { ...row }
    },
    findMany: async ({ where }) => [...rows.values()].filter((r) => matches(r, where)).reverse().map((r) => ({ ...r })),
    findUniqueOrThrow: async ({ where }) => ({ ...rows.get(where.id) }),
    update: async ({ where, data }) => ({ ...Object.assign(rows.get(where.id), data) }),
    updateMany: async ({ where, data }) => {
      const hit = [...rows.values()].filter((r) => matches(r, where))
      hit.forEach((r) => Object.assign(r, data))
      return { count: hit.length }
    },
  }
  const pay = {
    TagadaRefused,
    getPaymentMethod: async (id) => (log.push('card'), { id, card: { funding: state.funding, brand: 'visa', last4: '4242' } }),
    createCustomer: async () => (log.push('customer'), { id: 'cus_1' }),
    createHold: async (b) => {
      log.push('hold')
      const p = { id: `pay_${out.payments.size + 1}`, status: 'requires_payment_method', amount: b.cents, currency: 'USD', store: STORE, amount_captured: 0, client_secret: 'secret', payment_method: null }
      out.payments.set(p.id, p)
      out.asked = b
      return { ...p }
    },
    getPayment: async (id) => {
      log.push('read')
      if (state.down) throw new TagadaUnavailable('Tagada is down')
      return { ...out.payments.get(id) }
    },
    cancelHold: async (id) => {
      log.push('cancel')
      const p = out.payments.get(id)
      if (state.cancel === 'down') throw new TagadaUnavailable('Tagada is down')
      if (state.cancel === 'refuse') throw new TagadaRefused('Tagada answered 409 (payment_not_cancelable): no', 409, 'payment_not_cancelable')
      if (state.cancel !== 'slow') p.status = 'canceled'
      return { ...p }
    },
    createTrial: async (b) => {
      log.push('trial')
      if (state.trial === 'down') throw new TagadaUnavailable('Tagada is down')
      const sub = { id: `sub_${out.subs.length + 1}`, status: 'active', customerId: b.customer, customer: { email: 'maria@example.com' }, priceId: b.priceId, trial: true, trialEnd: new Date(Date.now() + b.days * DAY).toISOString(), createdAt: new Date().toISOString(), amount: 29700, metadata: b.metadata }
      out.subs.push(sub)
      out.trial = b
      if (state.trial === 'lost') { state.trial = 'ok'; throw new TagadaUnavailable("Tagada didn't answer in time") }
      return sub
    },
  }
  const lib = load('src/lib/card-hold.ts', {
    '@/lib/prisma': { prisma: { cardHold } },
    '@/lib/tagada-pay': pay,
    '@/lib/tagada': { TAGADA_STORE: STORE, TagadaUnavailable, listTagadaSubscriptionsRaw: async () => out.subs, getTagadaSubscriptionRaw: async (id) => out.subs.find((s) => s.id === id) ?? null },
    '@/lib/whop-signup': { findStart: async (email) => (email.toLowerCase() === state.start?.email ? state.start : null) },
    '@/lib/team-sms': { textTeam: async (m) => void out.texts.push(m) },
    '@/lib/gmail': { sendEmail: async (m) => void out.emails.push(m) },
    '@/lib/hub-alerts': { hubLink: (p) => `https://hub.example${p}` },
  })
  lib.LOOK.everyMs = 1
  /** The page: the bank answers their confirmation. */
  const confirm = (id, over = {}) => Object.assign(out.payments.get(id), state.bank === 'approve' ? { status: 'requires_capture', payment_method: 'inst_card1' } : { status: 'failed', last_outcome: { reason: state.bank } }, over)
  const begin = (over = {}) => lib.startHold({ signupId: SIGNUP, email: 'maria@example.com', instrument: 'inst_card1', ip: '1.2.3.4', userAgent: 'x', ...over }, 'live')
  return { ...out, out, state, lib, confirm, begin }
}

// --- The rule that matters most ----------------------------------------------

test('nothing in the Hub can collect the $1: no code calls Tagada’s capture, refund or a charge', () => {
  const files = []
  const walk = (dir) => readdirSync(dir).forEach((f) => { const p = join(dir, f); if (f === 'generated') return; if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p) })
  walk(join(root, 'src'))
  const talks = files.filter((f) => /api\.tagada\.io|tagada-pay'|payments-v3/.test(readFileSync(f, 'utf8')))
  assert.ok(talks.some((f) => f.endsWith('tagada-pay.ts')))
  for (const f of talks) {
    const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
    assert.ok(!/\/capture\b|capturePayment|\/refunds?\b|\/rebill\b|payments\/process|captur\w*\(/i.test(code), `${f} could move money`)
    assert.ok(!/capture_method:\s*'automatic'/.test(code), `${f} makes a payment that collects by itself`)
  }
  const asks = readFileSync(join(root, 'src/lib/tagada-pay.ts'), 'utf8')
  assert.equal(asks.match(/capture_method: 'manual'/g).length, 1)
  assert.equal(asks.match(/\/payments`, \{/g).length, 1, 'one place makes a payment')
  assert.equal(plan.HOLD_CENTS, 100)
})

test('it is switched off: the page sells on Whop, and test cards are refused too', () => {
  const offer = load('src/lib/signup-offer.ts')
  assert.equal(offer.SIGNUP_OFFER, 'whop')
  assert.equal(offer.CARD_HOLD_TEST, false)
  assert.equal(offer.costsDollar('tagada-free'), false, 'the texts say free, because it is')
})

// --- Start to finish ---------------------------------------------------------

test('a good card: checked, $1 approved, cancelled, seen cancelled, then the trial, in that order', async () => {
  const t = setup()
  const began = await t.begin()
  assert.deepEqual([began.ok, began.clientSecret], [true, 'secret'])
  assert.deepEqual(t.log, ['card', 'customer', 'hold'], 'the card is looked at before any $1 exists')
  assert.equal(t.out.asked.cents, 100)
  t.confirm('pay_1')
  t.log.length = 0
  assert.deepEqual(await t.lib.finishSignup(SIGNUP, 'live'), { is: 'done', sessionId: `signup_${SIGNUP}` })
  assert.deepEqual(t.log, ['read', 'cancel', 'trial'])
  const h = t.rows.get('hold1')
  assert.ok(h.releasedAt && h.approvedAt && h.subscriptionId === 'sub_1' && h.leaseUntil === null)
  assert.equal(t.out.payments.get('pay_1').amount_captured, 0)
  assert.deepEqual([t.out.trial.priceId, t.out.trial.days, t.out.trial.instrument], ['price_b09ec8f29134', 30, 'inst_card1'])
  assert.equal(t.texts.length, 0)
  // Asked again: nothing happens twice.
  t.log.length = 0
  assert.equal((await t.lib.finishSignup(SIGNUP, 'live')).is, 'done')
  assert.deepEqual(await t.begin(), { ok: true, done: true })
  assert.deepEqual(t.log, [])
})

test('a prepaid card is refused before the bank is asked; one Tagada can’t name is let in', async () => {
  const t = setup({ funding: 'prepaid' })
  assert.deepEqual(await t.begin(), { ok: false, words: plan.PREPAID_WORDS, prepaid: true })
  assert.deepEqual(t.log, ['card'])
  assert.equal(t.rows.size, 0)
  assert.equal((await setup({ funding: null }).begin()).ok, true)
  assert.equal((await setup({ funding: 'debit' }).begin()).ok, true)
})

test('swapping in a prepaid card after the check: the $1 is let go and there is no trial', async () => {
  const t = setup()
  await t.begin()
  t.state.funding = 'prepaid'
  t.confirm('pay_1', { payment_method: 'inst_other' })
  assert.deepEqual(await t.lib.finishSignup(SIGNUP, 'live'), { is: 'no', words: plan.PREPAID_WORDS })
  assert.ok(t.rows.get('hold1').releasedAt)
  assert.ok(!t.log.includes('trial'))
})

test('the bank says no: plain words, no trial, and they can try another card', async () => {
  const t = setup({ bank: 'insufficient_funds' })
  await t.begin()
  t.confirm('pay_1')
  const no = await t.lib.finishSignup(SIGNUP, 'live')
  assert.match(no.words, /didn't approve this card, so nothing was charged/)
  t.state.bank = 'approve'
  assert.equal((await t.begin()).ok, true)
  t.confirm('pay_2')
  assert.equal((await t.lib.finishSignup(SIGNUP, 'live')).is, 'done')
  assert.equal(t.log.filter((x) => x === 'customer').length, 1, 'the same customer')
  assert.equal(t.log.filter((x) => x === 'trial').length, 1)
})

test('if anything was collected, nobody is signed up on it and the team hears at once', async () => {
  for (const over of [{ status: 'succeeded', amount_captured: 100 }, { status: 'requires_capture', amount_captured: 100 }, { status: 'requires_capture', amount_captured: undefined }, { status: 'requires_capture', amount: 29700 }]) {
    const t = setup()
    await t.begin()
    t.confirm('pay_1', over)
    assert.equal((await t.lib.finishSignup(SIGNUP, 'live')).is, 'no')
    assert.ok(!t.log.includes('trial'))
    assert.equal(t.texts.length, 1)
    assert.match(t.texts[0], /Check the \$1 card check for Maria Lopez .* in Tagada now/)
  }
})

// --- When something is slow or down ------------------------------------------

test('the cancel doesn’t go through: they get in, the Hub keeps trying, and the team is told once', async () => {
  for (const cancel of ['down', 'refuse', 'slow']) {
    const t = setup({ cancel })
    await t.begin()
    t.confirm('pay_1')
    assert.equal((await t.lib.finishSignup(SIGNUP, 'live')).is, 'done', cancel)
    assert.equal(t.rows.get('hold1').releasedAt, null)
    for (let i = 0; i < 4; i++) await t.lib.sweepHolds(Date.now())
    assert.equal(t.texts.length, 1, cancel)
    assert.match(t.texts[0], /hasn't cancelled yet.*Nothing was collected, and the Hub keeps trying/)
    t.state.cancel = 'ok'
    await t.lib.sweepHolds(Date.now())
    assert.ok(t.rows.get('hold1').releasedAt)
    assert.equal(t.log.filter((x) => x === 'trial').length, 1)
  }
})

test('they close the page after the bank says yes: the sweep lets the $1 go and starts the trial', async () => {
  const t = setup({ now: Date.now() - 5 * MIN })
  await t.begin()
  t.confirm('pay_1')
  assert.equal(await t.lib.sweepHolds(Date.now()), 1)
  const h = t.rows.get('hold1')
  assert.ok(h.releasedAt && h.subscriptionId)
})

test('approved but only seen a day later: the $1 is let go, and no trial starts behind their back', async () => {
  const t = setup({ now: Date.now() - 2 * DAY, start: { signupId: SIGNUP, email: 'maria@example.com', name: 'Maria Lopez', phone: null, at: new Date().toISOString() } })
  await t.begin()
  t.confirm('pay_1')
  await t.lib.sweepHolds(Date.now())
  assert.deepEqual([t.rows.get('hold1').state, !!t.rows.get('hold1').releasedAt, t.log.includes('trial')], ['late', true, false])
})

test('Tagada’s answer to "start the trial" is lost: it looks first, so there are never two', async () => {
  const t = setup({ trial: 'lost' })
  await t.begin()
  t.confirm('pay_1')
  assert.equal((await t.lib.finishSignup(SIGNUP, 'live')).is, 'waiting')
  assert.equal((await t.lib.finishSignup(SIGNUP, 'live')).is, 'done')
  assert.equal(t.out.subs.length, 1)
})

test('the trial won’t start: the form still opens for them, and the team is told once', async () => {
  const t = setup({ trial: 'down' })
  await t.begin()
  t.confirm('pay_1')
  await t.lib.finishSignup(SIGNUP, 'live')
  const may = await t.lib.holdMember(`signup_${SIGNUP}`)
  assert.deepEqual([may.valid, may.email, may.subscriptionStatus], [true, 'maria@example.com', 'trialing'])
  for (let i = 0; i < 4; i++) await t.lib.sweepHolds(Date.now())
  assert.equal(t.texts.length, 1)
  assert.match(t.texts[0], /Tagada didn't start the trial/)
})

test('two at once: the $1 is cancelled once and one trial starts', async () => {
  const t = setup()
  await t.begin()
  t.confirm('pay_1')
  await Promise.all([t.lib.finishHold('hold1'), t.lib.finishHold('hold1'), t.lib.finishHold('hold1')])
  assert.deepEqual([t.log.filter((x) => x === 'cancel').length, t.out.subs.length], [1, 1])
})

// --- Who may start, and who may onboard --------------------------------------

test('a start needs the sign-up the Hub was told about, and only so many cards', async () => {
  const t = setup()
  assert.equal((await t.begin({ email: 'stranger@example.com' })).ok, false)
  assert.equal((await t.begin({ signupId: 'someone-elses-id' })).ok, false)
  assert.deepEqual(t.log, [])
  for (let i = 0; i < 6; i++) assert.equal((await t.begin()).ok, true)
  assert.deepEqual(await t.begin(), { ok: false, words: plan.TOO_MANY_WORDS })
})

test('the onboarding form: a Whop sign-up isn’t ours to answer, a declined or test one may not onboard', async () => {
  const t = setup({ bank: 'do_not_honor' })
  assert.equal(await t.lib.holdMember('signup_someone-on-whop'), null)
  await t.begin()
  t.confirm('pay_1')
  assert.equal((await t.lib.holdMember(`signup_${SIGNUP}`)).valid, false)
  const test = setup()
  await test.lib.startHold({ signupId: 'test-run-0001', email: 'x@example.com', instrument: 'inst_card1', ip: null, userAgent: null }, 'test')
  test.confirm('pay_1')
  assert.equal((await test.lib.finishSignup('test-run-0001', 'test')).is, 'done')
  assert.equal(await test.lib.holdMember('signup_test-run-0001'), null)
})

// --- The email before the first $297 -----------------------------------------

test('a week before the first $297 they get one email with the date, the amount and how to cancel', async () => {
  const noon = Date.parse('2027-01-28T17:00:00Z')
  const t = setup()
  await t.begin()
  t.confirm('pay_1')
  await t.lib.finishSignup(SIGNUP, 'live')
  const h = t.rows.get('hold1')
  const ends = (ms) => { h.nextChargeAt = new Date(ms); t.out.subs[0].trialEnd = new Date(ms).toISOString() }
  ends(noon + 8 * DAY)
  assert.equal(await t.lib.remindTrialsEnding(noon), 0)
  ends(noon + 6 * DAY)
  assert.equal(await t.lib.remindTrialsEnding(noon - 12 * 60 * MIN), 0, 'not at midnight')
  // Given more time in Tagada since: it waits for the new date.
  t.out.subs[0].trialEnd = new Date(noon + 20 * DAY).toISOString()
  assert.equal(await t.lib.remindTrialsEnding(noon), 0)
  ends(noon + 6 * DAY)
  assert.equal(await t.lib.remindTrialsEnding(noon), 1)
  assert.equal(await t.lib.remindTrialsEnding(noon + MIN), 0)
  assert.equal(t.emails[0].subject, 'Your free trial ends February 3')
  assert.match(t.emails[0].body, /Hi Maria,[\s\S]*charged \$297[\s\S]*reply "cancel"/i)
  const gone = setup()
  await gone.begin()
  gone.confirm('pay_1')
  await gone.lib.finishSignup(SIGNUP, 'live')
  gone.rows.get('hold1').nextChargeAt = new Date(noon + 3 * DAY)
  gone.out.subs[0].status = 'canceled'
  assert.equal(await gone.lib.remindTrialsEnding(noon), 0, 'not to someone who cancelled')
})

test('the team’s text says it’s free, and when the $297 is', () => {
  const text = (over) => plan.freeTrialText({ name: 'Maria Lopez', email: 'maria@example.com', nextCharge: '2027-02-03T17:00:00Z', worry: null, cardUnknown: false, welcomeMissed: null, link: 'https://hub.example/payments', ...over })
  assert.equal(text(), 'Genisys: New sign-up! Maria Lopez (maria@example.com) started the 30-day free trial on Tagada; the $297 charge is Feb 3. https://hub.example/payments')
  assert.match(text({ cardUnknown: true }), /Tagada didn't say if their card is prepaid/)
})
