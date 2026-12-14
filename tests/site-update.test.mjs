import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// "Send Site Update" in a client's Sites folder (src/lib/hl/site-update-plan.ts, site-update.ts):
// when the button shows, who the text goes to, what it says, and what the press does.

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

const plan = loadTs(join(root, 'src/lib/hl/site-update-plan.ts'))

// ---- when the button shows ----

test('the button shows once the site is live on their own domain', () => {
  assert.equal(plan.siteUpdateReady({ siteUrl: 'https://a1mconstruction.org/' }).ready, true)
  assert.equal(plan.siteUpdateReady({ siteUrl: 'acmeroofing.com' }).ready, true)
  assert.equal(plan.siteUpdateReady({ siteUrl: 'https://www.acmeroofing.com' }).ready, true)
  for (const [url, why] of [
    [null, /isn’t live yet/],
    ['  ', /isn’t live yet/],
    ['https://acme-roofing.lovable.app', /Lovable address/],
    ['https://id-preview--abc.lovableproject.com/', /Lovable address/],
    ['https://genisys-hub.onrender.com/hl/w/x', /Lovable address/],
    ['not a url at all /', /Lovable address/],
  ]) {
    const r = plan.siteUpdateReady({ siteUrl: url })
    assert.equal(r.ready, false, String(url))
    assert.match(r.why, why, String(url))
  }
  assert.match(plan.siteUpdateReady({ siteUrl: 'acme.com', archivedAt: new Date() }).why, /archived/)
  assert.equal(plan.ownDomain('https://www.acmeroofing.com/about'), 'acmeroofing.com')
  assert.equal(plan.ownDomain('acme.lovable.app'), null)
})

// ---- who it goes to ----

const PROFILE = { ownerFirstName: 'Chris', notifyPhone: '(719) 974-4712, +18665550100', notifyEmail: 'alerts@leadgenisys.com, chris@example.com' }

test('the owner is where their alerts go, then Clients, then the onboarding form; never us, their toll-free line, or a company name', () => {
  const r = plan.ownerContact({ profile: PROFILE, contactName: 'Christopher A Wood', contactPhone: '(555) 200-3000', contactEmail: 'office@example.com', intake: null, notOwner: ['+16035550199', '+18665550100'] })
  assert.deepEqual(r, { phone: '7199744712', email: 'chris@example.com', firstName: 'Chris', name: 'Christopher A Wood' })
  // Their alert phone is Alex's (the team gets the alerts for them): the contact on Clients is next.
  const ours = plan.ownerContact({ profile: { notifyPhone: '+16035550199' }, contactName: 'CHRISTOPHER WOOD', contactPhone: '(555) 200-3000', contactEmail: null, intake: { fullName: null, customerPhone: '5551112222', leadEmail: 'Lead@Example.com' }, notOwner: ['+16035550199'] })
  assert.deepEqual(ours, { phone: '5552003000', email: 'lead@example.com', firstName: 'Christopher', name: 'Christopher Wood' })
  const form = plan.ownerContact({ profile: {}, contactName: 'A1M Construction LLC', contactPhone: null, contactEmail: null, intake: { fullName: 'maria  lopez', customerPhone: '(555) 111-2222', leadEmail: null }, notOwner: [] })
  assert.deepEqual(form, { phone: '5551112222', email: null, firstName: 'Maria', name: 'Maria Lopez' })
  const nobody = plan.ownerContact({ profile: {}, contactName: null, contactPhone: '800-555-0199', contactEmail: 'x@peakfinitylabs.com', intake: null, notOwner: [] })
  assert.deepEqual(nobody, { phone: null, email: null, firstName: '', name: '' })
  // The full name: the Business Profile's owner first, as typed; a company name is never one.
  assert.equal(plan.ownerContact({ profile: { ownerName: "Sean O'Brien-Lee" }, contactName: 'Somebody Else', contactPhone: null, contactEmail: null, intake: null, notOwner: [] }).name, "Sean O'Brien-Lee")
  assert.equal(plan.ownerContact({ profile: {}, contactName: "sean o'brien", contactPhone: null, contactEmail: null, intake: null, notOwner: [] }).name, "Sean O'Brien")
  assert.equal(plan.ownerContact({ profile: {}, contactName: 'Ortiz Homes LLC', contactPhone: null, contactEmail: null, intake: { fullName: 'Tabor Roofing', customerPhone: null, leadEmail: null }, notOwner: [] }).name, '')
  assert.equal(plan.ownerContact({ profile: { ownerFirstName: 'Dana' }, contactName: null, contactPhone: null, contactEmail: null, intake: null, notOwner: [] }).name, 'Dana', 'only a first name known: that')
})

test('My Staff’s first person: the owner as the Hub knows them, phone in E.164, never a team phone or the business line', async () => {
  const account = {
    profile: { notifyPhone: '+16034185315, (843) 555-0142', notifyEmail: 'alerts@leadgenisys.com' },
    numbers: [{ number: '+18435550100' }],
    client: { contactName: 'Dana Lee', contactPhone: '+18435550100', contactEmail: 'Dana@LeePaving.example', intakes: [{ fullName: 'Dana Lee', customerPhone: null, leadEmail: null }] },
  }
  const prisma = { hlAccount: { findUnique: async ({ where }) => (where.id === 'acc1' ? account : where.id === 'bare' ? { profile: {}, numbers: [], client: null } : null) } }
  const staff = loadTs(join(root, 'src/lib/hl/staff.ts'), { '@/lib/prisma': { prisma }, '@/lib/team-sms': { TEAM_ALERT_PHONES: [{ name: 'Alex', phone: '+16034185315' }] } }, new Map())
  assert.deepEqual(await staff.ownerSuggestion('acc1'), { name: 'Dana Lee', email: 'dana@leepaving.example', phone: '+18435550142' }, 'Alex’s phone and the business line are skipped')
  assert.equal(await staff.ownerSuggestion('bare'), null, 'nothing known: no suggestion')
  assert.equal(await staff.ownerSuggestion('gone'), null)
})

// ---- what it says ----

test('the text is Alex’s words, the site link on its own line, and the login when one goes with it', () => {
  const login = { link: 'https://hub.example/login/password?u=1&t=abc', email: 'chris@example.com', signInUrl: 'https://hub.example/login' }
  const t = plan.siteUpdateText({ firstName: 'Chris', siteUrl: 'https://a1mconstruction.org', login })
  const lines = t.split('\n')
  assert.equal(lines[0], "Hey Chris. We've got the first draft of your website ready for you to preview here:")
  assert.equal(lines[1], 'https://a1mconstruction.org')
  assert.ok(t.includes("The forms on the website won't work for a few days. It's still a work in progress, so let us know what changes you'd like to make!"))
  assert.ok(t.includes('We are working on your SEO (which will drive leads to your site) and will keep you updated.'))
  assert.ok(t.includes('Please text us all changes, questions, and concerns. Thanks!'))
  assert.ok(t.includes('Your Genisys OS login'))
  assert.ok(lines.includes(login.link))
  assert.ok(t.endsWith('Then sign in any time at https://hub.example/login with chris@example.com'))
  const plain = plan.siteUpdateText({ firstName: '', siteUrl: 'https://acme.com', login: null })
  assert.ok(plain.startsWith('Hey there. '))
  assert.ok(!plain.includes('login'))
  assert.ok(plain.endsWith('Thanks!'))
})

test('the send log reads back what it can, and nothing from a bad row', () => {
  const rows = [{ at: '2026-11-25T15:00:00Z', to: '+17199744712', by: 'Alex', login: null, ok: true, detail: null }]
  assert.deepEqual(plan.readSentLog(JSON.stringify(rows)), rows)
  assert.deepEqual(plan.readSentLog('nope'), [])
  assert.deepEqual(plan.readSentLog(JSON.stringify([{ at: 1 }, null, rows[0]])), rows)
  assert.equal(plan.prettyPhone('+17199744712'), '(719) 974-4712')
})

// ---- the press, against stand-ins ----

function handler(o = {}) {
  const calls = { sms: [], invites: [], staff: [], packets: [], emails: [] }
  const settings = new Map(o.settings ?? [])
  const client = {
    id: 'cli1',
    name: 'A1M Construction',
    contactName: 'Christopher A Wood',
    contactPhone: '(719) 974-4712',
    contactEmail: 'chris@example.com',
    address: '12 Main St, Colorado Springs, CO 80903',
    siteUrl: 'https://a1mconstruction.org',
    archivedAt: null,
    intakes: [],
    hlAccount: { id: 'acc1', name: 'A1M Construction', profile: { businessName: 'A1M Construction', ownerFirstName: 'Chris' }, archivedAt: null, timezone: 'America/Denver', numbers: [{ number: '+18665550100' }], members: [] },
    ...o.client,
  }
  const prisma = {
    client: { findUnique: async () => client },
    appSetting: {
      findUnique: async ({ where }) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
      upsert: async ({ where, create }) => settings.set(where.key, create.value),
    },
    remindersConfig: { findUnique: async () => ({ senderPhone: '+16035550100' }) },
  }
  class HlInputError extends Error {}
  const stubs = {
    '@/lib/prisma': { prisma },
    '@/lib/ghl': {
      sendSmsToPhone: async (vault, params) => {
        calls.sms.push({ vault, ...params })
        if (o.smsFails) throw new Error(o.smsFails)
        return { contactId: 'c', messageId: 'm' }
      },
    },
    '@/lib/gmail': {
      sendEmail: async (params) => {
        calls.emails.push(params)
        if (o.emailFails) throw new Error(o.emailFails)
        return { id: 'e1' }
      },
    },
    '@/lib/team-sms': { TEAM_ALERT_PHONES: [{ name: 'Alex', phone: '+16035550199' }] },
    './accounts': { readProfile: (v) => v ?? {} },
    './http': { HlInputError },
    './logins': {
      ownerStaffId: async (accountId, email, name, addedBy) => (calls.staff.push({ accountId, email, name, addedBy }), 'staff1'),
      inviteLogin: async (x) => {
        calls.invites.push(x)
        if (o.inviteFails) throw new HlInputError(o.inviteFails)
        return { link: 'https://hub.example/login/password?u=u1&t=tok', sent: [] }
      },
    },
    './twilio': { publicBase: () => 'https://hub.example' },
    '@/lib/delivery-packet/packet': {
      makePacket: async (clientId, x) => {
        // Made before any login: the invites so far say which came first.
        calls.packets.push({ clientId, ...x, invitesBefore: calls.invites.length })
        if (o.packetFails) throw new Error(o.packetFails)
        return { token: 'abcdefghijklmnopqrstuv', url: 'https://hub.example/packet/abcdefghijklmnopqrstuv', bytes: 30000 }
      },
    },
  }
  const mod = loadTs(join(root, 'src/lib/hl/site-update.ts'), stubs, new Map())
  return { mod, calls, settings, client }
}
const DAY = new Date('2026-11-25T18:00:00Z') // 11 AM in Denver
const NIGHT = new Date('2026-11-25T05:00:00Z') // 10 PM in Denver the evening before
process.env.NODE_ENV = 'production'

test('the view: ready and who it goes to (no waiting for daytime: Alex, 2026-11-27)', async () => {
  const h = handler()
  const v = await h.mod.siteUpdateView('cli1')
  assert.equal(v.ready, true)
  assert.equal(v.to, '7199744712')
  assert.equal(v.email, 'chris@example.com')
  assert.equal(v.firstName, 'Chris')
  assert.equal(v.siteUrl, 'https://a1mconstruction.org')
  assert.equal(v.canLogin, true)
  assert.equal(v.signInUrl, 'https://hub.example/login')
  assert.equal(v.last, null)
  assert.equal('goesOutAt' in v, false, 'the 9 AM to 7 PM wait is gone')
  const notYet = handler({ client: { siteUrl: 'https://a1m.lovable.app' } })
  assert.equal((await notYet.mod.siteUpdateView('cli1', DAY)).ready, false)
})

test('the press texts the owner from Lead Genisys’s line, with a fresh login link, and keeps the send', async () => {
  const h = handler()
  const r = await h.mod.sendSiteUpdate('cli1', { to: '(719) 974-4712', email: 'Chris@Example.com', includeLogin: true, by: 'Alex' }, DAY)
  assert.deepEqual(r, { ok: true, to: '(719) 974-4712', login: 'chris@example.com', packet: false, emailed: null, emailError: null })
  assert.equal(h.calls.sms.length, 1)
  assert.equal(h.calls.sms[0].vault, 'GHL Genisys Token')
  assert.equal(h.calls.sms[0].phone, '+17199744712')
  assert.equal(h.calls.sms[0].fromNumber, '+16035550100')
  assert.equal(h.calls.sms[0].companyName, 'A1M Construction')
  assert.ok(h.calls.sms[0].message.startsWith("Hey Chris. We've got the first draft"))
  assert.ok(h.calls.sms[0].message.includes('\nhttps://a1mconstruction.org\n'))
  assert.ok(h.calls.sms[0].message.includes('https://hub.example/login/password?u=u1&t=tok'))
  assert.ok(h.calls.sms[0].message.endsWith('with chris@example.com'))
  assert.deepEqual(h.calls.staff[0], { accountId: 'acc1', email: 'chris@example.com', name: 'Christopher A Wood', addedBy: 'site update' })
  assert.equal(h.calls.invites[0].quiet, true)
  assert.equal(h.calls.invites[0].by, 'Alex')
  const log = JSON.parse(h.settings.get('hl.siteUpdate:cli1'))
  assert.equal(log.length, 1)
  assert.equal(log[0].to, '+17199744712')
  assert.equal(log[0].login, 'chris@example.com')
  assert.equal(log[0].ok, true)
  assert.equal((await h.mod.siteUpdateView('cli1', DAY)).last.by, 'Alex')
  // Without the login: no invite, no login lines.
  const plain = handler()
  await plain.mod.sendSiteUpdate('cli1', { to: '7199744712', email: null, includeLogin: false, by: 'Ethan' }, DAY)
  assert.equal(plain.calls.invites.length, 0)
  assert.ok(!plain.calls.sms[0].message.includes('login'))
})

test('the message can be rewritten in the dialog; the login lines still go after it, with a fresh link', async () => {
  // As written: line breaks tidied, never blank, never too long for one text with the login after it.
  assert.deepEqual(plan.checkBody('  Hey David.  \r\n\r\n\r\n\r\nSend photos!\r\n'), { body: 'Hey David.\n\nSend photos!' })
  assert.match(plan.checkBody('  \n ').error, /empty/)
  assert.match(plan.checkBody('x'.repeat(plan.SITE_UPDATE_BODY_MAX + 1)).error, /under 1,000/)
  assert.ok('body' in plan.checkBody('x'.repeat(plan.SITE_UPDATE_BODY_MAX)))
  const login = { link: 'https://hub.example/login/password?u=1&t=abc', email: 'david@example.com', signInUrl: 'https://hub.example/login' }
  assert.equal(plan.siteUpdateText({ firstName: 'David', siteUrl: 'https://x.example', login, body: 'Hey David. Send photos!' }), `Hey David. Send photos!\n\n${plan.siteUpdateLoginLines(login)}`)
  assert.equal(plan.siteUpdateText({ firstName: 'David', siteUrl: 'https://x.example', login: null, body: 'Just this.' }), 'Just this.')
  assert.equal(plan.siteUpdateText({ firstName: 'Chris', siteUrl: 'https://a.example', login: null }), plan.siteUpdateBody({ firstName: 'Chris', siteUrl: 'https://a.example' }), 'no body: the usual message')

  const h = handler()
  const mine = "Hey Chris. Here's your Genisys OS login below.\n\nAlso, feel free to send over some photos of your work so we can showcase it on your website. Thanks!"
  const r = await h.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'chris@example.com', includeLogin: true, by: 'Alex', message: `${mine}\r\n` }, DAY)
  assert.equal(r.ok, true)
  const sent = h.calls.sms[0].message
  assert.ok(sent.startsWith(mine), 'the message as written')
  assert.ok(!sent.includes('first draft'), 'none of the usual words')
  assert.ok(sent.includes('\n\nYour Genisys OS login (your leads, texts and calendar in one place): set your password here, the link works for 7 days:\nhttps://hub.example/login/password?u=u1&t=tok\n'))
  assert.ok(sent.endsWith('Then sign in any time at https://hub.example/login with chris@example.com'))
  const log = JSON.parse(h.settings.get('hl.siteUpdate:cli1'))
  assert.equal(log[0].message, mine, 'what was said is kept')
  assert.ok(!JSON.stringify(log).includes('t=tok'), 'the login link is never kept')

  // The usual message sent as it was: nothing extra in the log.
  const usual = handler()
  await usual.mod.sendSiteUpdate('cli1', { to: '7199744712', email: null, includeLogin: false, by: 'Alex', message: plan.siteUpdateBody({ firstName: 'Chris', siteUrl: 'https://a1mconstruction.org' }) }, DAY)
  assert.equal(JSON.parse(usual.settings.get('hl.siteUpdate:cli1'))[0].message, undefined)

  // A blank or too-long message is refused before any login is made, and nothing is texted.
  const blank = handler()
  assert.match((await blank.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'chris@example.com', includeLogin: true, by: 'Alex', message: '   ' }, DAY)).reason, /empty/)
  assert.match((await blank.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'chris@example.com', includeLogin: true, by: 'Alex', message: 'y'.repeat(1300) }, DAY)).reason, /under 1,000/)
  assert.equal(blank.calls.invites.length, 0)
  assert.equal(blank.calls.sms.length, 0)
})

test('the press goes out at night too (Alex, 2026-11-27: whoever presses decides)', async () => {
  const h = handler()
  const night = await h.mod.sendSiteUpdate('cli1', { to: '7199744712', email: null, includeLogin: false, by: 'Alex' }, NIGHT)
  assert.equal(night.ok, true)
  assert.equal(h.calls.sms.length, 1)
})

test('the press refuses a bad or our own number, a login with no email or no sub-account, and says when a text failed', async () => {
  const h = handler()
  assert.match((await h.mod.sendSiteUpdate('cli1', { to: '555-1234', email: null, includeLogin: false, by: 'Alex' }, DAY)).reason, /10-digit/)
  assert.match((await h.mod.sendSiteUpdate('cli1', { to: '603-555-0199', email: null, includeLogin: false, by: 'Alex' }, DAY)).reason, /Genisys’s own/)
  assert.match((await h.mod.sendSiteUpdate('cli1', { to: '866-555-0100', email: null, includeLogin: false, by: 'Alex' }, DAY)).reason, /Genisys’s own/)
  assert.match((await h.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'not-an-email', includeLogin: true, by: 'Alex' }, DAY)).reason, /owner’s email/)
  assert.equal(h.calls.sms.length, 0)
  const noAccount = handler({ client: { hlAccount: null } })
  assert.match((await noAccount.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'c@example.com', includeLogin: true, by: 'Alex' }, DAY)).reason, /no Genisys OS sub-account/)
  const genisysEmail = handler({ inviteFails: 'alex@leadgenisys.com is a Genisys address.' })
  assert.match((await genisysEmail.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'alex@leadgenisys.com', includeLogin: true, by: 'Alex' }, DAY)).reason, /Genisys address/)
  assert.equal(genisysEmail.calls.sms.length, 0)
  const lovable = handler({ client: { siteUrl: 'https://a1m.lovable.app' } })
  assert.match((await lovable.mod.sendSiteUpdate('cli1', { to: '7199744712', email: null, includeLogin: false, by: 'Alex' }, DAY)).reason, /Lovable address/)
  // GHL said no: the failure is kept and shown, nothing is retried.
  const failed = handler({ smsFails: 'GHL API error 400: bad request' })
  const f = await failed.mod.sendSiteUpdate('cli1', { to: '7199744712', email: null, includeLogin: false, by: 'Alex' }, DAY)
  assert.equal(f.ok, false)
  assert.match(f.reason, /didn’t go out: GHL API error 400/)
  // Refused on the team's line, so once more from the sub-account's default number.
  assert.equal(failed.calls.sms.length, 2)
  assert.equal(failed.calls.sms[1].fromNumber, undefined)
  const log = JSON.parse(failed.settings.get('hl.siteUpdate:cli1'))
  assert.equal(log[0].ok, false)
  assert.match(log[0].detail, /400/)
})

// ---- the Delivery Packet (2026-12-10) ----

test('the packet’s link goes after the message and before the login, and the longest text still fits in one', () => {
  const login = { link: 'https://genisys-hub.onrender.com/login/password?u=cmj0a1b2c3d4e5f6g7h8i9j0k&t=' + 'T'.repeat(43), email: 'christopher.woodworth.longname@a1mconstruction-and-roofing.example', signInUrl: 'https://genisys-hub.onrender.com/login' }
  const packet = 'https://genisys-hub.onrender.com/packet/abcdefghijklmnopqrstuv'
  const t = plan.siteUpdateText({ firstName: 'Chris', siteUrl: 'https://a.example', login, body: 'Hey Chris.', packet })
  assert.equal(t, `Hey Chris.\n\nYour Delivery Packet, a plain-English PDF of everything we've built for you:\n${packet}\n\n${plan.siteUpdateLoginLines(login)}`)
  assert.equal(plan.siteUpdateText({ firstName: 'Chris', siteUrl: 'https://a.example', login: null, body: 'Hey Chris.', packet }), `Hey Chris.\n\nYour Delivery Packet, a plain-English PDF of everything we've built for you:\n${packet}`)
  // The longest message allowed, the packet and a long login: under the 1,600 a text tops out at.
  const longest = plan.siteUpdateText({ firstName: 'Chris', siteUrl: 'https://a.example', login, body: 'x'.repeat(plan.SITE_UPDATE_BODY_MAX), packet })
  assert.ok(longest.length <= 1600, `${longest.length} characters`)
})

test('the press makes the packet first and texts its link; a packet that can’t be made sends nothing', async () => {
  const h = handler()
  const r = await h.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'chris@example.com', includeLogin: true, includePacket: true, by: 'Alex' }, DAY)
  assert.deepEqual(r, { ok: true, to: '(719) 974-4712', login: 'chris@example.com', packet: true, emailed: null, emailError: null })
  assert.deepEqual(h.calls.packets, [{ clientId: 'cli1', by: 'Alex', loginSending: true, invitesBefore: 0 }], 'made before the login, knowing a login goes with it')
  const sent = h.calls.sms[0].message
  assert.ok(sent.includes("\n\nYour Delivery Packet, a plain-English PDF of everything we've built for you:\nhttps://hub.example/packet/abcdefghijklmnopqrstuv\n\nYour Genisys OS login"))
  assert.equal(JSON.parse(h.settings.get('hl.siteUpdate:cli1'))[0].packet, true)

  // Unticked: no packet, nothing about it in the text or the log.
  const without = handler()
  const w = await without.mod.sendSiteUpdate('cli1', { to: '7199744712', email: null, includeLogin: false, includePacket: false, by: 'Alex' }, DAY)
  assert.equal(w.packet, false)
  assert.equal(without.calls.packets.length, 0)
  assert.ok(!without.calls.sms[0].message.includes('Delivery Packet'))
  assert.equal(JSON.parse(without.settings.get('hl.siteUpdate:cli1'))[0].packet, undefined)

  // It couldn't be made: nothing is texted and no login link is made.
  const broken = handler({ packetFails: 'the database is busy' })
  const b = await broken.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'chris@example.com', includeLogin: true, includePacket: true, by: 'Alex' }, DAY)
  assert.equal(b.ok, false)
  assert.match(b.reason, /Delivery Packet couldn’t be made \(the database is busy\), so nothing was sent/)
  assert.match(b.reason, /untick it/)
  assert.equal(broken.calls.sms.length, 0)
  assert.equal(broken.calls.invites.length, 0)

  // A refused message or number is refused before any packet is made.
  const early = handler()
  await early.mod.sendSiteUpdate('cli1', { to: '555-1234', email: null, includeLogin: false, includePacket: true, by: 'Alex' }, DAY)
  await early.mod.sendSiteUpdate('cli1', { to: '7199744712', email: null, includeLogin: false, includePacket: true, by: 'Alex', message: '  ' }, DAY)
  await early.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'not-an-email', includeLogin: true, includePacket: true, by: 'Alex' }, DAY)
  assert.equal(early.calls.packets.length, 0)
})

// ---- the email copy (Alex, 2026-12-14: "Yes, add email") ----

test('ticked, the same message goes by email from Alex’s inbox, links and all', async () => {
  const h = handler()
  const r = await h.mod.sendSiteUpdate('cli1', { to: '7199744712', email: ' Chris@Example.com ', includeLogin: true, includePacket: true, emailToo: true, by: 'Alex' }, DAY)
  assert.equal(r.ok, true)
  assert.equal(r.emailed, 'chris@example.com')
  assert.equal(r.emailError, null)
  assert.equal(h.calls.emails.length, 1)
  const mail = h.calls.emails[0]
  assert.equal(mail.accountEmail, 'alex@leadgenisys.com')
  assert.equal(mail.fromName, 'Alex at Lead Genisys')
  assert.equal(mail.to, 'chris@example.com')
  assert.equal(mail.subject, 'Your website update for A1M Construction')
  assert.equal(mail.body, h.calls.sms[0].message, 'word for word the text')
  assert.ok(mail.body.includes('showcase on your site'))
  assert.deepEqual(JSON.parse(h.settings.get('hl.siteUpdate:cli1'))[0].email, { to: 'chris@example.com', ok: true, detail: null })

  // Unticked: no email, nothing about it in the log.
  const textOnly = handler()
  await textOnly.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'chris@example.com', includeLogin: false, by: 'Alex' }, DAY)
  assert.equal(textOnly.calls.emails.length, 0)
  assert.equal(JSON.parse(textOnly.settings.get('hl.siteUpdate:cli1'))[0].email, undefined)
})

test('a bad or Genisys address is refused before anything goes; a failed email leaves the text sent', async () => {
  for (const email of [null, 'not-an-email', 'ethan@leadgenisys.com']) {
    const h = handler()
    const r = await h.mod.sendSiteUpdate('cli1', { to: '7199744712', email, includeLogin: false, includePacket: true, emailToo: true, by: 'Alex' }, DAY)
    assert.equal(r.ok, false, String(email))
    assert.equal(h.calls.sms.length + h.calls.emails.length + h.calls.packets.length, 0, 'nothing made or sent')
  }
  const h = handler({ emailFails: 'Gmail said no' })
  const r = await h.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'chris@example.com', includeLogin: false, emailToo: true, by: 'Alex' }, DAY)
  assert.equal(r.ok, true, 'the text went')
  assert.equal(r.emailed, null)
  assert.equal(r.emailError, 'Gmail said no')
  assert.deepEqual(JSON.parse(h.settings.get('hl.siteUpdate:cli1'))[0].email, { to: 'chris@example.com', ok: false, detail: 'Gmail said no' })

  // The text failing doesn't stop the email, and the answer says it went.
  const both = handler({ smsFails: 'GHL API error 400: bad number' })
  const b = await both.mod.sendSiteUpdate('cli1', { to: '7199744712', email: 'chris@example.com', includeLogin: false, emailToo: true, by: 'Alex' }, DAY)
  assert.equal(b.ok, false)
  assert.match(b.reason, /The email did go to chris@example\.com/)
})
