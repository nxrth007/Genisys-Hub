import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

/** The card-update text: one per failed subscription invoice, off until switched on. The real modules run with a fake database, Stripe and GHL. */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
function loadTs(relPath, stubs = {}) {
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

const plan = loadTs('src/lib/card-update-plan.ts')
const URL_ = 'https://invoice.stripe.com/i/acct_1/live_abc?s=ap'
const invoice = (over = {}) => ({
  id: 'in_1', livemode: true, status: 'open', collection_method: 'charge_automatically', attempt_count: 1, amount_remaining: 29700, currency: 'usd',
  created: Date.parse('2026-12-24T02:00:00Z') / 1000, customer: 'cus_1', customer_name: 'Maria Lopez', customer_email: 'maria@example.com', customer_phone: '(512) 555-0123',
  hosted_invoice_url: URL_, parent: { subscription_details: { subscription: 'sub_1' } }, ...over,
})
const OK = { subscriptionStatus: 'past_due', cancelAtPeriodEnd: false, churned: false, optedOut: false, winbackSent: false }

test('the text names the amount, links only to Stripe, and stays plain SMS characters', () => {
  const p = plan.planCardUpdate(plan.readFailedInvoice(invoice()), OK)
  assert.equal(p.send, true)
  assert.equal(p.to, '+15125550123')
  assert.equal(p.message, `Hi Maria, it's Lead Genisys. Your $297 website payment didn't go through. You can pay with a different card here, on Stripe's secure page, and we'll use that card from then on: ${URL_} Questions? Just reply to this text. Reply STOP to opt out.`)
  assert.match(p.message, /^[\x20-\x7e]+$/)
})

test('only a live, open, already-tried subscription invoice counts as failed', () => {
  assert.ok(plan.readFailedInvoice(invoice()))
  assert.ok(plan.readFailedInvoice(invoice({ parent: undefined, subscription: 'sub_1' })), 'the older invoice shape')
  for (const over of [{ livemode: false }, { status: 'paid' }, { attempt_count: 0 }, { amount_remaining: 0 }, { collection_method: 'send_invoice' }, { parent: null }]) {
    assert.equal(plan.readFailedInvoice(invoice(over)), null, JSON.stringify(over))
  }
})

test('nobody who left, was churned, said STOP or already has the win-back offer is texted', () => {
  const inv = plan.readFailedInvoice(invoice())
  for (const over of [{ subscriptionStatus: 'canceled' }, { subscriptionStatus: null }, { cancelAtPeriodEnd: true }, { churned: true }, { optedOut: true }, { winbackSent: true }]) {
    assert.equal(plan.planCardUpdate(inv, { ...OK, ...over }).send, false, JSON.stringify(over))
  }
  assert.equal(plan.planCardUpdate({ ...inv, phone: null }, OK).send, false)
  assert.equal(plan.planCardUpdate({ ...inv, url: 'https://evil.example/pay' }, OK).send, false)
})

const NOON = Date.parse('2026-12-24T17:00:00Z') // 12 PM Eastern
const MIN = 60_000

function setup(invoices) {
  const store = new Map()
  const sms = []
  const writes = []
  const state = { write: { ok: true }, invoices, listError: null, sub: { status: 'past_due', cancel_at_period_end: false }, client: null, lifecycle: 'active', winback: null, send: { sent: true, contactId: 'c' } }
  const prisma = {
    appSetting: {
      findUnique: async ({ where }) => (store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null),
      findMany: async ({ where }) => [...store].filter(([k]) => k.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value })),
      upsert: async ({ where, create, update }) => void store.set(where.key, store.has(where.key) ? update.value : create.value),
      update: async ({ where, data }) => void store.set(where.key, data.value),
      create: async ({ data }) => {
        if (store.has(data.key)) throw Object.assign(new Error('taken'), { code: 'P2002' })
        store.set(data.key, data.value)
      },
    },
    client: { findUnique: async () => ({ lifecycle: state.lifecycle }) },
    winbackCampaign: { findFirst: async () => state.winback },
  }
  const mod = loadTs('src/lib/card-update-texts.ts', {
    '@/lib/prisma': { prisma },
    '@/lib/stripe-billing': {
      paymentsStripeKey: async () => ({ name: 'k', value: 'v' }),
      stripeList: async () => ({ items: state.invoices, error: state.listError, denied: null, truncated: false }),
      stripeRead: async () => ({ ok: true, status: 200, data: state.sub }),
    },
    '@/lib/stripe-signup-alerts': { textFromTeamLine: async (p) => (sms.push(p), state.send) },
    '@/lib/winback/engine': { resolveClient: async () => state.client, stripeWrite: async (path, params) => (writes.push({ path, params, smsBefore: sms.length }), state.write) },
    '@/lib/stripe-subscription-actions': { canChangeSubscriptions: async () => true },
  })
  return { mod, store, sms, state, writes }
}

async function inProduction(fn) {
  const was = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    await fn()
  } finally {
    process.env.NODE_ENV = was
  }
}

test('off by default: nothing is sent, and the preview shows what would be', async () => {
  const { mod, sms } = setup([invoice()])
  await inProduction(async () => assert.equal(await mod.maybeSendCardUpdateTexts(NOON), 0))
  const p = await mod.cardTextsPreview()
  assert.equal(p.on, false)
  assert.equal(p.open[0].wouldText, '+15125550123')
  assert.equal(sms.length, 0)
})

test('switched on: one text per invoice however often Stripe retries, and none for older failures', async () => {
  const old = invoice({ id: 'in_old', created: Date.parse('2026-12-17T00:00:00Z') / 1000 })
  const { mod, sms, state } = setup([invoice(), old])
  await mod.switchCardTexts(true, Date.parse('2026-12-23T00:00:00Z'))
  await inProduction(async () => {
    assert.equal(await mod.maybeSendCardUpdateTexts(NOON), 1)
    state.invoices = [invoice({ attempt_count: 4 }), old]
    assert.equal(await mod.maybeSendCardUpdateTexts(NOON + 6 * MIN), 0)
  })
  assert.equal(sms.length, 1)
  assert.equal((await mod.cardTextsPreview()).texted[0].sent, true)
})

test('a night-time failure waits for 11 AM Eastern', async () => {
  const { mod, sms } = setup([invoice()])
  await mod.switchCardTexts(true, Date.parse('2026-12-23T00:00:00Z'))
  await inProduction(async () => {
    assert.equal(await mod.maybeSendCardUpdateTexts(Date.parse('2026-12-24T03:00:00Z')), 0)
    assert.equal(await mod.maybeSendCardUpdateTexts(Date.parse('2026-12-24T15:59:00Z')), 0)
    assert.equal(await mod.maybeSendCardUpdateTexts(Date.parse('2026-12-24T16:01:00Z')), 1)
  })
  assert.equal(sms.length, 1)
})

test('switching off stops it, and switching on twice keeps the first time', async () => {
  const { mod, sms } = setup([invoice()])
  const first = await mod.switchCardTexts(true, Date.parse('2026-12-23T00:00:00Z'))
  assert.equal(await mod.switchCardTexts(true, NOON), first)
  assert.equal(await mod.switchCardTexts(false), null)
  await inProduction(async () => assert.equal(await mod.maybeSendCardUpdateTexts(NOON), 0))
  assert.equal(sms.length, 0)
})

test('a churned client and a STOP number are not texted', async () => {
  const { mod, sms, state, store } = setup([invoice()])
  await mod.switchCardTexts(true, Date.parse('2026-12-23T00:00:00Z'))
  state.client = { id: 'c1', contactPhone: null }
  state.lifecycle = 'churned'
  await inProduction(async () => {
    assert.equal(await mod.maybeSendCardUpdateTexts(NOON), 0)
    state.lifecycle = 'active'
    store.set('winback.optout:+15125550123', 'x')
    assert.equal(await mod.maybeSendCardUpdateTexts(NOON + 6 * MIN), 0)
  })
  assert.equal(sms.length, 0)
})

test('the subscription is set to keep the new card before the text goes, and no text goes if Stripe refuses', async () => {
  const { mod, sms, state, writes, store } = setup([invoice()])
  await mod.switchCardTexts(true, Date.parse('2026-12-23T00:00:00Z'))
  await inProduction(async () => {
    state.write = { ok: false, error: 'no permission' }
    assert.equal(await mod.maybeSendCardUpdateTexts(NOON), 0)
    assert.equal(sms.length, 0)
    assert.equal(store.has('stripe.cardText:in_1'), false, 'not claimed, so it is tried again')
    state.write = { ok: true }
    assert.equal(await mod.maybeSendCardUpdateTexts(NOON + 6 * MIN), 1)
  })
  assert.deepEqual(writes.at(-1), { path: '/subscriptions/sub_1', params: { 'payment_settings[save_default_payment_method]': 'on_subscription' }, smsBefore: 0 })
})

test('while the texts are off, no subscription is changed', async () => {
  const { mod, writes } = setup([invoice()])
  await inProduction(async () => assert.equal(await mod.maybeSendCardUpdateTexts(NOON), 0))
  await mod.cardTextsPreview()
  assert.equal(writes.length, 0)
})
