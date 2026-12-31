import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// No free trials on prepaid cards (src/lib/whop-prepaid.ts).

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
function load(relPath, stubs = {}) {
  const absPath = join(root, relPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (stubs[id]) return stubs[id]
    if (id.startsWith('@/')) return load(`src/${id.slice(2)}.ts`, stubs)
    if (id.startsWith('.')) return load(join(dirname(relPath), `${id}.ts`), stubs)
    return localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const { WHOP_TRIAL_PLAN } = load('src/lib/signup-offer.ts')
class WhopError extends Error {
  constructor(message, status) { super(message); this.status = status }
  get isPermission() { return this.status === 401 || this.status === 403 }
}
const NOW = Date.now()
const ago = (ms) => new Date(NOW - ms).toISOString()
const DAY = 86_400_000
const trial = (over = {}) => ({ id: 'mem_1', status: 'trialing', plan: { id: WHOP_TRIAL_PLAN }, member: { id: 'mber_1' }, joined_at: ago(5000), manage_url: 'https://whop.com/billing/manage/mber_1/', ...over })
const card = (funding, savedAt = ago(1000), type = 'card') => ({ payment_method_type: type, created_at: savedAt, card: funding === undefined ? undefined : { funding_type: funding, last4: '4242' } })

function setup({ membership = trial(), answers = [[card('prepaid')]] } = {}) {
  const out = { asked: 0, alerts: [], team: [] }
  const keys = new Set()
  const lib = load('src/lib/whop-prepaid.ts', {
    '@/lib/prisma': { prisma: { appSetting: { create: async ({ data }) => { if (keys.has(data.key)) throw Object.assign(new Error('unique'), { code: 'P2002' }); keys.add(data.key) } } } },
    '@/lib/hub-alerts': { hubAlertThrottled: async (key) => void out.alerts.push(key), hubLink: (p) => `https://hub.example${p}` },
    '@/lib/team-sms': { textTeam: async (message) => (out.team.push(message), [{ name: 'Alex', ok: true }]) },
    '@/lib/whop': {
      WhopError,
      getWhopMembershipRaw: async () => membership,
      listWhopPaymentMethodsRaw: async () => {
        const a = answers[Math.min(out.asked++, answers.length - 1)]
        if (a instanceof Error) throw a
        return a === 'never' ? new Promise(() => {}) : a
      },
    },
  })
  const check = (o = {}) => lib.trialCardCheck('mem_1', { budgetMs: 60, everyMs: 10, ...o })
  return { lib, out, check }
}

test('a prepaid card is stopped, and they are sent to their own page on Whop to change it', async () => {
  assert.deepEqual(await setup().check(), { card: 'prepaid', manageUrl: 'https://whop.com/billing/manage/mber_1/' })
  for (const manage_url of [null, 'https://evil.example/whop.com/', 'https://whop.com.evil.example/', 'javascript:alert(1)']) {
    assert.deepEqual(await setup({ membership: trial({ manage_url }) }).check(), { card: 'prepaid', manageUrl: 'https://whop.com/@me/settings/orders/' })
  }
})

test('credit, debit and bank accounts get in; a card Whop cannot name is unknown, never stopped', async () => {
  for (const c of [card('credit'), card('debit'), card(undefined, ago(1000), 'us_bank_account')]) assert.deepEqual(await setup({ answers: [[c]] }).check(), { card: 'ok' })
  for (const c of [card(null), card(undefined, ago(1000), 'apple_pay')]) assert.equal((await setup({ answers: [[c]] }).check()).card, 'unknown')
})

test('the card saved last is the one that counts, in either direction', async () => {
  assert.equal((await setup({ answers: [[card('prepaid', ago(4000)), card('credit', ago(1000))]] }).check()).card, 'ok', 'they changed to a regular card')
  assert.equal((await setup({ answers: [[card('credit', ago(90 * DAY)), card('prepaid', ago(1000))]] }).check()).card, 'prepaid')
})

test('Whop saves the card a few seconds late: it is asked again, and an old card is not mistaken for this one', async () => {
  const late = setup({ answers: [[], [card('credit', ago(90 * DAY))], [card('credit', ago(90 * DAY)), card('prepaid')]] })
  assert.equal((await late.check()).card, 'prepaid')
  assert.equal(late.out.asked, 3)
  assert.deepEqual(await setup({ answers: [[]] }).check(), { card: 'unknown', why: 'Whop shows no saved card yet' })
  assert.equal((await setup({ answers: [[card('credit', ago(90 * DAY))]] }).check()).card, 'ok', 'someone who paid with a card already saved on Whop')
})

test('only the free 30 days are checked: a client who has paid, or came another way, is left alone', async () => {
  for (const m of [trial({ status: 'active', joined_at: ago(40 * DAY) }), trial({ plan: { id: 'plan_other' } })]) {
    const s = setup({ membership: m })
    assert.deepEqual([await s.check(), s.out.asked], [{ card: 'ok' }, 0])
  }
  assert.equal((await setup({ membership: trial({ status: 'active' }) }).check()).card, 'prepaid', 'Whop may call a running trial active')
  assert.equal((await setup({ membership: trial({ status: 'past_due', joined_at: ago(60 * DAY) }) }).check({ anyAge: true })).card, 'prepaid', 'the admin check looks at any age')
})

test('Whop failing or hanging lets them in, and a key that lost its permission is reported', async () => {
  assert.equal((await setup({ answers: [new WhopError('try later', 500)] }).check()).card, 'unknown')
  assert.equal((await setup({ membership: null }).check()).card, 'unknown')
  const denied = setup({ answers: [new WhopError('missing member:payment_methods:read', 403)] })
  assert.equal((await denied.check()).card, 'unknown')
  assert.deepEqual(denied.out.alerts, ['whop-prepaid:permission'])
  const slow = await setup({ answers: ['never'] }).check({ budgetMs: 0 })
  assert.deepEqual(slow, { card: 'unknown', why: 'Whop took too long to say' })
})

test('the team is texted once per sign-up', async () => {
  const { lib, out } = setup()
  const who = { membershipId: 'mem_1', name: null, email: 'maria@example.com' }
  assert.deepEqual([await lib.tellPrepaidStop(who), await lib.tellPrepaidStop(who)], [true, false])
  assert.equal(out.team.length, 1)
  assert.match(out.team[0], /^Genisys: Prepaid card stopped\. maria@example\.com started the free trial/)
  assert.match(out.team[0], /^[\x20-\x7e]+$/, 'plain characters keep it a cheap text')
})
