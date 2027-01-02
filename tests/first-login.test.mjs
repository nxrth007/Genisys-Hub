import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// A new client's first Genisys OS login, right after the onboarding form (src/lib/hl/first-login-plan.ts,
// first-login.ts): who gets one, what they're sent, and what the link opens.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shared = new Map()

/** A src module, with stand-ins for the imports named in `stubs`; the rest load for real (pure modules). */
function loadTs(absPath, stubs = {}, cache = shared) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (Object.hasOwn(stubs, id)) return stubs[id]
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path, stubs, cache) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/hl/first-login-plan.ts'))
process.env.NODE_ENV = 'production'
process.env.AUTH_SECRET = 'test-secret-that-is-long-enough'

const CLIENT = 'cmxz2hqse00du2kmpfjj2mbgg'
const FORM_AT = new Date('2027-01-02T18:00:00Z')
const at = (min) => FORM_AT.getTime() + min * 60_000

class HlInputError extends Error {}

/** The Hub with one client in memory. `o.account: false`: their sub-account isn't made yet. */
function hub(o = {}) {
  const settings = new Map(o.off ? [] : [['hl.firstLogin.on', 'true']])
  const client = { id: CLIENT, name: 'Acme Roofing LLC', archivedAt: null, lifecycle: 'onboarding', hlAccount: o.account === false ? null : { id: 'acc1', archivedAt: null }, ...o.client }
  /** email → has a password */
  const members = new Map(Object.entries(o.members ?? {}))
  const calls = { sms: [], emails: [], team: [], invites: [], made: 0, links: 0 }
  const stubs = {
    '@/lib/prisma': {
      prisma: {
        appSetting: {
          findUnique: async ({ where }) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
          findMany: async ({ where }) => [...settings].filter(([k, v]) => k.startsWith(where.key.startsWith) && (!where.value || v.includes(where.value.contains))).map(([key, value]) => ({ key, value })),
          upsert: async ({ where, create, update }) => {
            if (!settings.has(where.key)) settings.set(where.key, create.value)
            else if (update.value !== undefined) settings.set(where.key, update.value)
            return { key: where.key, value: settings.get(where.key) }
          },
          update: async ({ where, data }) => void settings.set(where.key, data.value),
          updateMany: async ({ where, data }) => {
            if (settings.get(where.key) !== where.value) return { count: 0 }
            settings.set(where.key, data.value)
            return { count: 1 }
          },
        },
        client: { findUnique: async ({ where }) => (where.id === CLIENT && !o.noClient ? client : null), findMany: async () => [client] },
      },
    },
    '@/lib/gmail': {
      sendEmail: async (p) => {
        calls.emails.push(p)
        if (o.emailFails) throw new Error(o.emailFails)
      },
    },
    '@/lib/hub-alerts': { hubLink: (p) => `https://hub.example${p}` },
    '@/lib/team-sms': { textTeam: async (m) => void calls.team.push(m) },
    './accounts': {
      createAccountForClient: async () => {
        calls.made++
        client.hlAccount = { id: 'acc1', archivedAt: null }
      },
    },
    './http': { HlInputError },
    './logins': {
      ownerStaffId: async () => 'staff1',
      inviteLogin: async (x) => {
        calls.invites.push(x)
        if (o.inviteFails) throw o.inviteFails
        if (!members.has(x.email)) members.set(x.email, false)
        return { link: 'x', sent: [] }
      },
      memberPasswordLink: async (_acc, email, x = {}) => {
        if (!members.has(email)) return null
        if (members.get(email)) return 'chosen'
        if (x.make === false) return null
        calls.links++
        return { u: 'u1', t: `t${calls.links}` }
      },
    },
    './open-account': { lockedOut: (c) => c?.lifecycle === 'churned' },
    './site-update': {
      textClient: async (to, text, x) => {
        calls.sms.push({ to, text, ...x })
        if (o.smsFails) throw new Error(o.smsFails)
      },
    },
    './staff': { ownerSuggestion: async () => (o.owner === undefined ? { name: 'Maria Lopez', email: 'maria@acme.example', phone: '+15125550123' } : o.owner) },
    './twilio': { publicBase: () => 'https://hub.example' },
  }
  const mod = loadTs(join(root, 'src/lib/hl/first-login.ts'), stubs, new Map())
  const rec = () => plan.readFirstLogin(settings.get(`hl.firstLogin:${CLIENT}`))
  const tokenOf = (url) => url.split('/login/start/')[1]
  return { mod, calls, client, members, settings, rec, tokenOf }
}

// ---- the words ----

test('the text: their name, the link, where to sign in after; plain SMS characters', () => {
  const t = plan.firstLoginText({ firstName: 'Maria', email: 'maria@acme.example', link: 'https://hub.example/login/start/x', signInUrl: 'https://hub.example/login' })
  assert.equal(
    t,
    "Hey Maria, it's Lead Genisys. We got your onboarding form, thanks! Your Genisys OS account is ready. It's where your leads, texts and calendar will show up once your website is live.\n\nChoose your password here:\nhttps://hub.example/login/start/x\n\nAfter that, sign in any time at https://hub.example/login with maria@acme.example",
  )
  assert.match(t, /^[\x20-\x7e\n]+$/)
  assert.match(plan.firstLoginText({ firstName: '', email: 'a@b.co', link: null, signInUrl: 'https://hub.example/login' }), /^Hey there, .*the password you already use:\nhttps:\/\/hub\.example\/login$/s)
})

// ---- who gets one ----

test('switched off: no link, no login, no messages', async () => {
  const h = hub({ off: true })
  assert.equal(await h.mod.startFirstLogin(CLIENT, FORM_AT), null)
  await h.mod.finishFirstLogin(CLIENT, at(1))
  assert.equal(h.calls.invites.length + h.calls.sms.length + h.calls.emails.length, 0)
})

test('only a client the form just created gets one: a form linked to a client on file must not open their account', () => {
  const src = readFileSync(join(root, 'src/lib/client-intake-ingest.ts'), 'utf8').replace(/\r\n/g, '\n')
  assert.equal(src.match(/startFirstLogin\(/g).length, 1)
  assert.equal(src.match(/finishFirstLogin\(/g).length, 1)
  const block = /\n {4}if \(created\) \{\n([\s\S]*?)\n {4}\}/.exec(src)?.[1] ?? ''
  assert.match(block, /firstLoginUrl = await startFirstLogin/)
  assert.match(block, /finishFirstLogin/)
})

// ---- the usual run ----

test('the link works before the account is ready; then the login is made and the same link goes by text and email, once', async () => {
  const h = hub({ account: false })
  const url = await h.mod.startFirstLogin(CLIENT, FORM_AT)
  assert.match(url, /^https:\/\/hub\.example\/login\/start\/[A-Za-z0-9_-]{8,64}\.[A-Za-z0-9_-]{32}$/, 'the shape the onboarding form accepts')
  assert.equal(await h.mod.startFirstLogin(CLIENT, FORM_AT), url, 'the same link every time')
  assert.ok(!h.settings.get(`hl.firstLogin:${CLIENT}`).includes(h.tokenOf(url).split('.')[1]), 'the link itself isn’t stored')
  assert.deepEqual(await h.mod.openFirstLogin(h.tokenOf(url), at(1)), { state: 'waiting' })
  await h.mod.finishFirstLogin(CLIENT, at(1))
  assert.equal(h.calls.invites.length, 0, 'nothing to log in to yet')

  h.client.hlAccount = { id: 'acc1', archivedAt: null }
  await Promise.all([h.mod.finishFirstLogin(CLIENT, at(2)), h.mod.finishFirstLogin(CLIENT, at(2))])
  await h.mod.finishFirstLogin(CLIENT, at(3))
  assert.equal(h.calls.sms.length, 1)
  assert.equal(h.calls.emails.length, 1)
  assert.equal(h.calls.sms[0].to, '5125550123')
  assert.ok(h.calls.sms[0].text.startsWith('Hey Maria,') && h.calls.sms[0].text.includes(url))
  assert.equal(h.calls.emails[0].to, 'maria@acme.example')
  assert.equal(h.calls.emails[0].accountEmail, 'alex@leadgenisys.com')
  assert.ok(h.calls.emails[0].body.includes(`[Choose your password](${url})`))
  assert.ok(h.calls.invites.every((i) => i.quiet && i.email === 'maria@acme.example'))
  assert.equal(h.rec().state, 'done')
  assert.equal(h.calls.team.length, 0)
  assert.deepEqual(await h.mod.openFirstLogin(h.tokenOf(url), at(4)), { state: 'choose', u: 'u1', t: 't1' })

  // Once they've chosen a password it only says where to sign in, for good.
  h.members.set('maria@acme.example', true)
  assert.deepEqual(await h.mod.openFirstLogin(h.tokenOf(url), at(5)), { state: 'signin', email: 'maria@acme.example' })
  assert.deepEqual(await h.mod.openFirstLogin(h.tokenOf(url), at(60 * 24 * 90)), { state: 'signin', email: 'maria@acme.example' })
})

// ---- what the link must never do ----

test('a made-up, altered or expired link opens nothing', async () => {
  const h = hub()
  const token = h.tokenOf(await h.mod.startFirstLogin(CLIENT, FORM_AT))
  await h.mod.finishFirstLogin(CLIENT, at(2))
  const last = token.at(-1) === 'A' ? 'B' : 'A'
  for (const bad of ['', 'x', CLIENT, `${CLIENT}.${'A'.repeat(32)}`, token.slice(0, -1) + last, token.slice(0, -1), `${token}A`, token.replace(CLIENT, 'cmxz2hqse00du2kmpfjj2mbgh'), '../../etc']) {
    assert.deepEqual(await h.mod.openFirstLogin(bad, at(3)), { state: 'gone' }, bad)
  }
  assert.equal((await h.mod.openFirstLogin(token, at(60 * 24 * 29))).state, 'choose')
  assert.deepEqual(await h.mod.openFirstLogin(token, at(60 * 24 * 31)), { state: 'gone' })
})

test('a login taken away, or a client who churned or was archived, stays out', async () => {
  const removed = hub()
  const t1 = removed.tokenOf(await removed.mod.startFirstLogin(CLIENT, FORM_AT))
  await removed.mod.finishFirstLogin(CLIENT, at(2))
  removed.members.clear()
  const before = removed.calls.invites.length
  assert.deepEqual(await removed.mod.openFirstLogin(t1, at(5)), { state: 'gone' })
  assert.equal(removed.calls.invites.length, before, 'never made again')
  for (const change of [{ lifecycle: 'churned' }, { archivedAt: new Date() }, { hlAccount: { id: 'acc1', archivedAt: new Date() } }]) {
    const h = hub()
    const t = h.tokenOf(await h.mod.startFirstLogin(CLIENT, FORM_AT))
    await h.mod.finishFirstLogin(CLIENT, at(2))
    Object.assign(h.client, change)
    assert.deepEqual(await h.mod.openFirstLogin(t, at(5)), { state: 'gone' }, JSON.stringify(change))
  }
})

// ---- when something goes wrong ----

test('cut off by a restart: the scheduler makes the account and finishes, and so does opening the link', async () => {
  const h = hub({ account: false })
  await h.mod.startFirstLogin(CLIENT, FORM_AT)
  assert.equal(await h.mod.maybeFinishFirstLogins(at(2)), 0, 'onboarding gets its few minutes first')
  assert.equal(h.calls.made, 0)
  assert.equal(await h.mod.maybeFinishFirstLogins(at(6)), 1)
  assert.equal(h.calls.made, 1)
  assert.equal(h.calls.sms.length, 1)
  assert.equal(await h.mod.maybeFinishFirstLogins(at(20)), 0, 'nothing left to do')

  const g = hub({ account: false })
  const t = g.tokenOf(await g.mod.startFirstLogin(CLIENT, FORM_AT))
  assert.equal((await g.mod.openFirstLogin(t, at(6))).state, 'choose')
  assert.equal(g.calls.sms.length, 1)
})

test('a database hiccup while making the login is tried again, not lost', async () => {
  const h = hub({ inviteFails: new Error('connection closed') })
  await h.mod.startFirstLogin(CLIENT, FORM_AT)
  await assert.rejects(h.mod.finishFirstLogin(CLIENT, at(2)), /connection closed/)
  assert.equal(h.rec().state, 'waiting')
})

test('a form the Hub hears about hours later gets a login but no late "thanks for the form"', async () => {
  const h = hub()
  const t = h.tokenOf(await h.mod.startFirstLogin(CLIENT, FORM_AT))
  await h.mod.finishFirstLogin(CLIENT, at(7 * 60))
  assert.equal(h.calls.sms.length + h.calls.emails.length, 0)
  assert.equal((await h.mod.openFirstLogin(t, at(7 * 60 + 1))).state, 'choose')
})

test('the team is told only when nothing reached the client', async () => {
  const one = hub({ smsFails: 'landline' })
  await one.mod.startFirstLogin(CLIENT, FORM_AT)
  await one.mod.finishFirstLogin(CLIENT, at(2))
  assert.equal(one.calls.team.length, 0, 'the email got there')
  assert.equal(one.rec().text.detail, 'landline')
  const both = hub({ smsFails: 'landline', emailFails: 'bounced' })
  await both.mod.startFirstLogin(CLIENT, FORM_AT)
  await both.mod.finishFirstLogin(CLIENT, at(2))
  assert.match(both.calls.team[0], /Acme Roofing LLC .*landline.*bounced.*\/sites\//)
  for (const o of [{ owner: null }, { inviteFails: new HlInputError('That email already has a Genisys team login.') }]) {
    const none = hub(o)
    const t = none.tokenOf(await none.mod.startFirstLogin(CLIENT, FORM_AT))
    await none.mod.finishFirstLogin(CLIENT, at(2))
    assert.equal(none.calls.sms.length + none.calls.emails.length, 0)
    assert.equal(none.calls.team.length, 1)
    assert.deepEqual(await none.mod.openFirstLogin(t, at(3)), { state: 'gone' })
  }
})

test('someone who already has a password (a second business) is told where to sign in, with no link', async () => {
  const h = hub({ members: { 'maria@acme.example': true } })
  await h.mod.startFirstLogin(CLIENT, FORM_AT)
  await h.mod.finishFirstLogin(CLIENT, at(2))
  assert.ok(!h.calls.sms[0].text.includes('/login/start/'))
  assert.match(h.calls.sms[0].text, /the password you already use/)
  assert.ok(h.calls.emails[0].body.includes('[Sign in to Genisys OS](https://hub.example/login)'))
})
