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
const nudgePlan = loadTs('src/lib/signup-nudge-plan.ts')

class StripeUnavailable extends Error {}

/** The Stripe customer the signup page made: what they typed there. */
const MARIA = { email: 'maria@example.com', name: 'Maria Lopez', phone: '(512) 555-0123' }
const SENDER = '+16038034828'
const WELCOME = "Hi Maria, thanks for signing up with Lead Genisys! We're looking forward to onboarding you. If you need to come back to your onboarding form later, it's here: https://clientonboarding.leadgenisys.com/ Reply STOP to opt out."

/**
 * The module with fakes. `sessions` is what Stripe's checkout list returns (a function may throw);
 * `customer` is the Stripe customer; `ghl` answers each text (throwing is GHL saying no).
 */
function setup({ sessions = { data: [] }, member = null, customer = MARIA, ghl = () => {}, signedUp = () => false } = {}) {
  const store = new Map()
  const texts = []
  const slack = []
  const sms = []
  const notes = []
  const emails = []
  const prisma = {
    appSetting: {
      findUnique: async ({ where }) => (store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null),
      upsert: async ({ where, create, update }) => {
        store.set(where.key, store.has(where.key) ? update.value : create.value)
        return {}
      },
      findMany: async ({ where }) => {
        const keys = where.key.in ? where.key.in.filter((k) => store.has(k)) : [...store.keys()].filter((k) => k.startsWith(where.key.startsWith))
        return keys.map((key) => ({ key, value: store.get(key) }))
      },
      deleteMany: async ({ where }) => {
        if (state.dbFail?.(where.key)) throw new Error('the database is away')
        return { count: store.delete(where.key) ? 1 : 0 }
      },
    },
    client: { findFirst: async () => null },
    remindersConfig: { findUnique: async () => ({ senderPhone: SENDER }) },
  }
  /**
   * `inbound`: what came in on the GHL line (ms, or { at, messageType }); `conversations`: stands in for
   * GHL's conversation search when set (to throw); `dbFail(key)`: a delete that fails.
   */
  const state = { sessions, ghl, signedUp, inbound: [], conversations: null, dbFail: null }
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
      findContactByPhone: async () => null,
      // The first text made one conversation with the contact (its summary says nothing about dates here), and
      // GHL's answer also carries someone else's conversation, in which that someone wrote in just now.
      getConversations: async (_vault, { contactId }) =>
        state.conversations ? state.conversations() : { conversations: contactId === 'contact_1' ? [{ id: 'conv_other', contactId: 'contact_9' }, { id: 'conv_1', contactId: 'contact_1' }] : [] },
      getConversationMessages: async (convId) => ({
        messages: {
          messages:
            convId === 'conv_other'
              ? [{ id: 'theirs', direction: 'inbound', dateAdded: new Date().toISOString(), messageType: 'TYPE_SMS' }]
              : state.inbound
                  .map((m, i) => ({ id: `msg_${i}`, direction: 'inbound', dateAdded: new Date(typeof m === 'number' ? m : m.at).toISOString(), messageType: typeof m === 'number' ? 'TYPE_SMS' : m.messageType }))
                  .reverse(),
        },
      }),
    },
    '@/lib/hub-alerts': { hubAlert: async (text) => void slack.push(text), hubLink: (path) => `https://hub.example${path}` },
    '@/lib/client-journey': { recordJourney: async (_label, fn) => fn(), setJourneyStage: async () => {} },
    '@/lib/onboarding-tracker': { markTrackerStep: async () => ({ ok: true }) },
    '@/lib/team-sms': { textTeam: async (message, label) => (texts.push({ message, label }), []) },
    '@/lib/signup-welcome-plan': welcomePlan,
    '@/lib/onboarding-emails': { sendWelcomeEmail: async (o) => (emails.push(o), { sent: true }) },
    '@/lib/stripe-onboarding': {
      checkoutMember: async () => state.member ?? member ?? { valid: false, reason: 'not looked up in this test' },
      claimStripeSignup: async (id) => {
        const key = `stripe.signup:${id}`
        if (store.has(key)) return false
        store.set(key, new Date().toISOString())
        return true
      },
      claimCardCheckStuck: async (id) => {
        const key = `stripe.cardCheckStuck:${id}`
        if (store.has(key)) return false
        store.set(key, new Date().toISOString())
        return true
      },
      claimStripeNudge: async (id) => {
        const key = `stripe.nudge:${id}`
        if (store.has(key)) return false
        store.set(key, new Date().toISOString())
        return true
      },
      customerSignedUp: async (id) => state.signedUp(id),
      noteStripeStatus: async (part, data) => void notes.push({ part, data }),
      rememberMember: async () => ({}),
      recentCheckoutSessions: async () => (typeof state.sessions === 'function' ? state.sessions() : state.sessions),
      stripeCustomer: async () => customer,
      StripeUnavailable,
    },
    '@/lib/stripe-onboarding-plan': plan,
  })
  return { alerts, store, texts, slack, sms, notes, state, emails }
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

test('a $1 card check with no trial yet welcomes nobody; the poll announces it once the trial is there', async () => {
  const { alerts, texts, sms, emails, store, state } = setup({ member: { valid: false, reason: plan.NO_SUBSCRIPTION } })
  const check = (over = {}) => news({ cardCheck: true, subscriptionId: null, ...over })
  await inProduction(async () => {
    assert.equal(await alerts.announceSignup(check(), 'webhook'), false)
    assert.deepEqual([texts.length, sms.length, emails.length], [0, 0, 0])
    assert.equal(store.has('stripe.signup:cs_live_1'), false, 'left for the poll')
    state.member = { valid: true, email: 'maria@example.com', name: 'Maria Lopez', phone: null, customerId: 'cus_1', subscriptionId: 'sub_1', subscriptionStatus: 'trialing', trialEnd: '2027-01-21T15:00:00.000Z', periodEnd: null, price: '$297/mo', livemode: true, startedAt: new Date().toISOString() }
    assert.equal(await alerts.announceSignup(check(), 'poll'), true)
    assert.equal(await alerts.announceSignup(check(), 'webhook'), false)
  })
  assert.equal(texts.length, 1)
  assert.match(texts[0].message, /New sign-up! Maria Lopez .* of \$297\/mo; first charge Jan 21/)
  assert.equal(delivered(sms).length, 1)
})

test('a $1 card check whose trial never starts texts the team once, after 15 minutes', async () => {
  const { alerts, texts, sms } = setup({ member: { valid: false, reason: plan.NO_SUBSCRIPTION } })
  const old = news({ cardCheck: true, subscriptionId: null, at: new Date(Date.now() - 20 * 60_000).toISOString() })
  await inProduction(async () => {
    assert.equal(await alerts.announceSignup(old, 'poll'), false)
    assert.equal(await alerts.announceSignup(old, 'poll'), false)
  })
  assert.equal(texts.length, 1)
  assert.match(texts[0].message, /Maria Lopez \(maria@example\.com\) passed the \$1 card check at sign-up, but Stripe never started the free trial/)
  assert.equal(sms.length, 0)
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

test('the person who signed up also gets the welcome email, with their checkout for the sign-in link; never from test mode', async () => {
  const { alerts, emails, notes } = setup()
  await inProduction(() => alerts.announceSignup(news(), 'webhook'))
  assert.equal(emails.length, 1)
  assert.equal(emails[0].sessionId, 'cs_live_1')
  assert.equal(emails[0].name, 'Maria Lopez')
  assert.ok(emails[0].email)
  assert.deepEqual(notes.find((n) => n.part === 'signup').data.welcomeEmail, { sent: true, why: null })
  const test = setup()
  await inProduction(() => test.alerts.announceSignup(news({ livemode: false }), 'webhook'))
  assert.equal(test.emails.length, 0)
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

// ---- the "didn't finish" text to someone who stopped before their card ----

const MIN = 60_000
/** 1 PM Eastern on a winter weekday. */
const T0 = Date.parse('2026-12-01T18:00:00Z')
const pollAt = (alerts, at) => alerts.maybePollStripeSignups({ force: true, now: at })
const open = (id, at, over = {}) => ({ id, object: 'checkout.session', mode: 'subscription', status: 'open', livemode: true, created: seconds(at), customer: `cus_${id}`, ...over })
const nudges = (sms) => sms.filter((s) => s.message.includes("it's Ethan from Lead Genisys"))

/** A Hub whose first two looks at Stripe have noted when the sign-up poll and the text started. */
async function started(opts = {}, at = T0) {
  const ctx = setup(opts)
  await inProduction(async () => {
    await pollAt(ctx.alerts, at)
    await pollAt(ctx.alerts, at)
  })
  assert.ok(ctx.store.has('stripe.nudgeSince'))
  return ctx
}

test('someone who stops before their card gets one text half an hour later, from Ethan, with both links', async () => {
  const ctx = await started()
  ctx.state.sessions = { data: [open('maria', T0 + MIN)] }
  await inProduction(async () => {
    await pollAt(ctx.alerts, T0 + 20 * MIN)
    assert.equal(ctx.sms.length, 0, 'not yet: they may still be typing their card in')
    await pollAt(ctx.alerts, T0 + 32 * MIN)
    await pollAt(ctx.alerts, T0 + 40 * MIN)
  })
  assert.equal(ctx.sms.length, 1, 'once, however many looks see the checkout')
  assert.deepEqual(ctx.sms[0], { vault: 'GHL Genisys Token', phone: '+15125550123', message: nudgePlan.signupNudgeText('Maria Lopez'), firstName: 'Maria', lastName: 'Lopez', fromNumber: SENDER, ok: true })
  assert.ok(ctx.sms[0].message.includes('https://free.leadgenisys.com/signup'))
  assert.ok(ctx.sms[0].message.includes('https://contractors.leadgenisys.com'))
  assert.equal(ctx.texts.length, 0, 'the team is not texted about it')
})

test('no text once they finish: on another try, or a trial Stripe has for them', async () => {
  const again = await started()
  again.state.sessions = { data: [open('maria', T0 + MIN), open('maria-2', T0 + 5 * MIN, { customer: 'cus_maria', status: 'complete' })] }
  await inProduction(() => pollAt(again.alerts, T0 + 40 * MIN))
  assert.equal(nudges(again.sms).length, 0)
  assert.equal(delivered(again.sms).length, 1, 'they got the welcome text instead')

  const trial = await started({ signedUp: () => true })
  trial.state.sessions = { data: [open('maria', T0 + MIN)] }
  await inProduction(() => pollAt(trial.alerts, T0 + 40 * MIN))
  assert.equal(trial.sms.length, 0)
  assert.ok(trial.store.has('stripe.nudge:cus_maria'), 'checked once, not on every look')
})

test('at night the text waits for 11 AM Eastern, and nothing is used up meanwhile', async () => {
  const night = Date.parse('2026-12-02T02:00:00Z') // 9 PM Eastern
  const ctx = await started({}, night)
  ctx.state.sessions = { data: [open('maria', night + MIN)] }
  await inProduction(() => pollAt(ctx.alerts, night + 40 * MIN))
  assert.equal(ctx.sms.length, 0)
  assert.equal(ctx.store.has('stripe.nudge:cus_maria'), false)
  await inProduction(() => pollAt(ctx.alerts, Date.parse('2026-12-02T16:05:00Z'))) // 11:05 AM Eastern
  assert.equal(nudges(ctx.sms).length, 1)
})

test('one text per person: two emails on one phone are still one person', async () => {
  const ctx = await started()
  ctx.state.sessions = { data: [open('first-email', T0 + MIN), open('second-email', T0 + 3 * MIN)] }
  await inProduction(() => pollAt(ctx.alerts, T0 + 40 * MIN))
  assert.equal(nudges(ctx.sms).length, 1)
})

test('checkouts from before it was switched on are never texted', async () => {
  const ctx = await started()
  ctx.state.sessions = { data: [open('earlier', T0 - 10 * MIN)] }
  await inProduction(() => pollAt(ctx.alerts, T0 + 40 * MIN))
  assert.equal(ctx.sms.length, 0)
})

test('no phone on the sign-up means no text; Stripe not answering means the next look tries again', async () => {
  const none = await started({ customer: { email: 'maria@example.com', name: 'Maria Lopez', phone: null } })
  none.state.sessions = { data: [open('maria', T0 + MIN)] }
  await inProduction(() => pollAt(none.alerts, T0 + 40 * MIN))
  assert.equal(none.sms.length, 0)
  assert.ok(none.store.has('stripe.nudge:cus_maria'))

  const down = await started()
  down.state.sessions = { data: [open('maria', T0 + MIN)] }
  down.state.signedUp = () => {
    throw new StripeUnavailable('Stripe answered 500')
  }
  const warn = console.warn
  console.warn = () => {}
  try {
    await inProduction(() => pollAt(down.alerts, T0 + 40 * MIN))
  } finally {
    console.warn = warn
  }
  assert.equal(down.sms.length, 0)
  assert.equal(down.store.has('stripe.nudge:cus_maria'), false)
  down.state.signedUp = () => false
  await inProduction(() => pollAt(down.alerts, T0 + 45 * MIN))
  assert.equal(nudges(down.sms).length, 1)
})

// ---- the follow-ups: days 2 and 5 after the first text ----

const DAY = 24 * 60 * MIN
/** When Maria's first text goes in firstTextSent. */
const FIRST_AT = T0 + 32 * MIN
const followUps = (sms) => sms.filter((s) => /Ethan again|last one from me/.test(s.message))
/** Run `fn` with console.warn quiet (the follow-ups warn about what they pass over or can't check). */
async function quietly(fn) {
  const warn = console.warn
  console.warn = () => {}
  try {
    return await fn()
  } finally {
    console.warn = warn
  }
}

/** A Hub that has sent Maria the first text, at FIRST_AT; Stripe's list has since moved on. */
async function firstTextSent(opts = {}) {
  const ctx = await started(opts)
  ctx.state.sessions = { data: [open('maria', T0 + MIN)] }
  await inProduction(() => pollAt(ctx.alerts, FIRST_AT))
  assert.equal(nudges(ctx.sms).length, 1)
  ctx.state.sessions = { data: [] }
  return ctx
}

test('the follow-ups: Ethan again two days after the first text, a last one on day 5, then the run is over', async () => {
  const ctx = await firstTextSent()
  const run = JSON.parse(ctx.store.get('stripe.nudgeSeq:cus_maria'))
  assert.deepEqual(run, { v: 1, customerId: 'cus_maria', sessionId: 'maria', to: '+15125550123', name: 'Maria Lopez', firstName: 'Maria', lastName: 'Lopez', contactId: 'contact_1', sent: [new Date(FIRST_AT).toISOString()], skipped: [] })
  await inProduction(async () => {
    await pollAt(ctx.alerts, FIRST_AT + DAY)
    assert.equal(followUps(ctx.sms).length, 0, 'day 1: nothing')
    await pollAt(ctx.alerts, FIRST_AT + 2 * DAY)
    assert.equal(followUps(ctx.sms).length, 1, 'day 2')
    assert.deepEqual(ctx.sms[1], { vault: 'GHL Genisys Token', phone: '+15125550123', message: nudgePlan.signupFollowUpText(0, 'Maria Lopez'), firstName: 'Maria', lastName: 'Lopez', fromNumber: SENDER, ok: true })
    await pollAt(ctx.alerts, FIRST_AT + 2 * DAY + 5 * MIN)
    await pollAt(ctx.alerts, FIRST_AT + 4 * DAY)
    assert.equal(followUps(ctx.sms).length, 1, 'once, however many looks')
    await pollAt(ctx.alerts, FIRST_AT + 5 * DAY)
    assert.equal(followUps(ctx.sms).length, 2, 'day 5')
    assert.equal(ctx.sms[2].message, nudgePlan.signupFollowUpText(1, 'Maria Lopez'))
    await pollAt(ctx.alerts, FIRST_AT + 5 * DAY + 5 * MIN)
    await pollAt(ctx.alerts, FIRST_AT + 9 * DAY)
  })
  assert.equal(ctx.sms.length, 3, 'three texts in all')
  assert.equal(ctx.store.has('stripe.nudgeSeq:cus_maria'), false, 'the run is over')
  const done = JSON.parse(ctx.store.get('stripe.nudgeDone:cus_maria'))
  assert.equal(done.sent.length, 3)
  assert.equal(done.why, 'every follow-up has been sent')
  assert.equal(ctx.texts.length, 0, 'the team is not texted about any of it')
})

test('no follow-up once they have signed up: Stripe has a trial for them, or a sign-up was announced on their phone', async () => {
  const stripe = await firstTextSent()
  stripe.state.signedUp = () => true
  await inProduction(() => pollAt(stripe.alerts, FIRST_AT + 2 * DAY))
  assert.equal(followUps(stripe.sms).length, 0)
  assert.equal(JSON.parse(stripe.store.get('stripe.nudgeDone:cus_maria')).why, 'they signed up')

  // Another email, same phone: the sign-up's announcement writes the phone down, and the follow-ups check it.
  const phone = await firstTextSent()
  await inProduction(() => phone.alerts.announceSignup(news({ sessionId: 'cs_live_2', customerId: 'cus_other', email: 'maria2@example.com' }), 'webhook'))
  assert.ok(phone.store.has('stripe.signedUp:+15125550123'))
  assert.ok(phone.store.has('stripe.signedUp:cus_other'))
  await inProduction(() => pollAt(phone.alerts, FIRST_AT + 2 * DAY))
  assert.equal(followUps(phone.sms).length, 0)
  assert.equal(JSON.parse(phone.store.get('stripe.nudgeDone:cus_maria')).why, 'they signed up')
})

test('no follow-up once they have written back; a message from before the first text does not count', async () => {
  const replied = await firstTextSent()
  replied.state.inbound = [FIRST_AT + 3 * 60 * MIN]
  await inProduction(() => pollAt(replied.alerts, FIRST_AT + 2 * DAY))
  assert.equal(followUps(replied.sms).length, 0)
  assert.equal(JSON.parse(replied.store.get('stripe.nudgeDone:cus_maria')).why, 'they wrote back')

  const earlier = await firstTextSent()
  earlier.state.inbound = [T0 - 3 * DAY]
  await inProduction(() => pollAt(earlier.alerts, FIRST_AT + 2 * DAY))
  assert.equal(followUps(earlier.sms).length, 1)
})

test('when GHL cannot say whether they wrote back, the follow-up waits for the next look', async () => {
  const ctx = await firstTextSent()
  ctx.state.conversations = () => {
    throw new Error('GHL API error 503')
  }
  await quietly(() => inProduction(() => pollAt(ctx.alerts, FIRST_AT + 2 * DAY)))
  assert.equal(followUps(ctx.sms).length, 0)
  assert.ok(ctx.store.has('stripe.nudgeSeq:cus_maria'), 'still running')
  ctx.state.conversations = null
  await inProduction(() => pollAt(ctx.alerts, FIRST_AT + 2 * DAY + 5 * MIN))
  assert.equal(followUps(ctx.sms).length, 1)
})

test('a follow-up GHL refuses ends the run: no day-5 text', async () => {
  const ctx = await firstTextSent()
  ctx.state.ghl = (p) => {
    if (/Ethan again/.test(p.message)) throw new Error('GHL API error 400: {"message":"Contact has DND enabled"}')
  }
  await quietly(() =>
    inProduction(async () => {
      await pollAt(ctx.alerts, FIRST_AT + 2 * DAY)
      await pollAt(ctx.alerts, FIRST_AT + 5 * DAY)
    }),
  )
  assert.equal(delivered(followUps(ctx.sms)).length, 0)
  assert.equal(ctx.store.has('stripe.nudgeSeq:cus_maria'), false)
  assert.match(JSON.parse(ctx.store.get('stripe.nudgeDone:cus_maria')).why, /^text 2 didn't go: GHL refused it/)
})

test('a follow-up the Hub missed by more than two days is passed over; the next still goes on its day', async () => {
  const ctx = await firstTextSent()
  await quietly(() =>
    inProduction(async () => {
      await pollAt(ctx.alerts, FIRST_AT + 4 * DAY + 3 * 60 * MIN)
      assert.equal(followUps(ctx.sms).length, 0)
      await pollAt(ctx.alerts, FIRST_AT + 5 * DAY)
    }),
  )
  assert.equal(followUps(ctx.sms).length, 1)
  assert.equal(ctx.sms[1].message, nudgePlan.signupFollowUpText(1, 'Maria Lopez'))
  const done = JSON.parse(ctx.store.get('stripe.nudgeDone:cus_maria'))
  assert.equal(done.skipped.length, 1)
  assert.equal(done.sent.length, 2)
})

test('a follow-up due at night waits for 11 AM Eastern', async () => {
  const ctx = await firstTextSent()
  await inProduction(async () => {
    await pollAt(ctx.alerts, FIRST_AT + 2 * DAY + 8 * 60 * MIN) // 9:32 PM Eastern on day 2
    assert.equal(followUps(ctx.sms).length, 0)
    await pollAt(ctx.alerts, Date.parse('2026-12-04T16:05:00Z')) // 11:05 AM Eastern the next morning
  })
  assert.equal(followUps(ctx.sms).length, 1)
})

test('a customer Stripe no longer has ends the run; Stripe being down only makes it wait', async () => {
  const gone = await firstTextSent()
  gone.state.signedUp = () => {
    throw new StripeUnavailable("Stripe answered 404: No such customer: 'cus_maria'")
  }
  await inProduction(() => pollAt(gone.alerts, FIRST_AT + 2 * DAY))
  assert.equal(followUps(gone.sms).length, 0)
  assert.equal(JSON.parse(gone.store.get('stripe.nudgeDone:cus_maria')).why, 'Stripe no longer has this customer')

  const down = await firstTextSent()
  down.state.signedUp = () => {
    throw new StripeUnavailable('Stripe answered 500: something broke')
  }
  await quietly(() => inProduction(() => pollAt(down.alerts, FIRST_AT + 2 * DAY)))
  assert.equal(followUps(down.sms).length, 0)
  assert.ok(down.store.has('stripe.nudgeSeq:cus_maria'), 'still running')
  down.state.signedUp = () => false
  await inProduction(() => pollAt(down.alerts, FIRST_AT + 2 * DAY + 5 * MIN))
  assert.equal(followUps(down.sms).length, 1)
})

test("GHL's own activity entries in the conversation are not a reply", async () => {
  const ctx = await firstTextSent()
  ctx.state.inbound = [{ at: FIRST_AT + 60 * MIN, messageType: 'TYPE_ACTIVITY_CONTACT' }]
  await inProduction(() => pollAt(ctx.alerts, FIRST_AT + 2 * DAY))
  assert.equal(followUps(ctx.sms).length, 1)
  ctx.state.inbound.push({ at: FIRST_AT + 3 * DAY, messageType: 'TYPE_CALL' })
  await inProduction(() => pollAt(ctx.alerts, FIRST_AT + 5 * DAY))
  assert.equal(followUps(ctx.sms).length, 1, 'a call from them is a reply')
  assert.equal(JSON.parse(ctx.store.get('stripe.nudgeDone:cus_maria')).why, 'they wrote back')
})

test("one run's trouble leaves the others alone", async () => {
  const ctx = await started()
  ctx.state.dbFail = (key) => key === 'stripe.nudgeSeq:cus_broken'
  ctx.store.set('stripe.nudgeSeq:cus_broken', '{"v":1') // first in line, and its closing keeps failing
  ctx.state.sessions = { data: [open('maria', T0 + MIN)] }
  const error = console.error
  console.error = () => {}
  try {
    await inProduction(async () => {
      await pollAt(ctx.alerts, FIRST_AT)
      ctx.state.sessions = { data: [] }
      await pollAt(ctx.alerts, FIRST_AT + 2 * DAY)
    })
  } finally {
    console.error = error
  }
  assert.equal(followUps(ctx.sms).length, 1, 'Maria still gets hers')
  assert.ok(ctx.store.has('stripe.nudgeSeq:cus_broken'), 'the broken one is left for the next look')
})

test('a run that cannot be read is closed, never texted; people texted before runs were kept get no follow-ups', async () => {
  const ctx = await started()
  ctx.store.set('stripe.nudgeSeq:cus_broken', '{"v":1')
  ctx.store.set('stripe.nudge:cus_earlier', '2026-11-30T21:00:00.000Z') // a first text from before runs were kept: no run, nothing to follow up
  await inProduction(() => pollAt(ctx.alerts, T0 + 5 * MIN))
  assert.equal(ctx.sms.length, 0)
  assert.equal(ctx.store.has('stripe.nudgeSeq:cus_broken'), false)
  assert.match(JSON.parse(ctx.store.get('stripe.nudgeDone:cus_broken')).why, /couldn't be read/)
})
