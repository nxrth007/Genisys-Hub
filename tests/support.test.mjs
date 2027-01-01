import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Support tickets (src/lib/support): what a client's Support page in Genisys OS keeps and shows, who it
// tells, and how the Hub's Tickets page orders them.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath, stubs = {}, cache = new Map()) {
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

const plan = loadTs(join(root, 'src/lib/support/plan.ts'))
const access = loadTs(join(root, 'src/lib/hl/member-access.ts'))
const et = (s) => new Date(`${s}-05:00`) // Eastern, winter

test('three categories, in Alex’s words and order', () => {
  assert.deepEqual(plan.CATEGORIES.map((c) => c.label), ['CRM / OS Question', 'Site Update / Requests', 'Other'])
  assert.ok(plan.isCategory('site'))
  assert.ok(!plan.isCategory('billing'))
  assert.ok(!plan.isCategory(undefined))
})

test('a message: words to start a ticket, words or photos to reply', () => {
  assert.deepEqual(plan.checkBody('  hi\r\n\r\n\r\n\r\n\r\nthere ', { photos: 0, starting: true }), { body: 'hi\n\n\nthere' })
  assert.ok('error' in plan.checkBody('   ', { photos: 2, starting: true }))
  assert.ok('error' in plan.checkBody('', { photos: 0, starting: false }))
  assert.deepEqual(plan.checkBody('', { photos: 1, starting: false }), { body: '' })
  assert.ok('error' in plan.checkBody('x'.repeat(4001), { photos: 0, starting: true }))
  assert.ok('error' in plan.checkBody({ a: 1 }, { photos: 0, starting: true }))
})

test('their message puts them in line; ours takes them out; a finished ticket opens again', () => {
  const now = et('2027-01-05T10:00:00')
  const before = et('2027-01-04T10:00:00')
  assert.deepEqual(plan.afterClientMessage({ status: 'done', waitingSince: null, doneAt: before }, now), { status: 'new', waitingSince: now, doneAt: null })
  assert.deepEqual(plan.afterClientMessage({ status: 'need_reply', waitingSince: null, doneAt: null }, now), { status: 'new', waitingSince: now, doneAt: null })
  // Writing twice doesn't send them to the back of the line, and doesn't undo "Working on it".
  assert.deepEqual(plan.afterClientMessage({ status: 'working', waitingSince: before, doneAt: null }, now), { status: 'working', waitingSince: before, doneAt: null })
  assert.deepEqual(plan.afterTeamReply('need_reply', now), { status: 'need_reply', waitingSince: null, doneAt: null })
  assert.deepEqual(plan.afterTeamReply('done', now), { status: 'done', waitingSince: null, doneAt: now })
  // "Working on it" without a word to them: they're still waiting.
  assert.deepEqual(plan.afterMove({ status: 'new', waitingSince: before, doneAt: null }, 'working', now), { status: 'working', waitingSince: before, doneAt: null })
  assert.ok(!plan.isTeamMove('new'), 'only a client’s message makes a ticket new')
})

test('longest wait first, finished last', () => {
  const t = (n, status, waitingSince, updatedAt = '2027-01-01T00:00:00Z') => ({ n, status, waitingSince, updatedAt })
  const list = [t(1, 'done', null, '2027-01-05T00:00:00Z'), t(2, 'need_reply', null), t(3, 'new', '2027-01-04T12:00:00Z'), t(4, 'working', null), t(5, 'working', '2027-01-03T12:00:00Z'), t(6, 'done', null, '2027-01-06T00:00:00Z')]
  assert.deepEqual(plan.byWait(list).map((x) => x.n), [5, 3, 4, 2, 6, 1])
})

test('one reminder after a full business day, in working hours, weekends not counted', () => {
  const due = (waitingSince, now, remindedAt = null, status = 'new') => plan.reminderDue({ status, waitingSince: waitingSince && et(waitingSince), remindedAt: remindedAt && et(remindedAt) }, et(now))
  assert.ok(!due('2027-01-05T10:00:00', '2027-01-06T09:30:00'))
  assert.ok(due('2027-01-05T10:00:00', '2027-01-06T10:00:00'))
  // Friday 4 PM: not over the weekend, not Monday morning, but Monday 4 PM.
  assert.ok(!due('2027-01-08T16:00:00', '2027-01-09T16:30:00'))
  assert.ok(!due('2027-01-08T16:00:00', '2027-01-11T09:30:00'))
  assert.ok(due('2027-01-08T16:00:00', '2027-01-11T16:00:00'))
  // Sent at 8 PM: due the next evening, said the morning after.
  assert.ok(!due('2027-01-05T20:00:00', '2027-01-06T20:30:00'))
  assert.ok(due('2027-01-05T20:00:00', '2027-01-07T09:00:00'))
  // Once per wait; a new wait after we answered counts again.
  assert.ok(!due('2027-01-05T10:00:00', '2027-01-07T10:00:00', '2027-01-06T10:05:00'))
  assert.ok(due('2027-01-07T10:00:00', '2027-01-08T10:30:00', '2027-01-06T10:05:00'))
  assert.ok(!due(null, '2027-01-08T10:30:00'))
  assert.ok(!due('2027-01-05T10:00:00', '2027-01-06T12:00:00', null, 'done'))
  assert.ok(due('2026-12-01T10:00:00', '2027-01-06T12:00:00'))
})

test('a client is texted 8 AM to 8 PM where they are', () => {
  assert.ok(plan.clientTextHours(et('2027-01-05T08:00:00'), 'America/New_York'))
  assert.ok(!plan.clientTextHours(et('2027-01-05T08:00:00'), 'America/Los_Angeles'))
  assert.ok(plan.clientTextHours(et('2027-01-05T21:00:00'), 'America/Los_Angeles'))
  assert.ok(!plan.clientTextHours(et('2027-01-05T21:00:00'), 'not a zone'))
  assert.ok(!plan.clientTextHours(et('2027-01-05T21:00:00'), null))
})

test('texts are plain, short, and a client’s never carries the answer', () => {
  const t = plan.newTicketText({ number: 1001, business: 'José’s Roofing', category: 'site', body: `Please change “hours” — ${'we open at 7 now. '.repeat(30)}`, photos: 2, link: 'https://x.test/tickets/a' })
  assert.match(t, /^[\x20-\x7E]+$/)
  assert.ok(t.length < 320, String(t.length))
  assert.match(t, /#1001 from Jose's Roofing, Site Update \/ Requests/)
  const r = plan.replyText({ number: 1001, firstName: 'José', status: 'done', link: 'https://x.test/t' })
  assert.match(r, /^[\x20-\x7E]+$/)
  assert.ok(r.length <= 160, String(r.length))
  assert.match(plan.replyText({ number: 1, firstName: '', status: 'need_reply', link: 'L' }), /^It's Genisys: we have a question/)
  const many = plan.reminderText(Array.from({ length: 7 }, (_, i) => ({ number: 1001 + i, business: 'Acme', waitingSince: et('2027-01-04T10:00:00') })), { now: et('2027-01-06T10:00:00'), link: 'L' })
  assert.match(many, /7 support tickets have waited .*#1005 Acme \(2 days\) and 2 more\. L$/)
})

test('the email shows our words as typed, never as HTML', () => {
  const html = plan.replyEmail({ number: 1001, firstName: 'Sam', category: 'crm', body: '<script>x</script>\nSecond "line"', photos: 0, link: 'https://x.test/?a=1&b=2' })
  assert.ok(!html.includes('<script>'))
  assert.ok(html.includes('&lt;script&gt;x&lt;/script&gt;<br>Second &quot;line&quot;'))
  assert.ok(html.includes('href="https://x.test/?a=1&amp;b=2"'))
})

test('a contractor login may open Support, and nothing under it', () => {
  assert.equal(access.memberPagePath('/genisys-os/acct/support', null).ok, true)
  assert.equal(access.memberPagePath('/genisys-os/acct/support/x', null).ok, false)
})

// ---------------------------------------------------------------------------
// Who is told (src/lib/support/notify.ts), with a stand-in database, Gmail and GHL
// ---------------------------------------------------------------------------

const noon = et('2027-01-05T12:00:00')
const night = et('2027-01-05T22:00:00')

/** The live Hub with one ticket and our answer on it. `o` overrides what each part says. */
function hub(o = {}) {
  const out = { emails: [], texts: [], team: [], saved: {} }
  const ticket = { id: 't1', number: 1001, accountId: 'acct', clientId: 'cl', business: 'Acme Roofing', category: 'crm', status: 'need_reply', byStaff: false, openedByEmail: 'sam@acme.example.com', openedByName: 'Sam Roe', clientReadAt: null, teamTextedAt: null, waitingSince: null, remindedAt: null, account: { timezone: 'America/New_York' }, ...o.ticket }
  const message = { id: 'm1', side: 'team', body: 'What time?', createdAt: noon, textHeld: false, _count: { photos: 0 }, ticket, ...o.message }
  const prisma = {
    supportMessage: {
      findUnique: async () => message,
      findFirst: async () => o.lately ?? null,
      findMany: async () => o.held?.(message) ?? [message].filter((m) => m.textHeld),
      update: async ({ where, data }) => (Object.assign((out.saved[where.id] ??= {}), data), Object.assign(message, data)),
      updateMany: async ({ where }) => ({ count: message.textHeld === where.textHeld ? ((message.textHeld = false), 1) : 0 }),
    },
    supportTicket: {
      findUnique: async () => ({ ...ticket, messages: [{ body: 'Where are my calls?', _count: { photos: 1 } }] }),
      findMany: async () => (ticket.waitingSince ? [ticket] : []),
      updateMany: async ({ where, data }) => {
        const key = 'teamTextedAt' in where ? 'teamTextedAt' : 'remindedAt'
        if (ticket[key] !== where[key]) return { count: 0 }
        ticket[key] = data[key]
        return { count: 1 }
      },
    },
    hlAccount: { findUnique: async () => ({ profile: { ownerFirstName: 'Pat', ownerName: 'Pat Roe', notifyPhone: '(603) 555-0100', notifyEmail: 'pat@acme.example.com' }, numbers: [{ number: '+16035550199' }], members: o.noLogin ? [] : [{ staffId: 's1', user: { name: 'Sam Roe' } }], timezone: 'America/New_York' }) },
    client: { findUnique: async () => ({ lifecycle: o.lifecycle ?? 'live', contactName: 'Pat Roe', contactPhone: null, contactEmail: null, intakes: [] }) },
    hlRecord: { findUnique: async () => ({ data: { phone: o.staffPhone ?? '603-555-0142' } }) },
  }
  const notify = loadTs(join(root, 'src/lib/support/notify.ts'), {
    '@/lib/prisma': { prisma },
    '@/lib/gmail': { sendEmail: async (m) => (o.gmailDown ? Promise.reject(new Error('token expired')) : void out.emails.push(m)) },
    '@/lib/hl/accounts': { readProfile: (p) => p ?? {} },
    '@/lib/hl/twilio': { publicBase: () => 'https://hub.test' },
    '@/lib/stripe-signup-alerts': { textFromTeamLine: async (m) => (o.ghlDown ? { sent: false, why: 'GHL refused it (opted out)' } : (out.texts.push(m), { sent: true, contactId: 'c' })) },
    '@/lib/team-sms': { TEAM_ALERT_PHONES: [{ name: 'Alex', phone: '+16035550001' }], textTeam: async (m) => void out.team.push(m) },
  })
  return { ...out, out, notify, ticket, message }
}

async function asLive(fn) {
  const was = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    await fn()
  } finally {
    process.env.NODE_ENV = was
  }
}

test('our answer goes to the person who wrote, by email and text, and says how each went', () =>
  asLive(async () => {
    const h = hub()
    await h.notify.tellClient('m1', noon)
    assert.equal(h.emails[0].to, 'sam@acme.example.com')
    assert.equal(h.emails[0].accountEmail, 'alex@leadgenisys.com')
    assert.equal(h.texts[0].to, '+16035550142')
    assert.match(h.texts[0].message, /^Hi Sam, it's Genisys: we have a question .*https:\/\/hub\.test\/genisys-os\/acct\/support\?ticket=1001$/)
    assert.ok(!h.texts[0].message.includes('What time?'), 'the text never carries the answer')
    assert.deepEqual(h.out.saved.m1, { emailState: 'Emailed sam@acme.example.com', textState: 'Texted (603) 555-0142' })
  }))

test('the owner gets it when Genisys added the ticket, or the login is gone; never our phone or the business line', () =>
  asLive(async () => {
    for (const o of [{ ticket: { byStaff: true } }, { noLogin: true }]) {
      const h = hub(o)
      await h.notify.tellClient('m1', noon)
      assert.equal(h.emails[0].to, 'pat@acme.example.com')
      assert.equal(h.texts[0].to, '+16035550100')
    }
    for (const staffPhone of ['+16035550199', '+16035550001', '', 'none']) {
      const h = hub({ staffPhone })
      await h.notify.tellClient('m1', noon)
      assert.equal(h.texts[0].to, '+16035550100', staffPhone)
    }
  }))

test('at night the email goes and the text waits for morning, then goes once, or not at all if they opened it', () =>
  asLive(async () => {
    const h = hub()
    await h.notify.tellClient('m1', night)
    assert.equal(h.emails.length, 1)
    assert.equal(h.texts.length, 0)
    assert.equal(h.message.textHeld, true)
    await h.notify.maybeRunSupport(et('2027-01-06T07:30:00').getTime())
    assert.equal(h.texts.length, 0)
    await h.notify.maybeRunSupport(et('2027-01-06T08:01:00').getTime())
    await h.notify.maybeRunSupport(et('2027-01-06T08:10:00').getTime())
    assert.equal(h.texts.length, 1)

    const read = hub({ message: { textHeld: true }, ticket: { clientReadAt: et('2027-01-05T23:00:00') } })
    await read.notify.maybeRunSupport(et('2027-01-06T08:01:00').getTime())
    assert.equal(read.texts.length, 0)
    assert.match(read.out.saved.m1.textState, /opened it first/)
  }))

test('no second text while the last is unopened, none to a churned client, and a failure is said, not thrown', () =>
  asLive(async () => {
    const again = hub({ lately: { id: 'm0' } })
    await again.notify.tellClient('m1', noon)
    assert.equal(again.texts.length, 0)
    assert.match(again.out.saved.m1.textState, /Not texted again/)
    const churned = hub({ lifecycle: 'churned' })
    await churned.notify.tellClient('m1', noon)
    assert.equal(churned.texts.length, 0)
    const down = hub({ gmailDown: true, ghlDown: true })
    await down.notify.tellClient('m1', noon)
    assert.match(down.out.saved.m1.emailState, /didn’t go: token expired/)
    assert.match(down.out.saved.m1.textState, /didn’t go: GHL refused it/)
  }))

test('a note is never sent to anyone', () =>
  asLive(async () => {
    const h = hub({ message: { side: 'note' } })
    await h.notify.tellClient('m1', noon)
    assert.equal(h.emails.length + h.texts.length, 0)
  }))

test('Alex and Ethan: one text per ticket and one reminder per wait', () =>
  asLive(async () => {
    const h = hub({ ticket: { status: 'new', waitingSince: et('2027-01-04T10:00:00') } })
    await Promise.all([h.notify.tellTeam('t1'), h.notify.tellTeam('t1')])
    assert.equal(h.team.length, 1)
    assert.match(h.team[0], /New support ticket #1001 from Acme Roofing, CRM \/ OS Question: "Where are my calls\?" \(1 photo\) https:\/\/hub\.test\/tickets\/1001$/)
    await h.notify.maybeRunSupport(et('2027-01-05T10:05:00').getTime())
    await h.notify.maybeRunSupport(et('2027-01-05T10:15:00').getTime())
    assert.equal(h.team.length, 2)
    assert.match(h.team[1], /A support ticket has waited over a business day/)
  }))

test('a copy that isn’t the live Hub tells nobody', async () => {
  const h = hub({ ticket: { status: 'new', waitingSince: et('2027-01-04T10:00:00') }, message: { textHeld: true } })
  await h.notify.tellTeam('t1')
  await h.notify.tellClient('m1', noon)
  await h.notify.maybeRunSupport(noon.getTime())
  assert.equal(h.team.length + h.emails.length + h.texts.length, 0)
})
