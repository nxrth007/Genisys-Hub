import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

/**
 * The two addresses a sign-up at free.leadgenisys.com goes through: signup-start (the page, before the
 * checkout opens) and checkout-verify (the onboarding form, after it). The real routes, with the asking
 * of Whop and Stripe stood in for.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(relPath, stubs) {
  const absPath = join(root, relPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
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

const { NextRequest } = createRequire(import.meta.url)('next/server')
const PAGE = 'https://free.leadgenisys.com'
const GOOD = { name: 'Maria Lopez', email: 'maria@example.com', phone: '(512) 555-0123', signup_id: 'f1a394e7-5c99-45ab', terms_accepted_at: '2026-12-28T18:59:58.000Z', terms_version: '2026-12-24', terms_text: '$1 today' }

function startRoute({ refused = null, fail = false } = {}) {
  const saved = []
  const route = loadTs('src/app/api/public/signup-start/route.ts', {
    '@/lib/whop-signup': { startRefused: async () => refused, saveStart: async (s) => { if (fail) throw new Error('the database is away'); saved.push(s) } },
  })
  const post = (body, headers = {}) => route.POST(new NextRequest('https://os.leadgenisys.com/api/public/signup-start', { method: 'POST', headers: { origin: PAGE, 'content-type': 'application/json', 'cf-connecting-ip': '203.0.113.7', ...headers }, body: JSON.stringify(body) }))
  return { route, post, saved }
}

test('signup-start: the page may call it, and what they agreed to is kept with their address', async () => {
  const { route, post, saved } = startRoute()
  const pre = route.OPTIONS(new NextRequest('https://os.leadgenisys.com/api/public/signup-start', { method: 'OPTIONS', headers: { origin: PAGE } }))
  assert.deepEqual([pre.status, pre.headers.get('access-control-allow-origin'), pre.headers.get('access-control-allow-headers')], [204, PAGE, 'Content-Type'])
  const res = await post(GOOD)
  assert.deepEqual([res.status, await res.json(), res.headers.get('access-control-allow-origin')], [200, { ok: true }, PAGE])
  assert.deepEqual([saved[0].email, saved[0].ip, saved[0].terms.text], ['maria@example.com', '203.0.113.7', '$1 today'])
})

test('signup-start: another site gets nothing; a repeat or a gap comes back in words; a fault never says no', async () => {
  const other = startRoute()
  assert.equal((await other.post(GOOD, { origin: 'https://evil.example' })).status, 403)
  assert.equal((await other.post(GOOD, { origin: 'https://free.leadgenisys.com.evil.example' })).status, 403)
  assert.equal(other.saved.length, 0)
  const repeat = await startRoute({ refused: 'This email already has an account with us.' }).post(GOOD)
  assert.deepEqual([repeat.status, await repeat.json()], [409, { error: 'This email already has an account with us.' }])
  assert.equal((await startRoute().post({ ...GOOD, terms_accepted_at: null })).status, 400)
  const broken = await startRoute({ fail: true }).post(GOOD)
  assert.deepEqual([broken.status, await broken.json()], [503, { busy: true }], 'the page carries on to the checkout')
})

test('signup-start: one address cannot press the button forever', async () => {
  const { post } = startRoute()
  const codes = []
  for (let i = 0; i < 22; i++) codes.push((await post(GOOD, { 'cf-connecting-ip': '203.0.113.99' })).status)
  assert.deepEqual([codes[0], codes[19], codes[21]], [200, 200, 429])
})

class StripeUnavailable extends Error {}
class WhopUnavailable extends Error {}
class TagadaUnavailable extends Error {}
const no = { valid: false, reason: 'no' }
const yes = (from) => ({ valid: true, email: 'maria@example.com', name: 'Maria Lopez', subscriptionStatus: 'trialing', trialEnd: '2027-01-27T19:00:00.000Z', livemode: true, from })

function verifyRoute({ cardCheck = null, whopSignup = no, whopPayment = no, whopEmail = no, tagadaOrder = no, tagadaEmail = no, stripeCheckout = no, stripeEmail = no, card = { card: 'ok' } } = {}) {
  const asked = []
  const told = []
  const answer = (name, a) => async () => {
    asked.push(name)
    if (a instanceof Error) throw a
    return a
  }
  const route = loadTs('src/app/api/public/checkout-verify/route.ts', {
    '@/lib/hub-alerts': { hubAlertThrottled: async () => {} },
    '@/lib/stripe-onboarding': { StripeUnavailable, STRIPE_KEY_ENTRIES: ['s'], VERIFY_KEY_ENTRIES: ['v'], firstSecret: async () => ({ name: 'v', value: 'form-password' }), noteStripeStatus: async () => {}, checkoutMember: answer('stripe checkout', stripeCheckout), emailMember: answer('stripe email', stripeEmail) },
    '@/lib/whop-signup': { WhopUnavailable, whopSignupMember: answer('whop sign-up', whopSignup), whopPaymentMember: answer('whop payment', whopPayment), whopEmailMember: answer('whop email', whopEmail) },
    '@/lib/whop-prepaid': { trialCardCheck: async (id) => (asked.push(`card of ${id}`), card), tellPrepaidStop: async (o) => (told.push(o), true) },
    '@/lib/tagada': { TagadaUnavailable },
    '@/lib/card-hold': { holdMember: async () => (cardCheck ? (asked.push('card check'), cardCheck) : null) },
    '@/lib/tagada-signup': { tagadaOrderMember: answer('tagada order', tagadaOrder), tagadaEmailMember: answer('tagada email', tagadaEmail) },
  })
  const ask = async (body, key = 'form-password') => {
    const res = await route.POST(new NextRequest('https://os.leadgenisys.com/api/public/checkout-verify', { method: 'POST', headers: { 'x-onboarding-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body) }))
    return { status: res.status, body: await res.json() }
  }
  return { ask, asked, told }
}

test('checkout-verify: a Whop payment is asked of Whop, a Stripe checkout of Stripe, in one shape of answer', async () => {
  const whop = verifyRoute({ whopPayment: yes() })
  const out = await whop.ask({ session_id: 'pay_abcDEF123' })
  assert.deepEqual(out, { status: 200, body: { valid: true, email: 'maria@example.com', name: 'Maria Lopez', subscription_status: 'trialing', trial_end: '2027-01-27T19:00:00.000Z', livemode: true } })
  assert.deepEqual(whop.asked, ['whop payment'])
  const free = verifyRoute({ whopSignup: yes() })
  assert.deepEqual(await free.ask({ session_id: 'signup_f1a394e7-5c99-45ab-890f-7df7116c00ab' }), out)
  assert.deepEqual(free.asked, ['whop sign-up'])
  assert.equal((await verifyRoute().ask({ session_id: 'signup_f1a394e7-5c99-45ab-890f-7df7116c00ab' })).status, 403)
  assert.equal((await verifyRoute().ask({ session_id: 'signup_../../x' })).status, 400)
  const tagada = verifyRoute({ tagadaOrder: yes() })
  assert.equal((await tagada.ask({ session_id: 'order_abc12345' })).status, 200)
  assert.deepEqual(tagada.asked, ['tagada order'])
  assert.equal((await verifyRoute({ tagadaOrder: new TagadaUnavailable('down') }).ask({ session_id: 'order_abc12345' })).status, 503)
  const stripe = verifyRoute({ stripeCheckout: yes() })
  assert.equal((await stripe.ask({ session_id: 'cs_live_abc123' })).status, 200)
  assert.deepEqual(stripe.asked, ['stripe checkout'])
  assert.equal((await verifyRoute().ask({ session_id: 'pay_abcDEF123' })).status, 403)
  assert.equal((await verifyRoute().ask({ session_id: 'pay_../../x' })).status, 400)
  assert.equal((await verifyRoute({ whopPayment: yes() }).ask({ session_id: 'pay_abcDEF123' }, 'wrong')).status, 401)
  assert.equal((await verifyRoute({ whopPayment: new WhopUnavailable('down') }).ask({ session_id: 'pay_abcDEF123' })).status, 503)
})

test('checkout-verify: an email is a member on either; a no needs both to have answered', async () => {
  const ask = (o) => verifyRoute(o).ask({ email: 'maria@example.com' })
  assert.equal((await ask({ whopEmail: yes(), stripeEmail: new StripeUnavailable('closed') })).status, 200, 'Stripe being shut does not hold up a Whop client')
  assert.equal((await ask({ whopEmail: new WhopUnavailable('down'), stripeEmail: yes() })).status, 200)
  assert.equal((await ask({})).status, 403)
  assert.equal((await ask({ whopEmail: new WhopUnavailable('down') })).status, 503)
  assert.equal((await ask({ stripeEmail: new StripeUnavailable('closed') })).status, 503)
  assert.equal((await ask({ tagadaEmail: yes(), whopEmail: new WhopUnavailable('down'), stripeEmail: new StripeUnavailable('closed') })).status, 200)
  assert.equal((await ask({ tagadaEmail: new TagadaUnavailable('down') })).status, 503)
})

test('checkout-verify: a free trial on a prepaid card is stopped with its own answer, by link and by email', async () => {
  const card = { card: 'prepaid', manageUrl: 'https://whop.com/billing/manage/mber_1/' }
  const member = { ...yes(), membershipId: 'mem_1' }
  const stopped = { status: 403, body: { valid: false, error: 'Prepaid card', reason: 'prepaid_card', manage_url: 'https://whop.com/billing/manage/mber_1/' } }
  const link = verifyRoute({ whopSignup: member, card })
  assert.deepEqual(await link.ask({ session_id: 'signup_f1a394e7-5c99-45ab-890f-7df7116c00ab' }), stopped)
  assert.deepEqual(link.told, [{ membershipId: 'mem_1', name: 'Maria Lopez', email: 'maria@example.com' }])
  const email = verifyRoute({ whopEmail: member, stripeEmail: yes(), card })
  assert.deepEqual(await email.ask({ email: 'maria@example.com' }), stopped)
})

test('checkout-verify: a regular card, or one Whop cannot name, gets in; Stripe and Tagada members are not asked about', async () => {
  const member = { ...yes(), membershipId: 'mem_1' }
  for (const card of [{ card: 'ok' }, { card: 'unknown', why: 'Whop took too long to say' }]) {
    const r = verifyRoute({ whopSignup: member, card })
    assert.equal((await r.ask({ session_id: 'signup_f1a394e7-5c99-45ab-890f-7df7116c00ab' })).status, 200)
    assert.deepEqual([r.asked, r.told], [['whop sign-up', 'card of mem_1'], []])
  }
  const tagada = verifyRoute({ tagadaOrder: { ...yes(), membershipId: 'sub_1' }, card: { card: 'prepaid', manageUrl: 'x' } })
  assert.equal((await tagada.ask({ session_id: 'order_abc12345' })).status, 200)
  assert.deepEqual(tagada.asked, ['tagada order'])
})

test('checkout-verify: a free trial whose card was checked on Tagada is answered from that, and Whop isn’t asked', async () => {
  const t = verifyRoute({ cardCheck: yes({ membershipId: 'sub_1' }) })
  const out = await t.ask({ session_id: 'signup_f1a394e7-5c99-45ab-890f-7df7116c00ab' })
  assert.deepEqual([out.status, out.body.valid], [200, true])
  assert.deepEqual(t.asked, ['card check'])
  assert.equal((await verifyRoute({ cardCheck: { valid: false, reason: 'card check declined' }, whopSignup: yes() }).ask({ session_id: 'signup_f1a394e7-5c99-45ab-890f-7df7116c00ab' })).status, 403)
})

// --- The $1 card check -------------------------------------------------------

function holdRoute(offer) {
  const asked = []
  const route = loadTs('src/app/api/public/card-hold/route.ts', {
    ...(offer ? { '@/lib/signup-offer': offer } : {}),
    '@/lib/hub-alerts': { hubAlertThrottled: async () => {} },
    '@/lib/tagada': { TagadaUnavailable },
    '@/lib/card-hold': {
      startHold: async (o, mode) => (asked.push(['start', mode, o.email, o.instrument]), { ok: true, hold: 'h', clientSecret: 'cs' }),
      finishSignup: async (id, mode) => (asked.push(['finish', mode, id]), { is: 'done', sessionId: `signup_${id}` }),
    },
  })
  const ask = async (body, origin = 'https://free.leadgenisys.com') => {
    const res = await route.POST(new NextRequest('https://os.leadgenisys.com/api/public/card-hold', { method: 'POST', headers: { ...(origin ? { origin } : {}), 'content-type': 'application/json' }, body: JSON.stringify(body) }))
    return { status: res.status, body: await res.json() }
  }
  return { ask, asked }
}
const START = { step: 'start', signup_id: 'f1a394e7-5c99-45ab-890f-7df7116c00ab', email: 'Maria@example.com', payment_method: 'inst_abc12345' }

test('card-hold: switched off, it does nothing for anyone', async () => {
  const t = holdRoute()
  for (const origin of ['https://free.leadgenisys.com', 'https://preview--x.lovable.app', 'http://localhost:8080']) {
    const out = await t.ask(START, origin)
    assert.deepEqual([out.status, out.body.off], [503, true], origin)
  }
  for (const origin of [null, 'https://evil.example', 'https://free.leadgenisys.com.evil.example']) assert.equal((await t.ask(START, origin)).status, 403)
  assert.deepEqual(t.asked, [])
})

test('card-hold: real cards only from the real page, test cards only from a preview', async () => {
  const on = holdRoute({ SIGNUP_OFFER: 'tagada-free', CARD_HOLD_TEST: false })
  assert.deepEqual(await on.ask(START), { status: 200, body: { client_secret: 'cs' } })
  assert.deepEqual(await on.ask({ step: 'finish', signup_id: START.signup_id }), { status: 200, body: { done: true, session_id: `signup_${START.signup_id}` } })
  assert.equal((await on.ask(START, 'https://preview--x.lovable.app')).status, 503)
  assert.deepEqual(on.asked, [['start', 'live', 'maria@example.com', 'inst_abc12345'], ['finish', 'live', START.signup_id]])
  const testing = holdRoute({ SIGNUP_OFFER: 'whop', CARD_HOLD_TEST: true })
  assert.equal((await testing.ask(START)).status, 503, 'the real page stays on Whop')
  assert.equal((await testing.ask(START, 'http://localhost:8080')).status, 200)
  assert.equal(testing.asked[0][1], 'test')
  for (const bad of [{ payment_method: '4242424242424242' }, { email: 'x' }, { signup_id: '../x' }, { step: 'capture' }]) assert.equal((await on.ask({ ...START, ...bad })).status, 400)
})
