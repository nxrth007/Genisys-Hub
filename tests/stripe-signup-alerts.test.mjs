import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

/**
 * The sign-up announcement (src/lib/stripe-signup-alerts.ts), shared by the
 * Stripe webhook and the five-minute poll of Stripe, and the welcome text to
 * the person who signed up. The real module runs with a fake database, Stripe,
 * GHL and Slack, so the test sees exactly what would have been texted.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A src module, with stand-ins for the imports named in `stubs`; other src imports load for real (pure modules). */
function loadTs(relPath, stubs = {}) {
  const absPath = join(root, relPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const real = createRequire(pathToFileURL(absPath))
  const req = (spec) => {
    if (spec in stubs) return stubs[spec]
    if (spec.startsWith('@/')) return loadTs(`src/${spec.slice(2)}.ts`, stubs)
    if (spec.startsWith('.')) return loadTs(join(dirname(relPath), `${spec}.ts`), stubs)
    return real(spec)
  }
  const m = { exports: {} }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs('src/lib/stripe-onboarding-plan.ts')
const welcomePlan = loadTs('src/lib/signup-welcome-plan.ts')

class StripeUnavailable extends Error {}

/** The Stripe customer the signup page made: what they typed there. */
const MARIA = { email: 'maria@example.com', name: 'Maria Lopez', phone: '(512) 555-0123' }
const SENDER = '+16038034828'
const WELCOME = "Hi Maria, thanks for signing up with Lead Genisys! We're looking forward to onboarding you. If you need to come back to your onboarding form later, it's here: https://clientonboarding.leadgenisys.com/ Reply STOP to opt out."

/**
 * The module with fakes. `sessions` is what Stripe's checkout list returns (a function may throw);
 * `customer` is the Stripe customer; `ghl` answers each text (throwing is GHL saying no).
 */
function setup({ sessions = { data: [] }, member = null, customer = MARIA, ghl = () => {} } = {}) {
  const store = new Map()
  const texts = []
  const slack = []
  const sms = []
  const notes = []
  const prisma = {
    appSetting: {
      findUnique: async ({ where }) => (store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null),
      upsert: async ({ where, create, update }) => {
        store.set(where.key, store.has(where.key) ? update.value : create.value)
        return {}
      },
      findMany: async ({ where }) => where.key.in.filter((k) => store.has(k)).map((key) => ({ key })),
    },
    client: { findFirst: async () => null },
    remindersConfig: { findUnique: async () => ({ senderPhone: SENDER }) },
  }
  const state = { sessions, ghl }
  const alerts = loadTs('src/lib/stripe-signup-alerts.ts', {
    '@/lib/prisma': { prisma },
    '@/lib/ghl': {
      sendSmsToPhone: async (vault, params) => {
        try {
          await state.ghl(params)
        } catch (err) {
          sms.push({ vault, ...params, ok: false })
          throw err
        }
        sms.push({ vault, ...params, ok: true })
        return { contactId: 'contact_1', normalizedPhone: params.phone, rawResponse: {} }
      },
    },
    '@/lib/hub-alerts': { hubAlert: async (text) => void slack.push(text), hubLink: (path) => `https://hub.example${path}` },
    '@/lib/client-journey': { recordJourney: async (_label, fn) => fn(), setJourneyStage: async () => {} },
    '@/lib/onboarding-tracker': { markTrackerStep: async () => ({ ok: true }) },
    '@/lib/team-sms': { textTeam: async (message, label) => (texts.push({ message, label }), []) },
    '@/lib/signup-welcome-plan': welcomePlan,
    '@/lib/stripe-onboarding': {
      checkoutMember: async () => member ?? { valid: false, reason: 'not looked up in this test' },
      claimStripeSignup: async (id) => {
        const key = `stripe.signup:${id}`
        if (store.has(key)) return false
        store.set(key, new Date().toISOString())
        return true
      },
      noteStripeStatus: async (part, data) => void notes.push({ part, data }),
      rememberMember: async () => ({}),
      recentCheckoutSessions: async () => (typeof state.sessions === 'function' ? state.sessions() : state.sessions),
      stripeCustomer: async () => customer,
      StripeUnavailable,
    },
    '@/lib/stripe-onboarding-plan': plan,
  })
  return { alerts, store, texts, slack, sms, notes, state }
}

/** The texts GHL took. */
const delivered = (sms) => sms.filter((s) => s.ok)

/** Only the live Hub texts anyone: run `fn` as if in production. */
async function inProduction(fn) {
  const was = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    return await fn()
  } finally {
    if (was === undefined) delete process.env.NODE_ENV
    else process.env.NODE_ENV = was
  }
}

const news = (over = {}) => ({ kind: 'signup', eventId: 'evt_1', sessionId: 'cs_live_1', customerId: 'cus_1', subscriptionId: 'sub_1', email: 'maria@example.com', name: 'Maria Lopez', phone: null, livemode: true, at: new Date().toISOString(), ...over })
const seconds = (ms) => Math.floor(ms / 1000)

test('the webhook and the poll seeing the same checkout text the team once', async () => {
  const { alerts, texts } = setup()
  await inProduction(async () => {
    assert.equal(await alerts.announceSignup(news(), 'webhook'), true)
    assert.equal(await alerts.announceSignup(news({ eventId: 'poll:cs_live_1' }), 'poll'), false)
    assert.equal(await alerts.announceSignup(news({ eventId: 'evt_1_retry' }), 'webhook'), false, "Stripe's retry of the same checkout")
  })
  assert.equal(texts.length, 1)
  assert.equal(texts[0].label, 'Stripe sign-up')
  assert.match(texts[0].message, /^Genisys: New sign-up! Maria Lopez \(maria@example\.com\) started the free trial\./)
})

test('a sign-up delivered two days late is texted as late, with when it happened', async () => {
  const member = { valid: true, email: 'gtc@example.com', name: 'Terell Collin Gray', phone: null, customerId: 'cus_9', subscriptionId: 'sub_9', subscriptionStatus: 'trialing', trialEnd: '2026-12-18T14:29:58.000Z', periodEnd: null, price: '$297/mo', livemode: true, startedAt: '2026-11-18T14:29:58.000Z' }
  const { alerts, texts, slack, sms } = setup({ member })
  await inProduction(() => alerts.announceSignup(news({ sessionId: 'cs_live_9', at: null }), 'webhook'))
  assert.equal(texts.length, 1)
  assert.match(texts[0].message, /^Genisys: Late sign-up alert\. Terell Collin Gray \(gtc@example\.com\) started the free trial of \$297\/mo on Nov 18 at 9:29 AM ET; first charge Dec 18\./)
  assert.match(slack[0], /signed up Nov 18 at 9:29 AM ET; this alert is late/)
  // Two days on, "thanks for signing up" would read wrong: the team is told instead, so someone can text them.
  assert.equal(sms.length, 0)
  assert.match(texts[0].message, /Their welcome text didn't go out: the Hub heard about the sign-up more than 6 hours after it happened\. https:\/\/hub\.example\/clients$/)
})

test('test-mode checkouts and a Hub outside production never text', async () => {
  const live = setup()
  await inProduction(() => live.alerts.announceSignup(news({ livemode: false, sessionId: 'cs_test_1' }), 'webhook'))
  assert.equal(live.texts.length, 0)
  assert.equal(live.sms.length, 0, 'no welcome text for a test-mode checkout')
  assert.equal(live.notes[0].data.welcome, null)
  const dev = setup()
  await dev.alerts.announceSignup(news(), 'webhook')
  assert.equal(dev.texts.length, 0)
  assert.equal(dev.sms.length, 0, 'no welcome text from a Hub outside production')
  assert.equal(await dev.alerts.maybePollStripeSignups({ force: true }), 0)
})

test('the poll starts by noting the time, then texts only completed live checkouts nobody announced', async () => {
  const { alerts, store, texts, slack, state } = setup()
  await inProduction(async () => {
    assert.equal(await alerts.maybePollStripeSignups({ force: true }), 0, 'the first run only notes the time')
    assert.equal(texts.length, 0)
    const since = Date.parse(JSON.parse(store.get('stripe.signupPoll')).since)
    assert.ok(Math.abs(since - Date.now()) < 10_000)

    const after = seconds(since + 60_000)
    const checkout = (id, over = {}) => ({ id, object: 'checkout.session', mode: 'subscription', status: 'complete', livemode: true, created: after, customer: `cus_${id}`, subscription: `sub_${id}`, customer_details: { email: `${id}@example.com`, name: `Person ${id}` }, ...over })
    state.sessions = {
      data: [
        checkout('new'),
        checkout('webhooked'),
        checkout('before', { created: seconds(Date.parse('2026-11-18T14:29:58Z')) }),
        checkout('open', { status: 'open' }),
        checkout('payment', { mode: 'payment' }),
      ],
    }
    store.set('stripe.signup:webhooked', 'announced by the webhook')
    assert.equal(await alerts.maybePollStripeSignups({ force: true }), 1)
    assert.equal(await alerts.maybePollStripeSignups({ force: true }), 0, 'a second look finds nothing new')
  })
  assert.equal(texts.length, 1)
  assert.match(texts[0].message, /^Genisys: New sign-up! Person new \(new@example\.com\)/)
  assert.match(slack[0], /found by the Hub’s own check of Stripe/)
})

test('a poll Stripe cannot answer says so in the log and returns quietly', async () => {
  const { alerts, state } = setup()
  const warn = console.warn
  const warned = []
  console.warn = (...args) => void warned.push(args.join(' '))
  try {
    await inProduction(async () => {
      await alerts.maybePollStripeSignups({ force: true })
      state.sessions = () => {
        throw new StripeUnavailable('the Vault has no "Stripe Official Restricted"')
      }
      assert.equal(await alerts.maybePollStripeSignups({ force: true }), 0)
    })
  } finally {
    console.warn = warn
  }
  assert.ok(warned.some((w) => /Stripe Official Restricted/.test(w)))
})

// ---- the welcome text to the person who signed up ----

test('the person who signed up gets one welcome text with the onboarding link, from the team line', async () => {
  const { alerts, texts, sms, notes } = setup()
  await inProduction(async () => {
    assert.equal(await alerts.announceSignup(news(), 'webhook'), true)
    assert.equal(await alerts.announceSignup(news({ eventId: 'poll:cs_live_1' }), 'poll'), false)
    assert.equal(await alerts.announceSignup(news({ eventId: 'evt_1_retry' }), 'webhook'), false, "Stripe's retry of the same checkout")
  })
  assert.equal(sms.length, 1, 'texted once, however many doors the checkout came through')
  assert.deepEqual(sms[0], { vault: 'GHL Genisys Token', phone: '+15125550123', message: WELCOME, firstName: 'Maria', lastName: 'Lopez', fromNumber: SENDER, ok: true })
  assert.equal(texts.length, 1)
  assert.doesNotMatch(texts[0].message, /welcome/i, 'the team hears about the welcome text only when it did not go')
  assert.deepEqual(notes.find((n) => n.part === 'signup').data.welcome, { sent: true, why: null })
})

test('their name and phone come from what they typed on the signup page, not the card', async () => {
  // The checkout's own name is the one on the card; the signup page saved the person's on the Stripe customer.
  const { alerts, sms, texts } = setup({ customer: { email: 'maria@example.com', name: 'maria lopez', phone: '512.555.0123' } })
  await inProduction(() => alerts.announceSignup(news({ name: 'LOPEZ ROOFING LLC', phone: null }), 'webhook'))
  assert.equal(delivered(sms).length, 1)
  assert.equal(sms[0].phone, '+15125550123')
  assert.match(sms[0].message, /^Hi Maria, thanks for signing up with Lead Genisys!/)
  assert.match(texts[0].message, /^Genisys: New sign-up! LOPEZ ROOFING LLC \(maria@example\.com\)/, 'the team text is as before')

  // A phone Stripe's own page took wins: it is the newest one they typed.
  const own = setup()
  await inProduction(() => own.alerts.announceSignup(news({ phone: '+1 (737) 555-0199' }), 'webhook'))
  assert.equal(own.sms[0].phone, '+17375550199')
})

test('with no phone on the sign-up there is no welcome text, and the team text says so', async () => {
  const { alerts, sms, texts, notes } = setup({ customer: { email: 'maria@example.com', name: 'Maria Lopez', phone: null } })
  await inProduction(() => alerts.announceSignup(news(), 'webhook'))
  assert.equal(sms.length, 0)
  assert.match(texts[0].message, /^Genisys: New sign-up! Maria Lopez \(maria@example\.com\) started the free trial\. Their welcome text didn't go out: there is no phone number on the sign-up\. https:\/\/hub\.example\/clients$/)
  assert.deepEqual(notes.find((n) => n.part === 'signup').data.welcome, { sent: false, why: 'there is no phone number on the sign-up' })

  // Stripe unreachable for the customer: the same, never a crash.
  const down = setup({ customer: null })
  await inProduction(() => down.alerts.announceSignup(news(), 'webhook'))
  assert.equal(down.sms.length, 0)
  assert.match(down.texts[0].message, /no phone number on the sign-up/)
})

test('GHL refusing the sender number is tried once more from the default line', async () => {
  const { alerts, sms, texts } = setup({
    ghl: (p) => {
      if (p.fromNumber) throw new Error('GHL API error 400: {"message":"This number is not on the location"}')
    },
  })
  await inProduction(() => alerts.announceSignup(news(), 'webhook'))
  assert.deepEqual(sms.map((s) => [s.fromNumber, s.ok]), [[SENDER, false], [undefined, true]])
  assert.doesNotMatch(texts[0].message, /welcome/i)
})

test('a welcome text GHL refuses outright is reported to the team', async () => {
  const { alerts, sms, texts, notes } = setup({
    ghl: () => {
      throw new Error('GHL API error 422: {"message":"Invalid phone number"}')
    },
  })
  await inProduction(() => alerts.announceSignup(news(), 'webhook'))
  assert.equal(sms.length, 2, 'from the sender, then from the default')
  assert.equal(delivered(sms).length, 0)
  assert.match(texts[0].message, /Their welcome text didn't go out: GHL refused it \(GHL API error 422: \{"message":"Invalid phone number"\}\)\. https:\/\/hub\.example\/clients$/)
  assert.equal(notes.find((n) => n.part === 'signup').data.welcome.sent, false)
})

test('an unclear GHL answer is not sent again: the first try may have gone out', async () => {
  const { alerts, sms, texts } = setup({
    ghl: () => {
      throw new Error('fetch failed')
    },
  })
  await inProduction(() => alerts.announceSignup(news(), 'webhook'))
  assert.equal(sms.length, 1)
  assert.match(texts[0].message, /Their welcome text didn't go out: GHL gave no clear answer, so it may have gone out \(fetch failed\)\./)
})

test('a sign-up found by the poll gets its welcome text too', async () => {
  const { alerts, sms, state, store } = setup()
  await inProduction(async () => {
    await alerts.maybePollStripeSignups({ force: true })
    const after = seconds(Date.parse(JSON.parse(store.get('stripe.signupPoll')).since) + 60_000)
    state.sessions = { data: [{ id: 'cs_live_polled', object: 'checkout.session', mode: 'subscription', status: 'complete', livemode: true, created: after, customer: 'cus_p', subscription: 'sub_p', customer_details: { email: 'maria@example.com', name: 'Maria Lopez' } }] }
    assert.equal(await alerts.maybePollStripeSignups({ force: true }), 1)
  })
  assert.equal(delivered(sms).length, 1)
  assert.equal(sms[0].message, WELCOME)
})
