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

const plan = loadTs(join(root, 'src/lib/stripe-onboarding-plan.ts'))

const TRIAL_END = Math.floor(new Date('2026-12-17T15:00:00Z').getTime() / 1000)
const NOV_1 = Math.floor(new Date('2026-11-01T15:00:00Z').getTime() / 1000)
const price = { id: 'price_live297', object: 'price', unit_amount: 29700, currency: 'usd', recurring: { interval: 'month', interval_count: 1 } }
const subscription = (over = {}) => ({
  id: 'sub_1', object: 'subscription', status: 'trialing', customer: 'cus_1', livemode: true, created: 1_700_000_000, trial_end: TRIAL_END,
  items: { data: [{ price, current_period_end: TRIAL_END }] },
  ...over,
})
const session = (over = {}) => ({
  id: 'cs_live_a1B2c3', object: 'checkout.session', mode: 'subscription', status: 'complete', livemode: true, customer: 'cus_1',
  customer_details: { email: 'Maria@Example.com', name: 'Maria Lopez', phone: '+15125550123' },
  subscription: subscription(),
  ...over,
})

test('a completed trial checkout is a member: email lowercased, the price and first charge known', () => {
  const m = plan.judgeCheckout(session())
  assert.equal(m.valid, true)
  assert.equal(m.email, 'maria@example.com')
  assert.equal(m.name, 'Maria Lopez')
  assert.equal(m.subscriptionStatus, 'trialing')
  assert.equal(m.price, '$297/mo')
  assert.equal(m.trialEnd, '2026-12-17T15:00:00.000Z')
  assert.equal(m.customerId, 'cus_1')
  assert.equal(m.livemode, true)
  assert.equal(plan.judgeCheckout(session({ subscription: subscription({ status: 'active', trial_end: null }) })).subscriptionStatus, 'active')
})

test('a checkout that is open, a one-off payment, unexpanded or whose subscription ended is not', () => {
  assert.deepEqual(plan.judgeCheckout(session({ status: 'open' })), { valid: false, reason: 'checkout open' })
  assert.deepEqual(plan.judgeCheckout(session({ mode: 'payment' })), { valid: false, reason: 'checkout mode payment' })
  assert.deepEqual(plan.judgeCheckout(session({ subscription: 'sub_1' })), { valid: false, reason: 'no subscription on the checkout' })
  assert.deepEqual(plan.judgeCheckout(session({ subscription: subscription({ status: 'canceled' }) })), { valid: false, reason: 'subscription canceled' })
  assert.deepEqual(plan.judgeCheckout({ object: 'customer' }), { valid: false, reason: 'not a checkout session' })
  assert.equal(plan.judgeCheckout(null).valid, false)
})

test('a $1 card check is a sign-up: the customer\'s trial decides, and other payments are not', () => {
  const check = (over = {}) => session({ mode: 'payment', subscription: null, metadata: { purpose: 'trial_card_verification' }, ...over })
  const m = plan.judgeCardCheck(check(), { data: [subscription({ status: 'canceled', created: 1 }), subscription({ id: 'sub_new' })] })
  assert.deepEqual([m.valid, m.subscriptionId, m.email, m.price, m.customerId, m.livemode], [true, 'sub_new', 'maria@example.com', '$297/mo', 'cus_1', true])
  assert.deepEqual(plan.judgeCardCheck(check(), { data: [] }), { valid: false, reason: plan.NO_SUBSCRIPTION })
  assert.deepEqual(plan.judgeCardCheck(check({ status: 'open' }), { data: [subscription()] }), { valid: false, reason: 'checkout open' })
  assert.deepEqual(plan.judgeCardCheck(check(), { data: [subscription({ status: 'canceled' })] }), { valid: false, reason: 'subscription canceled' })
  assert.equal(plan.judgeCardCheck(check({ metadata: {} }), { data: [subscription()] }).valid, false)

  const event = (object) => ({ id: 'evt_c', type: 'checkout.session.completed', livemode: true, created: NOV_1, data: { object } })
  const news = plan.describeEvent(event(check()))
  assert.deepEqual([news.kind, news.cardCheck, news.subscriptionId, news.customerId], ['signup', true, null, 'cus_1'])
  assert.equal('cardCheck' in plan.describeEvent(event(session())), false)
  assert.equal(plan.describeEvent(event(check({ metadata: { flow: 'payment' } }))).kind, 'ignored')

  const list = { data: [check({ id: 'cs_live_check', created: NOV_1 }), check({ id: 'cs_live_other', created: NOV_1, metadata: {} })] }
  assert.deepEqual(plan.signupsFromSessions(list, 0).map((n) => [n.sessionId, n.cardCheck]), [['cs_live_check', true]])
  const consent = plan.checkoutConsentReport([check({ created: NOV_1, consent_collection: { terms_of_service: 'required' }, consent: { terms_of_service: 'accepted' } })], 'x')
  assert.deepEqual([consent.signups, consent.ticked], [1, 1])
})

test('a client who lost the link is found by email: the newest live subscription decides', () => {
  const customer = { id: 'cus_9', object: 'customer', email: 'bob@example.com', name: 'Bob', phone: null }
  const canceled = subscription({ id: 'sub_old', status: 'canceled', created: 1 })
  const trialing = subscription({ id: 'sub_new', created: 2 })
  const m = plan.judgeSubscriptions([{ customer, subscriptions: { object: 'list', data: [canceled, trialing] } }])
  assert.equal(m.valid, true)
  assert.equal(m.subscriptionId, 'sub_new')
  assert.equal(m.customerId, 'cus_9')
  assert.equal(m.email, 'bob@example.com')
  assert.deepEqual(plan.judgeSubscriptions([]), { valid: false, reason: 'no customer with this email' })
  assert.deepEqual(plan.judgeSubscriptions([{ customer, subscriptions: [canceled] }]), { valid: false, reason: 'subscription canceled' })
  assert.deepEqual(plan.judgeSubscriptions([{ customer, subscriptions: [] }]), { valid: false, reason: 'no subscription' })
})

test('prices and dates read the way the team says them', () => {
  assert.equal(plan.priceLabel(price), '$297/mo')
  assert.equal(plan.priceLabel({ unit_amount: 2550, currency: 'usd', recurring: { interval: 'month' } }), '$25.50/mo')
  assert.equal(plan.priceLabel({ unit_amount: 1000, currency: 'usd', recurring: { interval: 'year', interval_count: 1 } }), '$10/yr')
  assert.equal(plan.priceLabel({ unit_amount: 5000, currency: 'usd' }), '$50')
  assert.equal(plan.priceLabel(null), null)
  assert.equal(plan.shortDate('2026-12-17T15:00:00.000Z'), 'Dec 17')
  assert.equal(plan.shortDate(null), null)
})

test("Stripe's signature: the right secret within five minutes, and nothing else", () => {
  const body = '{"id":"evt_1","type":"checkout.session.completed"}'
  const now = 1_800_000_000
  const header = plan.signStripePayload('whsec_abc', now, body)
  assert.match(header, /^t=1800000000,v1=[0-9a-f]{64}$/)
  assert.deepEqual(plan.verifyStripeSignature({ secret: 'whsec_abc', header, body, nowSeconds: now + 60 }), { ok: true })
  assert.equal(plan.verifyStripeSignature({ secret: 'whsec_other', header, body, nowSeconds: now }).reason, 'signature mismatch')
  assert.equal(plan.verifyStripeSignature({ secret: 'whsec_abc', header, body: body + ' ', nowSeconds: now }).reason, 'signature mismatch')
  assert.equal(plan.verifyStripeSignature({ secret: 'whsec_abc', header, body, nowSeconds: now + 6 * 60 }).reason, 'timestamp outside tolerance')
  assert.equal(plan.verifyStripeSignature({ secret: 'whsec_abc', header: null, body, nowSeconds: now }).reason, 'no Stripe-Signature header')
  assert.equal(plan.verifyStripeSignature({ secret: 'whsec_abc', header: 'garbage', body, nowSeconds: now }).reason, 'malformed Stripe-Signature header')
  // During a secret rotation Stripe sends two v1 signatures; one matching is enough.
  const rotated = `${header},v1=${'0'.repeat(64)}`
  assert.deepEqual(plan.verifyStripeSignature({ secret: 'whsec_abc', header: rotated, body, nowSeconds: now }), { ok: true })
})

test('the events the team hears about, and the ones it does not', () => {
  const signup = plan.describeEvent({ id: 'evt_1', type: 'checkout.session.completed', livemode: true, data: { object: { ...session(), subscription: 'sub_1' } } })
  assert.deepEqual(signup, { kind: 'signup', eventId: 'evt_1', sessionId: 'cs_live_a1B2c3', customerId: 'cus_1', subscriptionId: 'sub_1', email: 'maria@example.com', name: 'Maria Lopez', phone: '+15125550123', livemode: true, at: null })
  assert.deepEqual(plan.describeEvent({ id: 'evt_2', type: 'checkout.session.completed', data: { object: session({ mode: 'payment' }) } }), { kind: 'ignored', type: 'checkout.session.completed' })

  const failed = plan.describeEvent({ id: 'evt_3', type: 'invoice.payment_failed', livemode: true, created: NOV_1, data: { object: { object: 'invoice', id: 'in_1', customer: 'cus_1', customer_email: 'Maria@Example.com', customer_name: 'Maria Lopez', amount_due: 29700, currency: 'usd', attempt_count: 1, next_payment_attempt: TRIAL_END, billing_reason: 'subscription_cycle', period_start: NOV_1, lines: { data: [{ period: { start: TRIAL_END } }] }, parent: { subscription_details: { subscription: 'sub_1' } } } } })
  assert.equal(failed.kind, 'payment_failed')
  assert.equal(failed.amount, '$297')
  assert.equal(failed.email, 'maria@example.com')
  assert.equal(failed.nextAttempt, '2026-12-17T15:00:00.000Z')
  // The invoice facts the win-back needs ride along.
  assert.equal(failed.invoiceId, 'in_1')
  assert.equal(failed.subscriptionId, 'sub_1')
  assert.equal(failed.billingReason, 'subscription_cycle')
  assert.equal(failed.amountDueCents, 29700)
  // The billing period comes from the line item: the invoice's own period_start
  // reaches back to the subscription's start and would call every conversion a renewal.
  assert.equal(failed.periodStart, '2026-12-17T15:00:00.000Z')
  assert.equal(failed.createdAt, '2026-11-01T15:00:00.000Z')

  const status = plan.describeEvent({ id: 'evt_4', type: 'customer.subscription.updated', livemode: true, data: { object: subscription({ status: 'active', trial_end: null }), previous_attributes: { status: 'trialing' } } })
  assert.equal(status.kind, 'status')
  assert.equal(status.status, 'active')
  assert.equal(status.previousStatus, 'trialing')
  assert.equal(status.price, '$297/mo')

  assert.equal(plan.describeEvent({ id: 'evt_5', type: 'customer.subscription.deleted', data: { object: subscription({ status: 'canceled' }) } }).kind, 'canceled')
  assert.equal(plan.describeEvent({ id: 'evt_6', type: 'customer.subscription.trial_will_end', data: { object: subscription() } }).trialEnd, '2026-12-17T15:00:00.000Z')
  // invoice.paid stops a win-back campaign on that invoice (the Hub endpoint must subscribe to it in Stripe).
  assert.deepEqual(plan.describeEvent({ id: 'evt_7', type: 'invoice.paid', livemode: true, data: { object: { id: 'in_1', customer: 'cus_1', subscription: 'sub_1', billing_reason: 'subscription_cycle' } } }), { kind: 'invoice_paid', eventId: 'evt_7', invoiceId: 'in_1', customerId: 'cus_1', subscriptionId: 'sub_1', billingReason: 'subscription_cycle', livemode: true })
  assert.deepEqual(plan.describeEvent('nonsense'), { kind: 'ignored', type: 'unknown' })
})

test('the sign-up text names the person, the plan and the first charge', () => {
  assert.equal(
    plan.stripeSignupText({ name: 'Maria Lopez', email: 'maria@example.com', price: '$297/mo', trialEnd: '2026-12-17T15:00:00.000Z', link: 'https://hub/clients' }),
    'Genisys: New sign-up! Maria Lopez (maria@example.com) started the free trial of $297/mo; first charge Dec 17. https://hub/clients',
  )
  assert.equal(plan.stripeSignupText({ name: null, email: null, price: null, trialEnd: null, link: 'https://hub/clients' }), 'Genisys: New sign-up! Someone started the free trial. https://hub/clients')
  // Their welcome text didn't go: the team hears why, so someone can text them.
  assert.equal(
    plan.stripeSignupText({ name: 'Maria Lopez', email: null, price: null, trialEnd: null, link: 'https://hub/clients', welcomeMissed: 'there is no phone number on the sign-up' }),
    "Genisys: New sign-up! Maria Lopez started the free trial. Their welcome text didn't go out: there is no phone number on the sign-up. https://hub/clients",
  )
})

test("which Stripe account a key or id belongs to, read off its marker", () => {
  // Sample keys are assembled here so no key-shaped string sits in the repo (GitHub's push protection reads them as real).
  const sample = (kind, mode, body) => [kind, mode, body].join('_')
  assert.equal(plan.accountMarker(sample('pk', 'live', '51TnjrvIm6NAwaEIm' + 'n'.repeat(80))), 'Im6NAwaEIm')
  assert.equal(plan.accountMarker(sample('rk', 'live', '51TnjrvIm6NAwaEIm' + 'a'.repeat(40))), 'Im6NAwaEIm')
  assert.equal(plan.accountMarker('price_1Ub3otIm6NAwaEImXCIP9UM2'), 'Im6NAwaEIm')
  assert.equal(plan.accountMarker('we_1UctFbIm6NAwaEIm52p7SyHv'), 'Im6NAwaEIm')
  assert.equal(plan.accountMarker('sub_1QzAbCDeFgHiJkLmNoPqRsTu'), 'DeFgHiJkLm')
  assert.equal(plan.accountMarker(sample('sk', 'live', '51MoBy5LkdIwHu7ix' + 'A'.repeat(60))), 'LkdIwHu7ix')
  assert.equal(plan.accountMarker('cus_NffrFeUfNV2Hib'), null, 'customer ids carry no account marker')
  assert.equal(plan.accountMarker(sample('sk', 'test', 'TYooMQauvdEDq54NiTphI7jx')), null, 'an old-style key says nothing')
  assert.equal(plan.SIGNUP_ACCOUNT_MARKER, 'Im6NAwaEIm')
})

test('checkout ids: test and live, nothing else', () => {
  assert.ok(plan.CHECKOUT_SESSION_ID.test('cs_live_a1B2c3D4'))
  assert.ok(plan.CHECKOUT_SESSION_ID.test('cs_test_a1B2c3D4'))
  assert.ok(!plan.CHECKOUT_SESSION_ID.test('cs_live_a1B2c3D4/../x'))
  assert.ok(!plan.CHECKOUT_SESSION_ID.test('sub_123'))
})

test('a member knows when the subscription started; the event, when it happened', () => {
  assert.equal(plan.judgeCheckout(session()).startedAt, new Date(1_700_000_000 * 1000).toISOString())
  const started = Math.floor(Date.parse('2026-11-18T14:29:58Z') / 1000)
  assert.equal(plan.judgeCheckout(session({ subscription: subscription({ start_date: started }) })).startedAt, '2026-11-18T14:29:58.000Z')
  const signup = plan.describeEvent({ id: 'evt_9', type: 'checkout.session.completed', created: started, livemode: true, data: { object: { ...session(), subscription: 'sub_1' } } })
  assert.equal(signup.at, '2026-11-18T14:29:58.000Z')
})

test('a sign-up texted late says when it happened instead of calling it new', () => {
  const base = { name: 'Terell Collin Gray', email: 'gtc@example.com', price: '$297/mo', trialEnd: '2026-12-18T14:29:58.000Z', link: 'https://hub/clients' }
  const signedUpAt = '2026-11-18T14:29:58.000Z'
  const late = plan.stripeSignupText({ ...base, signedUpAt, now: Date.parse('2026-11-20T11:30:00Z') })
  assert.equal(late, 'Genisys: Late sign-up alert. Terell Collin Gray (gtc@example.com) started the free trial of $297/mo on Nov 18 at 9:29 AM ET; first charge Dec 18. https://hub/clients')
  // One plain SMS encoding: newer ICU puts a narrow no-break space before "AM".
  assert.match(late, /^[\x20-\x7E]+$/)
  assert.match(plan.stripeSignupText({ ...base, signedUpAt, now: Date.parse('2026-11-18T14:31:00Z') }), /^Genisys: New sign-up! Terell Collin Gray \(gtc@example\.com\) started the free trial of \$297\/mo; first charge Dec 18\./)
  assert.match(plan.stripeSignupText({ ...base, signedUpAt: null, now: Date.parse('2026-11-20T11:30:00Z') }), /^Genisys: New sign-up!/)
  assert.equal(plan.signupIsLate(signedUpAt, Date.parse('2026-11-18T14:44:58Z')), false, 'exactly 15 minutes is still on time')
  assert.equal(plan.signupIsLate(signedUpAt, Date.parse('2026-11-18T14:45:00Z')), true)
  assert.equal(plan.signupIsLate('not a date', Date.now()), false)
})

test("the poll reads Stripe's checkout list as the webhook's sign-up news: completed, live, subscription, new", () => {
  const at = (iso) => Math.floor(Date.parse(iso) / 1000)
  const s = (id, over = {}) => ({ id, object: 'checkout.session', mode: 'subscription', status: 'complete', livemode: true, created: at('2026-11-20T07:00:00Z'), customer: 'cus_1', subscription: 'sub_1', customer_details: { email: 'Maria@Example.com', name: 'Maria Lopez', phone: null }, ...over })
  const list = {
    object: 'list',
    data: [
      s('cs_live_new2', { created: at('2026-11-20T08:00:00Z') }),
      s('cs_live_new1'),
      s('cs_live_open', { status: 'open' }),
      s('cs_live_payment', { mode: 'payment' }),
      s('cs_test_x', { livemode: false }),
      s('cs_live_old', { created: at('2026-11-18T14:29:58Z') }),
    ],
  }
  const news = plan.signupsFromSessions(list, Date.parse('2026-11-20T06:00:00Z'))
  assert.deepEqual(news.map((n) => n.sessionId), ['cs_live_new1', 'cs_live_new2'], 'oldest first, nothing before the start time')
  assert.deepEqual(news[0], { kind: 'signup', eventId: 'poll:cs_live_new1', sessionId: 'cs_live_new1', customerId: 'cus_1', subscriptionId: 'sub_1', email: 'maria@example.com', name: 'Maria Lopez', phone: null, livemode: true, at: '2026-11-20T07:00:00.000Z' })
  assert.deepEqual(plan.signupsFromSessions(null, 0), [])
  assert.deepEqual(plan.signupsFromSessions({ data: 'nope' }, 0), [])
})

test('the Terms tick report: each live trial sign-up, whether the box was shown and whether Stripe saved the tick', () => {
  const at = (iso) => Math.floor(Date.parse(iso) / 1000)
  const done = (id, iso, over = {}) => ({ id, object: 'checkout.session', mode: 'subscription', status: 'complete', livemode: true, created: at(iso), customer_details: { email: `${id}@Example.com`, name: `Person ${id}` }, ...over })
  const boxed = { consent_collection: { terms_of_service: 'required' }, consent: { terms_of_service: 'accepted' } }
  const r = plan.checkoutConsentReport(
    [
      done('after2', '2026-11-25T15:00:00Z', boxed),
      done('before', '2026-11-18T14:00:00Z'),
      done('after1', '2026-11-21T09:00:00Z', boxed),
      done('fellback', '2026-11-26T10:00:00Z', { consent_collection: { terms_of_service: 'none' } }),
      done('payment', '2026-11-22T10:00:00Z', { mode: 'payment' }),
      done('test', '2026-11-22T11:00:00Z', { livemode: false }),
      done('open', '2026-11-22T12:00:00Z', { status: 'open' }),
    ],
    '2026-11-16T00:00:00.000Z',
  )
  assert.equal(r.signups, 4, 'one-off payments, test mode and unfinished checkouts are not sign-ups')
  assert.deepEqual(r.rows.map((x) => x.sessionId), ['before', 'after1', 'after2', 'fellback'], 'oldest first')
  assert.deepEqual([r.ticked, r.notAsked, r.askedNotTicked], [2, 2, 0])
  assert.equal(r.firstAsked, '2026-11-21T09:00:00.000Z')
  assert.equal(r.lastNotAsked, '2026-11-26T10:00:00.000Z', 'a checkout that fell back without the box after it started shows up here')
  assert.deepEqual(r.rows[1], { sessionId: 'after1', at: '2026-11-21T09:00:00.000Z', email: 'after1@example.com', name: 'Person after1', asked: true, ticked: true })
  assert.deepEqual(plan.checkoutConsentReport([], 'x').rows, [])
})
