import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

/**
 * Whop sign-ups from free.leadgenisys.com, end to end inside the Hub: the real modules (whop-signup.ts,
 * whop-signup-alerts.ts, whop-signup-texts.ts, stripe-signup-alerts.ts) with a fake database, Whop,
 * Stripe, GHL and mailbox, so the tests see exactly who would have been texted and told what.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const compiled = new Map()

/** Loads src modules for real, once each, except the ones in `stubs`. */
function loader(stubs) {
  const loaded = new Map()
  const load = (relPath) => {
    const absPath = join(root, relPath)
    if (loaded.has(absPath)) return loaded.get(absPath)
    if (!compiled.has(absPath)) {
      compiled.set(absPath, ts.transpileModule(readFileSync(absPath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText)
    }
    const m = { exports: {} }
    loaded.set(absPath, m.exports)
    const real = createRequire(pathToFileURL(absPath))
    const req = (spec) => {
      if (spec in stubs) return stubs[spec]
      if (spec.startsWith('@/')) return load(`src/${spec.slice(2)}.ts`)
      if (spec.startsWith('.')) return load(join(dirname(relPath), `${spec}.ts`))
      return real(spec)
    }
    new Function('module', 'exports', 'require', compiled.get(absPath))(m, m.exports, req)
    return m.exports
  }
  return load
}

const PLAN = 'plan_dqjdSulVqeAd9'
const DOLLAR_PLAN = 'plan_oN17GMNGTyvgq'
const NOW = Date.parse('2026-12-28T19:00:00Z') // 2 PM Eastern
const MIN = 60_000
const DAY = 24 * 60 * MIN
const iso = (ms) => new Date(ms).toISOString()
const META = { signup_id: 'signup-maria-1', name: 'Maria Lopez', phone: '(512) 555-0123' }
const membership = (over = {}) => ({ id: 'mem_1', status: 'trialing', member: { id: 'mber_1' }, user: { email: 'maria@example.com' }, plan: { id: PLAN }, metadata: META, created_at: iso(NOW - MIN), renewal_period_end: '2027-01-27T19:00:00.000Z', ...over })
const payment = (over = {}) => ({ id: 'pay_abcDEF123', status: 'paid', user: { email: 'maria@example.com' }, membership: { id: 'mem_1', status: 'trialing' }, plan: { id: PLAN }, metadata: META, paid_at: iso(NOW - MIN), ...over })

const env = process.env.NODE_ENV
beforeEach(() => { process.env.NODE_ENV = 'production' })
afterEach(() => { process.env.NODE_ENV = env })

const tagadaSub = (over = {}) => ({ id: 'sub_t1', status: 'active', createdAt: iso(NOW - MIN), trialEnd: '2027-01-27T19:00:00.000Z', priceId: 'price_b09ec8f29134', amount: 29700, customer: { email: 'Maria@example.com', firstName: 'Maria', lastName: 'Lopez', phone: null }, ...over })

function setup({ memberships = [], payments = [], tagada = [], stripe = async () => ({ valid: false, reason: 'no customer with this email' }) } = {}) {
  const store = new Map()
  const claims = new Set()
  const out = { sms: [], team: [], emails: [], tracked: [] }
  const state = { memberships, payments, stripe, tagada, order: null, whopDown: false, tagadaDown: false, asked: 0, funding: 'credit', holds: [] }
  class WhopError extends Error {
    constructor(message, status) { super(message); this.status = status }
    get isPermission() { return this.status === 401 || this.status === 403 }
  }
  class StripeUnavailable extends Error {}
  class TagadaUnavailable extends Error {}
  const onTagada = async (fn) => {
    if (state.tagadaDown) throw new TagadaUnavailable('Tagada answered 502')
    return fn()
  }
  const whop = async (fn) => {
    state.asked++
    if (state.whopDown) throw new WhopError('Whop returned 502.', 502)
    return fn()
  }
  const once = (key) => (store.has(key) ? false : (store.set(key, iso(NOW)), true))
  const prisma = {
    appSetting: {
      findUnique: async ({ where }) => (store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null),
      create: async ({ data }) => {
        if (store.has(data.key)) throw Object.assign(new Error('unique'), { code: 'P2002' })
        store.set(data.key, data.value)
      },
      upsert: async ({ where, create, update }) => void store.set(where.key, store.has(where.key) ? update.value : create.value),
      findMany: async ({ where }) => {
        const keys = where.key.in ? where.key.in.filter((k) => store.has(k)) : [...store.keys()].filter((k) => k.startsWith(where.key.startsWith))
        return keys.map((key) => ({ key, value: store.get(key) }))
      },
      deleteMany: async ({ where }) => ({ count: store.delete(where.key) ? 1 : 0 }),
    },
    whopSignupClaim: {
      create: async ({ data }) => {
        if (claims.has(data.membershipId)) throw Object.assign(new Error('unique'), { code: 'P2002' })
        claims.add(data.membershipId)
      },
    },
    client: { findFirst: async () => null },
    clientIntake: { findFirst: async () => null },
    cardHold: { findMany: async ({ where }) => state.holds.filter((h) => where.subscriptionId.in.includes(h.subscriptionId)) },
    remindersConfig: { findUnique: async () => ({ senderPhone: '+16038034828' }) },
  }
  const load = loader({
    '@/lib/prisma': { prisma },
    '@/lib/whop': {
      WhopError,
      whopConfigured: async () => true,
      getWhopCompanyId: async () => 'biz_1',
      getWhopPaymentRaw: (id) => whop(() => state.payments.find((p) => p.id === id) ?? null),
      getWhopMembershipRaw: (id) => whop(() => state.memberships.find((m) => m.id === id) ?? null),
      listWhopMembershipsRaw: () => whop(() => state.memberships),
      listWhopPaymentsRaw: () => whop(() => state.payments),
      listWhopPaymentMethodsRaw: async () => [{ id: 'payt_1', payment_method_type: 'card', created_at: iso(NOW), card: { funding_type: state.funding } }],
      listWhopMemberships: () => whop(() => ({ memberships: state.memberships.map((m) => ({ id: m.id, status: m.status, customerName: null, customerEmail: m.user?.email ?? null, customerUsername: 'maria123', productTitle: 'Lead Genisys Website Services', renewalPrice: '$297.00 / month' })), truncated: false })),
      listWhopOrders: async () => ({ orders: [] }),
    },
    '@/lib/tagada': {
      TagadaUnavailable,
      tagadaConfigured: async () => true,
      getTagadaOrderRaw: () => onTagada(() => state.order),
      listTagadaSubscriptionsRaw: () => onTagada(() => state.tagada),
    },
    '@/lib/ghl': {
      sendSmsToPhone: async (_vault, p) => (out.sms.push({ to: p.phone, message: p.message }), { contactId: 'contact_1' }),
      findContactByPhone: async () => null,
      getConversations: async () => ({ conversations: [] }),
      getConversationMessages: async () => ({ messages: { messages: [] } }),
    },
    '@/lib/hub-alerts': { hubAlert: async () => {}, hubAlertThrottled: async () => {}, hubLink: (p) => `https://hub.example${p}` },
    '@/lib/client-journey': { recordJourney: async () => {}, setJourneyStage: async () => {} },
    '@/lib/onboarding-tracker': { markTrackerStep: async (_step, who) => (out.tracked.push(who), { ok: true }) },
    '@/lib/team-sms': { textTeam: async (message) => (out.team.push(message), []), whopSignupText: (o) => `old-plan sign-up: ${o.name ?? o.email}` },
    '@/lib/onboarding-emails': { sendWelcomeEmail: async (o) => (out.emails.push(o), { sent: true }) },
    '@/lib/stripe-onboarding': {
      StripeUnavailable,
      emailMember: (email) => state.stripe(email),
      claimStripeNudge: async (id) => once(`stripe.nudge:${id}`),
      customerSignedUp: async () => { throw new StripeUnavailable('Stripe answered 401') },
      checkoutMember: async () => ({ valid: false, reason: 'x' }), claimStripeSignup: async () => true, claimCardCheckStuck: async () => true, noteStripeStatus: async () => {}, rememberMember: async () => {}, stripeCustomer: async () => null, recentCheckoutSessions: async () => ({ data: [] }),
    },
  })
  return { ...out, store, state, StripeUnavailable, TagadaUnavailable, tagada: load('src/lib/tagada-signup.ts'), tagadaPlan: load('src/lib/tagada-signup-plan.ts'), tagadaAlerts: load('src/lib/tagada-signup-alerts.ts'), signup: load('src/lib/whop-signup.ts'), alerts: load('src/lib/whop-signup-alerts.ts'), texts: load('src/lib/whop-signup-texts.ts'), stripeAlerts: load('src/lib/stripe-signup-alerts.ts'), plan: load('src/lib/whop-signup-plan.ts') }
}

const start = (ctx, over = {}, at = NOW - 40 * MIN) => ctx.signup.saveStart({ v: 1, signupId: META.signup_id, name: 'Maria Lopez', email: 'maria@example.com', phone: '(512) 555-0123', firstAt: iso(at), at: iso(at), terms: { version: 'v', text: 't', acceptedAt: iso(at) }, ip: null, userAgent: null, deviceId: null, ...over })
const news = { membershipId: 'mem_1', email: 'maria@example.com', name: null, username: 'maria123', product: 'Lead Genisys Website Services', price: '$297.00 / month' }

test('a sign-up from the page: welcome text, welcome email with their own link, one text to the team', async () => {
  // A free trial: Whop has a membership and no payment.
  const ctx = setup({ memberships: [membership()] })
  assert.equal(await ctx.alerts.announceWhopSignup(news, 'webhook', undefined, NOW), true)
  assert.equal(await ctx.alerts.announceWhopSignup(news, 'poll', undefined, NOW), false, 'whichever hears second says nothing')
  assert.equal(ctx.sms.length, 1)
  assert.equal(ctx.sms[0].to, '+15125550123')
  assert.match(ctx.sms[0].message, /^Hi Maria, thanks for signing up with Lead Genisys!/)
  assert.deepEqual(ctx.emails.map((e) => [e.customerId, e.email, e.name, e.sessionId, e.trialEnd, e.paidTrial]), [['mem_1', 'maria@example.com', 'Maria Lopez', 'signup_signup-maria-1', '2027-01-27T19:00:00.000Z', false]])
  assert.deepEqual(ctx.team, ['Genisys: New sign-up! Maria Lopez (maria@example.com) started the 30-day free trial on Whop; the $297 charge is Jan 27. https://hub.example/payments'])
  assert.deepEqual(ctx.tracked[0].emails, ['maria@example.com'])
  assert.ok(ctx.store.has('stripe.signedUp:+15125550123') && ctx.store.has('stripe.signedUp:whop:maria@example.com'))
})

test('a prepaid card: the team hears it was stopped, once, and the person is not welcomed to the form', async () => {
  const ctx = setup({ memberships: [membership()] })
  ctx.state.funding = 'prepaid'
  assert.equal(await ctx.alerts.announceWhopSignup(news, 'webhook', undefined, NOW), true)
  assert.deepEqual([ctx.sms.length, ctx.emails.length], [0, 0])
  assert.deepEqual(ctx.team, ["Genisys: Prepaid card stopped. Maria Lopez (maria@example.com) started the free trial on Whop with a prepaid card, so they can't onboard until they add a regular credit or debit card. Nothing to build yet. https://hub.example/payments"])
  assert.ok(ctx.store.has('stripe.signedUp:+15125550123'), 'they did sign up, so nobody texts them to finish')
  // The form saw the card first: the sign-up alert has nothing to add.
  const second = setup({ memberships: [membership()] })
  second.state.funding = 'prepaid'
  second.store.set('whop.prepaid:mem_1', iso(NOW))
  await second.alerts.announceWhopSignup(news, 'poll', undefined, NOW)
  assert.deepEqual(second.team, [])
})

test("when Whop can't say what the card is, they're welcomed and the team is told nobody knows", async () => {
  const ctx = setup({ memberships: [membership()] })
  ctx.state.funding = null
  await ctx.alerts.announceWhopSignup(news, 'webhook', undefined, NOW)
  assert.equal(ctx.sms.length, 1)
  assert.match(ctx.team[0], /^Genisys: New sign-up!.* Whop didn't say if their card is prepaid\. https/)
})

test('a $1 sign-up from December keeps its own words and its payment link', async () => {
  const ctx = setup({ memberships: [membership({ plan: { id: DOLLAR_PLAN } })], payments: [payment({ plan: { id: DOLLAR_PLAN } })] })
  await ctx.alerts.announceWhopSignup(news, 'webhook', undefined, NOW)
  assert.deepEqual(ctx.emails.map((e) => [e.sessionId, e.paidTrial]), [['pay_abcDEF123', true]])
  assert.match(ctx.team[0], /paid \$1 on Whop and started their first 30 days/)
})

test('when the Whop copy lacks what they typed, the name and phone come from the start the page sent', async () => {
  const ctx = setup({ memberships: [membership({ metadata: null })], payments: [payment({ metadata: null })] })
  await start(ctx)
  await ctx.alerts.announceWhopSignup(news, 'webhook', undefined, NOW)
  assert.equal(ctx.sms[0]?.to, '+15125550123')
  assert.match(ctx.team[0], /Maria Lopez/)
})

test('a sign-up on an older plan still only texts the team', async () => {
  const ctx = setup({ memberships: [membership({ plan: { id: 'plan_theOldOne' }, metadata: null })], payments: [payment({ plan: { id: 'plan_theOldOne' }, metadata: null })] })
  await ctx.alerts.announceWhopSignup(news, 'poll', undefined, NOW)
  assert.deepEqual([ctx.sms.length, ctx.emails.length], [0, 0])
  assert.deepEqual(ctx.team, ['old-plan sign-up: maria@example.com'])
})

test("someone who started and didn't finish gets one text about the free trial, then the follow-ups, never twice", async () => {
  const ctx = setup()
  await start(ctx)
  assert.equal(await ctx.texts.nudgeUnfinishedStarts(NOW - 20 * MIN), 0, 'not before half an hour')
  assert.equal(await ctx.texts.nudgeUnfinishedStarts(NOW), 1)
  assert.equal(await ctx.texts.nudgeUnfinishedStarts(NOW + 10 * MIN), 0)
  assert.match(ctx.sms[0].message, /It's \$0 today, free for 30 days, cancel anytime:/)
  assert.equal(await ctx.texts.followUpStarts(NOW + DAY), 0)
  // Stripe being shut must not hold these up, and its own look must leave them alone.
  assert.equal(await ctx.stripeAlerts.followUpUnfinishedSignups(NOW + 2 * DAY), 0)
  assert.equal(await ctx.texts.followUpStarts(NOW + 2 * DAY), 1)
  assert.equal(await ctx.texts.followUpStarts(NOW + 5 * DAY), 1)
  assert.equal(await ctx.texts.followUpStarts(NOW + 7 * DAY), 0)
  assert.equal(ctx.sms.length, 3)
  for (const { message } of ctx.sms) assert.doesNotMatch(message, /\$1\b/)
  assert.ok(ctx.store.has('stripe.nudgeDone:whop:maria@example.com'))
})

test('no text once they have paid: under their email, or under the one on their Whop account', async () => {
  for (const email of ['maria@example.com', 'their-whop-account@example.com']) {
    const ctx = setup({ memberships: [membership({ user: { email } })] })
    await start(ctx)
    assert.equal(await ctx.texts.nudgeUnfinishedStarts(NOW), 0, email)
  }
  const later = setup()
  await start(later)
  await later.texts.nudgeUnfinishedStarts(NOW)
  later.state.memberships = [membership({ user: { email: 'their-whop-account@example.com' } })]
  assert.equal(await later.texts.followUpStarts(NOW + 2 * DAY), 0, 'the follow-ups stop too')
})

test('when Whop cannot say who paid, nobody is texted and nothing is used up', async () => {
  const ctx = setup()
  await start(ctx)
  ctx.state.whopDown = true
  await assert.rejects(ctx.texts.nudgeUnfinishedStarts(NOW), ctx.signup.WhopUnavailable)
  assert.equal(ctx.sms.length, 0)
  ctx.state.whopDown = false
  assert.equal(await ctx.texts.nudgeUnfinishedStarts(NOW + 5 * MIN), 1)
})

test('the form is told yes for a paid $1, asked again when Whop is a moment behind, no for an unknown id', async () => {
  const ctx = setup({ memberships: [membership()], payments: [payment()] })
  const yes = await ctx.signup.whopPaymentMember('pay_abcDEF123', 1)
  assert.deepEqual([yes.valid, yes.email, yes.subscriptionStatus, yes.trialEnd], [true, 'maria@example.com', 'trialing', '2027-01-27T19:00:00.000Z'])
  ctx.state.payments = [payment({ status: 'open' })]
  const slow = ctx.signup.whopPaymentMember('pay_abcDEF123', 30)
  setTimeout(() => { ctx.state.payments = [payment()] }, 10)
  assert.equal((await slow).valid, true)
  assert.equal((await ctx.signup.whopPaymentMember('pay_doesNotExist', 1)).valid, false)
  const asked = ctx.state.asked
  assert.equal((await ctx.signup.whopPaymentMember('pay_../../x', 1)).valid, false)
  assert.equal(ctx.state.asked, asked, 'a made-up id never reaches Whop')
  ctx.state.whopDown = true
  await assert.rejects(ctx.signup.whopPaymentMember('pay_abcDEF123', 1), ctx.signup.WhopUnavailable)
})

test('the form is told yes for a free trial by the page\'s id, waits for Whop, and no for anyone else', async () => {
  const ctx = setup({ memberships: [membership({ status: 'drafted' })] })
  const slow = ctx.signup.whopSignupMember('signup_signup-maria-1', 30)
  setTimeout(() => { ctx.state.memberships = [membership()] }, 10)
  const yes = await slow
  assert.deepEqual([yes.valid, yes.email, yes.subscriptionStatus, yes.trialEnd], [true, 'maria@example.com', 'trialing', '2027-01-27T19:00:00.000Z'])
  assert.equal((await ctx.signup.whopSignupMember('signup_someone-else-1', 1)).valid, false)
  const asked = ctx.state.asked
  assert.equal((await ctx.signup.whopSignupMember('signup_../../x', 1)).valid, false)
  assert.equal(ctx.state.asked, asked, 'a made-up id never reaches Whop')
  ctx.state.whopDown = true
  await assert.rejects(ctx.signup.whopSignupMember('signup_signup-maria-1', 1), ctx.signup.WhopUnavailable)
})

test('starting again: turned away with an account on Whop or Stripe; a provider that is down stops nobody', async () => {
  const ctx = setup({ memberships: [membership()] })
  assert.equal(await ctx.signup.startRefused('maria@example.com'), ctx.plan.ALREADY_A_MEMBER)
  const onStripe = setup({ stripe: async () => ({ valid: true }) })
  assert.equal(await onStripe.signup.startRefused('maria@example.com'), onStripe.plan.ALREADY_A_MEMBER)
  const used = setup({ stripe: async () => ({ valid: false, reason: 'subscription canceled' }) })
  assert.equal(await used.signup.startRefused('maria@example.com'), used.plan.TRIAL_USED)
  const down = setup({ stripe: async () => { throw new Error('Stripe answered 401') } })
  down.state.whopDown = true
  assert.equal(await down.signup.startRefused('maria@example.com'), null)
})

test('pressing the button again keeps the first time and the newest agreement', async () => {
  const ctx = setup()
  await start(ctx, {}, NOW - DAY)
  await start(ctx, { phone: '512-555-0199' }, NOW)
  const kept = await ctx.signup.findStart(' MARIA@example.com')
  assert.deepEqual([kept.firstAt, kept.at, kept.phone], [iso(NOW - DAY), iso(NOW), '512-555-0199'])
})

// --- Tagada, beside Whop -----------------------------------------------------

test('a $1 sign-up on Tagada is welcomed and announced like one on Whop, once', async () => {
  const ctx = setup({ tagada: [tagadaSub()] })
  await start(ctx)
  assert.equal(await ctx.tagadaAlerts.maybeAlertTagadaPayments(NOW), 1)
  assert.equal(await ctx.tagadaAlerts.maybeAlertTagadaPayments(NOW + 10 * MIN), 0)
  assert.deepEqual([ctx.sms.length, ctx.sms[0].to], [1, '+15125550123'], 'the phone comes from what they typed on the page')
  assert.deepEqual(ctx.emails.map((e) => [e.customerId, e.email, e.trialEnd, e.paidTrial]), [['sub_t1', 'maria@example.com', '2027-01-27T19:00:00.000Z', true]])
  assert.deepEqual(ctx.team, ['Genisys: New sign-up! Maria Lopez (maria@example.com) paid $1 on Tagada and started their first 30 days; the $297 charge is Jan 27. https://hub.example/payments'])
  assert.equal(await ctx.texts.nudgeUnfinishedStarts(NOW), 0, 'and is never told they did not finish')
})

test('a free trial on Tagada, after the $1 card check, is never called paid; a test run is announced to nobody', async () => {
  const hold = { subscriptionId: 'sub_t1', mode: 'live', signupId: 'signup-maria-1', email: 'maria@example.com', name: 'Maria Lopez', phone: '(512) 555-0123', cardFunding: 'credit' }
  const ctx = setup({ tagada: [tagadaSub({ customer: {} })] })
  ctx.state.holds = [hold]
  assert.equal(await ctx.tagadaAlerts.maybeAlertTagadaPayments(NOW), 1)
  assert.deepEqual(ctx.emails.map((e) => [e.email, e.sessionId, e.paidTrial]), [['maria@example.com', 'signup_signup-maria-1', false]])
  assert.deepEqual(ctx.team, ['Genisys: New sign-up! Maria Lopez (maria@example.com) started the 30-day free trial on Tagada; the $297 charge is Jan 27. https://hub.example/payments'])
  const test = setup({ tagada: [tagadaSub()] })
  test.state.holds = [{ ...hold, mode: 'test' }]
  assert.equal(await test.tagadaAlerts.maybeAlertTagadaPayments(NOW), 0)
  assert.equal(test.team.length + test.emails.length + test.sms.length, 0)
})

test('a client paying through a payment link: the team is told, the client gets no welcome', async () => {
  const ctx = setup({ tagada: [tagadaSub({ trialEnd: null, nextBillingDate: '2027-01-28T15:00:00.000Z', priceId: 'price_ef89b6dfc12e', amount: 6000, customer: { email: 'carlos@example.com', firstName: 'Carlos', lastName: 'G' } })] })
  assert.equal(await ctx.tagadaAlerts.maybeAlertTagadaPayments(NOW), 1)
  assert.deepEqual([ctx.sms.length, ctx.emails.length, ctx.tracked.length], [0, 0, 0])
  assert.deepEqual(ctx.team, ["Genisys: Carlos G (carlos@example.com) paid on Tagada and started a monthly plan of $60; the next charge is Jan 28. If they were on Stripe or Whop, end that one so they aren't billed twice. https://hub.example/payments"])
})

test('test purchases, unpaid and old subscriptions on Tagada are never announced', async () => {
  for (const over of [{ draft: true }, { customer: { email: 'maria@example.com', draft: true } }, { status: 'pending', trialEnd: null }, { status: 'canceled' }, { createdAt: iso(NOW - 5 * DAY) }]) {
    const ctx = setup({ tagada: [tagadaSub(over)] })
    assert.equal(await ctx.tagadaAlerts.maybeAlertTagadaPayments(NOW), 0, JSON.stringify(over))
    assert.equal(ctx.team.length, 0)
  }
})

test('someone paying on Tagada cannot start again, and Tagada being down stops nobody from starting', async () => {
  const ctx = setup({ tagada: [tagadaSub()] })
  assert.equal(await ctx.signup.startRefused('maria@example.com'), ctx.plan.ALREADY_A_MEMBER)
  assert.equal(await ctx.signup.startRefused('new@example.com'), null)
  const down = setup({ tagada: [tagadaSub()] })
  down.state.tagadaDown = true
  assert.equal(await down.signup.startRefused('maria@example.com'), null)
})

test('when Tagada cannot say who paid, nobody is told they did not finish', async () => {
  const ctx = setup()
  await start(ctx)
  ctx.state.tagadaDown = true
  await assert.rejects(ctx.texts.nudgeUnfinishedStarts(NOW), ctx.TagadaUnavailable)
  assert.equal(ctx.sms.length, 0)
  ctx.state.tagadaDown = false
  assert.equal(await ctx.texts.nudgeUnfinishedStarts(NOW + 5 * MIN), 1)
})

test('a Tagada order opens the onboarding form only when it is paid, real and running', async () => {
  const order = (over = {}) => ({ order: { id: 'order_abc12345', status: 'paid', customer: { email: 'maria@example.com', firstName: 'Maria', lastName: 'Lopez' }, subscriptions: [tagadaSub({ customer: undefined })], ...over } })
  const ask = async (o) => {
    const ctx = setup()
    ctx.state.order = o
    return ctx.tagada.tagadaOrderMember('order_abc12345', 1)
  }
  const yes = await ask(order())
  assert.deepEqual([yes.valid, yes.email, yes.name, yes.subscriptionStatus, yes.trialEnd], [true, 'maria@example.com', 'Maria Lopez', 'trialing', '2027-01-27T19:00:00.000Z'])
  for (const no of [null, order({ draft: true }), order({ status: 'refunded' }), order({ status: 'open' }), order({ subscriptions: [] }), order({ subscriptions: [tagadaSub({ status: 'canceled' })] })]) assert.equal((await ask(no)).valid, false)
  assert.equal((await setup().tagada.tagadaOrderMember('order_../x', 1)).valid, false)
})

test('someone who paid is let into the form even when Tagada shows no subscription, but only for the website', async () => {
  const order = (variantId, over = {}) => ({ id: 'order_abc12345', status: 'paid', customer: { email: 'Maria@example.com', firstName: 'Maria', lastName: 'Lopez' }, items: [{ variantId }], subscriptions: [], ...over })
  const ask = (o) => {
    const ctx = setup()
    ctx.state.order = o
    return ctx.tagada.tagadaOrderMember('order_abc12345', 1)
  }
  const yes = await ask(order('variant_ef61d7173d59'))
  assert.deepEqual([yes.valid, yes.email, yes.name, yes.subscriptionStatus], [true, 'maria@example.com', 'Maria Lopez', 'trialing'])
  assert.equal((await ask(order('variant_f69f1679fba5'))).valid, true)
  for (const no of [order('variant_8d233848d32a'), order('variant_ef61d7173d59', { draft: true }), order('variant_ef61d7173d59', { status: 'open' }), order('variant_ef61d7173d59', { customer: null })]) assert.equal((await ask(no)).valid, false)
})

test('the team is told when a new sign-up would not be charged $297 in 30 days', async () => {
  const text = async (over) => {
    const ctx = setup({ tagada: [tagadaSub(over)] })
    await ctx.tagadaAlerts.maybeAlertTagadaPayments(NOW)
    return ctx.team[0]
  }
  assert.doesNotMatch(await text({}), /Check their next charge/)
  assert.match(await text({ amount: 1 }), /Check their next charge in Tagada, it should be \$297 in 30 days: it says \$0\.01 a month\./)
  const now = await text({ metadata: { signup_id: 's1' }, trialEnd: null, nextBillingDate: iso(NOW) })
  assert.match(now, /Check their next charge/)
  assert.doesNotMatch(now, /the \$297 charge is/)
  assert.match(await text({ metadata: { signup_id: 's1' }, trialEnd: null }), /no date for the next charge/)
})

test('the end of the first 30 days is read under any name Tagada gives it', () => {
  const { tagadaPlan } = setup()
  for (const over of [{ trialEnd: null, trialEndAt: '2027-01-27T19:00:00.000Z' }, { trialEnd: undefined, trial_ends_at: '2027-01-27T19:00:00.000Z' }, { trialEnd: null, trial: { endsAt: '2027-01-27T19:00:00.000Z' } }]) {
    const m = tagadaPlan.readTagadaSubscription(tagadaSub(over), undefined, NOW)
    assert.deepEqual([m.status, m.periodEnd], ['trialing', '2027-01-27T19:00:00.000Z'], JSON.stringify(over))
  }
})

test('the exact email counts, though Tagada searches by part of it', async () => {
  const ctx = setup({ tagada: [tagadaSub({ customer: { email: 'anna.maria@example.com' } })] })
  assert.equal((await ctx.tagada.tagadaEmailMember('maria@example.com')).valid, false)
  assert.equal((await ctx.tagada.tagadaEmailMember('anna.maria@example.com')).valid, true)
})
