import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'

// The Office says when an owner's alert didn't get through, and when our Twilio account is running dry
// (Alex, 2026-12-21). The real modules, with stand-ins for the database, Twilio and Gmail.
const nodeRequire = createRequire(import.meta.url)
function loadSource(path, dependencies = {}) {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const compiledModule = { exports: {} }
  const load = (name) => {
    if (Object.hasOwn(dependencies, name)) return dependencies[name]
    if (name.startsWith('node:')) return nodeRequire(name)
    return new Proxy({}, { get(_t, prop) { throw new Error(`Unexpected dependency: ${name}.${String(prop)}`) } })
  }
  runInThisContext(`(function(require, module, exports) {${outputText}\n})`, { filename: path })(load, compiledModule, compiledModule.exports)
  return compiledModule.exports
}

const plan = loadSource('lib/hl/alert-failures-plan.ts')
const watch = loadSource('lib/hl/twilio-watch-plan.ts')
const { deriveOffice, emptyInput } = loadSource('lib/office/mapping.ts')

const NOW = new Date('2026-12-21T17:00:00Z')
const ago = (hours) => new Date(NOW.getTime() - hours * 3_600_000)
const failure = (o = {}) => ({ id: 'f1', accountId: 'a1', accountName: 'Junior Concrete', channel: 'sms', reason: 'their phone was off or out of reach', blocked: false, current: true, contactId: 'c1', at: ago(1), ...o })

test('a failed alert is one plain line per client, linked to the lead', () => {
  const [item, ...rest] = plan.alertItems([failure()], NOW)
  assert.equal(rest.length, 0)
  assert.equal(item.text, 'Junior Concrete didn’t get an alert text: their phone was off or out of reach. Check they know about the lead.')
  assert.equal(item.link, '/genisys-os/a1/conversations?contact=c1')
  const both = plan.alertItems([failure(), failure({ id: 'f2', channel: 'email', contactId: 'c2', at: ago(0.5) })], NOW)
  assert.equal(both.length, 1)
  assert.match(both[0].text, /^Junior Concrete didn’t get 2 alert texts and emails: .* Check they know about the leads\.$/)
  // The newest failure names the item, so hiding one never hides a later one.
  assert.equal(both[0].id, 'oa:f2')
})

test('a passing failure shows for 3 days; a phone that can’t get texts longer, until it’s changed', () => {
  assert.equal(plan.alertItems([failure({ at: ago(71) })], NOW).length, 1)
  assert.equal(plan.alertItems([failure({ at: ago(73) })], NOW).length, 0)
  const blocked = (o) => plan.alertItems([failure({ blocked: true, at: ago(200), ...o })], NOW)
  assert.equal(blocked({})[0].link, '/genisys-os/a1/settings?tab=business-profile')
  assert.equal(blocked({ current: false }).length, 0)
  assert.equal(blocked({ at: ago(15 * 24) }).length, 0)
})

test('the same trouble at 3 clients is one item, and doesn’t swallow another client’s', () => {
  const same = ['a1', 'a2', 'a3', 'a4'].map((id, i) => failure({ id: `f${i}`, accountId: id, accountName: `Client ${i}`, reason: 'Twilio has our account on hold' }))
  const items = plan.alertItems([...same, failure({ id: 'x', accountId: 'a9', accountName: 'Other' })], NOW)
  assert.deepEqual(items.map((i) => i.text).sort(), [
    '4 clients didn’t get 4 alert texts: Twilio has our account on hold. Client 0, Client 1, Client 2 and 1 more.',
    'Other didn’t get an alert text: their phone was off or out of reach. Check they know about the lead.',
  ])
  assert.equal(plan.alertItems(same.slice(0, 2), NOW).length, 2)
})

test('why, in plain words', () => {
  const why = (o) => plan.alertReason({ channel: 'sms', to: '+15125550123', ...o })
  assert.deepEqual([why({ code: 21610 }).blocked, why({ code: 30006 }).blocked, why({ code: 30003 }).blocked], [true, true, false])
  assert.match(why({ code: 21610 }).reason, /texted STOP/)
  assert.equal(why({ status: 401 }).reason, 'Twilio has our account on hold')
  assert.equal(why({ code: 12345, message: 'Something odd' }).reason, 'Twilio couldn’t deliver it (error 12345)')
  assert.equal(why({ message: 'connect ETIMEDOUT.' }).reason, 'connect ETIMEDOUT')
  assert.match(plan.alertReason({ channel: 'sms', to: '' }).reason, /no alert phone/)
  assert.equal(plan.alertReason({ channel: 'email', to: 'a@b.co', message: 'invalid_grant' }).reason, 'Gmail didn’t send it (invalid_grant)')
})

// --- Keeping a failure ---------------------------------------------------------------------------

/** An in-memory HlRecord table and the module that writes to it. */
function records() {
  const rows = []
  const matches = (r, w) => r.accountId === w.accountId && (typeof w.kind === 'string' ? r.kind === w.kind : w.kind.in.includes(r.kind)) && (!w.name || r.name === w.name) && (!w.createdAt || r.createdAt < w.createdAt.lt)
  const prisma = {
    hlRecord: {
      upsert: async ({ where: { accountId_kind_ghlId: k }, create, update }) => {
        const row = rows.find((r) => r.accountId === k.accountId && r.kind === k.kind && r.ghlId === k.ghlId)
        if (row) return Object.assign(row, update)
        rows.push({ id: `r${rows.length}`, createdAt: new Date(), ...create })
      },
      deleteMany: async ({ where }) => {
        for (let i = rows.length - 1; i >= 0; i--) if (matches(rows[i], where)) rows.splice(i, 1)
      },
      updateMany: async ({ where, data }) => rows.filter((r) => matches(r, where)).forEach((r) => Object.assign(r, data)),
      findMany: async () => rows.map((r) => ({ ...r, account: { name: 'Sub', profile: { businessName: 'Junior Concrete', notifyPhone: '+15125550123' }, client: r.accountId === 'gone' ? { lifecycle: 'churned' } : null, numbers: [] } })),
    },
  }
  const mod = loadSource('lib/hl/alert-failures.ts', {
    '@/lib/prisma': { prisma },
    './accounts': { readProfile: (p) => p },
    './alert-failures-plan': plan,
    './number-plan': { ownerPhones: (_n, p) => new Set([p.notifyPhone]) },
    './open-account': { lockedOut: (c) => c?.lifecycle === 'churned' },
  })
  return { rows, mod }
}
const quiet = async (fn) => {
  const warn = console.warn
  console.warn = () => {}
  try {
    return await fn()
  } finally {
    console.warn = warn
  }
}

/** Twilio's delivery receipt, through the real route. */
function receipts(mod) {
  const calls = []
  const route = loadSource('app/api/hl/twilio/status/route.ts', {
    '@/lib/prisma': { prisma: { hlMessage: { findFirst: async () => null } } },
    '@/lib/hl/alert-failures': mod,
    '@/lib/hl/alert-failures-plan': plan,
    '@/lib/hl/messages': { recordSmsStatus: async (...a) => calls.push(a) },
    '@/lib/hl/twilio': { isFromTwilio: async (req) => req.headers.get('x-ok') === '1', twilioParams: async (req) => Object.fromEntries(await req.formData()) },
  })
  const post = (query, fields, ok = '1') => route.POST(new Request(`https://hub.test/api/hl/twilio/status${query}`, { method: 'POST', headers: { 'x-ok': ok }, body: new URLSearchParams(fields) }))
  return { post, calls }
}

test('an alert Twilio took but never delivered is kept, once, from its receipt', () =>
  quiet(async () => {
    const { rows, mod } = records()
    const { post, calls } = receipts(mod)
    const query = plan.alertQuery({ accountId: 'a1', contactId: 'c1' })
    const failed = { MessageSid: 'SM1', MessageStatus: 'undelivered', ErrorCode: '30003', To: '+15125550123' }
    assert.equal((await post(query, failed, '0')).status, 403, 'only Twilio')
    assert.equal(rows.length, 0)
    await post(query, { MessageSid: 'SM1', MessageStatus: 'sent', To: '+15125550123' })
    assert.equal(rows.length, 0)
    await post(query, failed)
    await post(query, failed)
    assert.equal(rows.length, 1)
    const [f] = await mod.recentAlertFailures()
    assert.deepEqual([f.accountName, f.reason, f.contactId, f.blocked, f.current], ['Junior Concrete', 'their phone was off or out of reach', 'c1', false, true])
    // A text to a customer keeps its own bookkeeping.
    await post('', failed)
    assert.deepEqual(calls, [['SM1', 'undelivered', 'Phone unreachable (off or out of service) (Twilio 30003)']])
    assert.equal(rows.length, 1)
  }))

test('a phone that said STOP clears once a text arrives there again, and a churned client never shows', () =>
  quiet(async () => {
    const { rows, mod } = records()
    const { post } = receipts(mod)
    await mod.noteAlertFailed({ accountId: 'a1', contactId: 'c1', channel: 'sms', to: '+15125550123', error: Object.assign(new Error('Attempt to send to unsubscribed recipient'), { code: 21610, status: 400 }) })
    assert.equal((await mod.recentAlertFailures())[0].blocked, true)
    await post(plan.alertQuery({ accountId: 'a1' }), { MessageSid: 'SM2', MessageStatus: 'delivered', To: '+15125550123' })
    assert.equal((await mod.recentAlertFailures())[0].blocked, false)
    rows.length = 0
    await mod.noteAlertFailed({ accountId: 'gone', channel: 'sms', to: '+15125550123', code: 30003 })
    assert.equal(rows.length, 1)
    assert.equal((await mod.recentAlertFailures()).length, 0)
  }))

test('sending: only owner alerts are kept when they fail, and a failed one doesn’t stop the rest', async () => {
  const kept = []
  const sent = []
  const messages = loadSource('lib/hl/messages.ts', {
    '@/lib/prisma': { prisma: { hlPhoneNumber: { findFirst: async () => ({ number: '+18885550100', kind: 'toll_free', verificationStatus: 'approved' }) }, hlAccount: { findUnique: async () => ({ name: 'Sub', profile: {} }) } } },
    '@/lib/gmail': { sendEmail: async () => { throw new Error('invalid_grant') } },
    '@/lib/drive': { getWriterAccountEmail: async () => 'hub@example.com' },
    './accounts': { readProfile: () => ({}) },
    './twilio': { sendTwilioSms: async (o) => { if (o.to.endsWith('1')) throw Object.assign(new Error('refused'), { code: 21610 }); sent.push(o); return { sid: 'SM1', status: 'queued' } } },
    './owner-alerts': { noteOwnerAlert: async () => {} },
    './alert-failures': { noteAlertFailed: async (o) => kept.push([o.channel, o.to, o.contactId]) },
  })
  const r = await messages.sendInternalSms('a1', ['+15125550121', '+15125550122'], 'Missed call', { contactId: 'c1' })
  assert.equal(r.ok, true)
  assert.deepEqual(kept, [['sms', '+15125550121', 'c1']])
  assert.deepEqual(sent.map((s) => s.alert), [{ accountId: 'a1', contactId: 'c1' }])
  await messages.sendInternalEmail('a1', ['owner@example.com'], 'Missed call', 'Hi', { contactId: 'c1' })
  await messages.sendInternalSms('a1', [], 'Missed call', { contactId: 'c1' })
  assert.deepEqual(kept.slice(1), [['email', 'owner@example.com', 'c1'], ['sms', '', 'c1']])
  // A login invite or a reply to the owner isn't an alert.
  await messages.sendInternalSms('a1', ['+15125550121', '+15125550122'], 'Your login')
  assert.equal(kept.length, 3)
  assert.equal('alert' in sent[1], false)
})

// --- Twilio's balance ----------------------------------------------------------------------------

const later = (min) => new Date(NOW.getTime() + min * 60_000)
const read = (balance, status = 'active') => ({ ok: true, status, balance, perDay: 7.2 })

test('a low balance warns once auto-recharge has had its chance, and at once when it’s nearly gone', () => {
  let w = watch.nextWatch(watch.emptyWatch(), read(43.1), NOW)
  assert.equal(watch.twilioWarning(w, NOW), null)
  assert.equal(watch.balanceLine(w), '$43.10 left, about $7.20 a day')
  w = watch.nextWatch(w, read(8), later(15))
  assert.equal(watch.twilioWarning(w, later(15)), null, 'auto-recharge may be on its way')
  assert.equal(watch.twilioWarning(watch.nextWatch(w, read(28), later(30)), later(60)), null, 'topped up')
  w = watch.nextWatch(w, read(7.5), later(45))
  const low = watch.twilioWarning(w, later(45))
  assert.equal(low.kind, 'stuck')
  assert.match(low.text, /down to \$7\.50 and auto-recharge hasn’t topped it up/)
  const urgent = watch.twilioWarning(watch.nextWatch(w, read(1.2), later(60)), later(60))
  assert.equal(urgent.kind, 'error')
  assert.notEqual(urgent.id, low.id, 'hiding the first warning doesn’t hide the urgent one')
  assert.equal(watch.twilioWarning(watch.nextWatch(watch.emptyWatch(), read(-0.4), NOW), NOW).kind, 'error')
})

test('an account on hold shows until Twilio says it’s active; one refused check doesn’t', () => {
  const refused = { ok: false, hold: true, error: 'Authenticate' }
  let w = watch.nextWatch(watch.nextWatch(watch.emptyWatch(), read(20), NOW), refused, later(15))
  assert.equal(watch.twilioWarning(w, later(15)), null)
  w = watch.nextWatch(w, refused, later(30))
  assert.match(watch.twilioWarning(w, later(30)).text, /on hold/)
  assert.match(watch.twilioWarning(watch.nextWatch(w, { ok: false, hold: false, error: 'timeout' }, later(45)), later(45)).text, /on hold/)
  assert.equal(watch.twilioWarning(watch.nextWatch(w, read(20), later(45)), later(45)), null)
  assert.match(watch.twilioWarning(watch.nextWatch(watch.emptyWatch(), read(null, 'suspended'), NOW), NOW).text, /on hold/)
})

test('an hour of failed checks says so', () => {
  let w = watch.nextWatch(watch.emptyWatch(), read(20), NOW)
  for (let i = 1; i <= 3; i++) w = watch.nextWatch(w, { ok: false, hold: false, error: 'timeout' }, later(i * 15))
  assert.equal(watch.twilioWarning(w, later(45)), null)
  w = watch.nextWatch(w, { ok: false, hold: false, error: 'timeout' }, later(60))
  assert.equal(watch.twilioWarning(w, later(60)).text, 'The Hub can’t check our Twilio account: timeout')
})

test('the Office lists them under Sentinel', () => {
  const input = emptyInput()
  input.twilioBalance = '$43.10 left'
  const sentinel = (s) => s.bots.find((b) => b.id === 'sentinel')
  assert.deepEqual([sentinel(deriveOffice(input, NOW)).status, sentinel(deriveOffice(input, NOW)).task], ['idle', 'No failed owner alerts. Twilio: $43.10 left'])
  input.alarms = [
    { id: 'tw:low:x', kind: 'stuck', text: 'Twilio’s balance is down to $7.50', at: ago(1), link: '/genisys-os/agency/settings' },
    ...plan.alertItems([failure()], NOW).map((i) => ({ ...i, kind: 'error' })),
  ]
  const s = deriveOffice(input, NOW)
  assert.equal(sentinel(s).status, 'error')
  assert.deepEqual(s.requests.map((r) => [r.id, r.kind, r.botId]), [['oa:f1', 'error', 'sentinel'], ['tw:low:x', 'stuck', 'sentinel']])
  assert.equal(s.requests[0].link, '/genisys-os/a1/conversations?contact=c1')
})
