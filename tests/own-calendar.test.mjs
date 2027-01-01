import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// A client sets up their own calendar (src/lib/hl/own-calendar*.ts, Alex 2027-01-01): what they can save,
// that nobody can book it from a website, and that a customer is only texted when it's right to.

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

const lib = (f) => join(root, 'src/lib/hl', f)
const plan = loadTs(lib('own-calendar-plan.ts'))
const shared = loadTs(lib('calendar-shared.ts'))
const { renderTemplate } = loadTs(lib('merge.ts'))
const { computeSlots } = loadTs(lib('slots.ts'))
const { cleanCalendarSettings } = loadTs(lib('calendar-input.ts'), { './http': { HlInputError: class extends Error {} } })

const week = (from = '09:00', to = '17:00', days = [1, 2, 3, 4, 5]) => days.map((day) => ({ day, from, to }))
const fresh = (c = { days: week(), minutes: 60 }, staff = null) => plan.newOwnSettings(shared.defaultCalendarSettings(), c, staff)
const at = (s) => new Date(s)

test('the form’s starting hours can be saved as they are', () => {
  assert.deepEqual(plan.checkOwnCalendar(plan.OWN_CALENDAR_START), { value: plan.OWN_CALENDAR_START })
})

test('bad hours are refused with what to fix', () => {
  const error = (raw) => plan.checkOwnCalendar(raw).error
  assert.match(error({ days: [], minutes: 60 }), /at least one day/)
  assert.match(error({ days: week('17:00', '09:00', [1]), minutes: 60 }), /^Monday: the end time has to be after/)
  assert.match(error({ days: week('09:00', '09:30', [6]), minutes: 60 }), /^Saturday: those hours are shorter/)
  assert.match(error({ days: week('', '17:00', [2]), minutes: 60 }), /^Tuesday: add a start/)
  for (const raw of [null, 'x', {}, { days: week(), minutes: 7 }, { days: week(), minutes: 'abc' }]) assert.match(error(raw), /how long/)
  for (const days of [[{ day: 9, from: '09:00', to: '10:00' }], [{ day: '1', from: '09:00', to: '17:00' }], [...week('09:00', '17:00', [1]), ...week('10:00', '17:00', [1])], [null]]) assert.match(error({ days, minutes: 30 }), /Pick the days/)
  assert.match(error({ days: week('25:00', '26:00', [1]), minutes: 30 }), /add a start/)
})

test('what they save is what the form shows again, different Saturday hours too', () => {
  const c = { days: [...week(), { day: 6, from: '08:30', to: '12:00' }], minutes: 90 }
  assert.deepEqual(plan.readOwnCalendar(fresh(c)), c)
  assert.equal(plan.ownHoursLabel(c), 'Mon–Fri 9:00 AM–5:00 PM, Sat 8:30 AM–12:00 PM')
  assert.equal(plan.ownHoursLabel({ days: week('09:00', '17:00', [1, 3]), minutes: 60 }), 'Mon 9:00 AM–5:00 PM, Wed 9:00 AM–5:00 PM')
})

test('a calendar Genisys made, or hours the form can’t show, is never opened in it', () => {
  assert.equal(plan.readOwnCalendar(shared.defaultCalendarSettings()), null)
  const split = fresh()
  split.openHours = [{ daysOfTheWeek: [1], hours: [{ openHour: 8, openMinute: 0, closeHour: 12, closeMinute: 0 }, { openHour: 13, openMinute: 0, closeHour: 17, closeMinute: 0 }] }]
  assert.equal(plan.readOwnCalendar(split), null)
})

test('changing hours keeps the texts, the team and everything else', () => {
  const before = { ...fresh(undefined, 'staff1'), eventColor: '#112233' }
  const after = plan.withOwnHours(before, { days: week('07:00', '15:00', [1, 2]), minutes: 30 })
  assert.deepEqual(plan.readOwnCalendar(after), { days: week('07:00', '15:00', [1, 2]), minutes: 30 })
  assert.deepEqual([after.hlNotifications, after.teamMembers, after.eventColor, after.publicBooking], [before.hlNotifications, before.teamMembers, '#112233', false])
})

test('open times follow their hours, every 15 minutes, one customer at a time', () => {
  const settings = fresh({ days: week('09:00', '12:00', [1]), minutes: 60 })
  const day = { calendarId: 'c', settings, timezone: 'America/Chicago', now: at('2027-01-01T00:00:00Z'), from: at('2027-01-04T00:00:00Z'), to: at('2027-01-06T00:00:00Z'), members: [], staff: true }
  const open = computeSlots({ ...day, busy: [] }).map((s) => s.start.toISOString().slice(5, 16))
  assert.deepEqual([open[0], open[1], open.at(-1), open.length], ['01-04T15:00', '01-04T15:15', '01-04T17:00', 9])
  const busy = [{ start: at('2027-01-04T15:00:00Z'), end: at('2027-01-04T16:00:00Z'), member: null, calendarId: 'c' }]
  assert.equal(computeSlots({ ...day, busy })[0].start.toISOString(), '2027-01-04T16:00:00.000Z')
})

test('the two texts: who it’s from, when, and how to change it, in letters that bill as plain text', () => {
  const s = fresh()
  assert.deepEqual(s.hlNotifications.map((n) => [n.on, n.to, n.channel, n.minutes ?? null, n.enabled]), [['booked', 'contact', 'sms', null, true], ['reminder', 'contact', 'sms', 1440, true]])
  const data = { account: { businessName: 'Acme Roofing' }, appointment: { startTime: '2027-01-07T16:00:00Z', timezone: 'America/Chicago' } }
  const [booked, reminder] = s.hlNotifications.map((n) => renderTemplate(n.body, data))
  assert.equal(booked, "Acme Roofing: you're booked for Thursday, January 7, 2027 at 10:00 AM CST. Need to change it? Just reply to this text.")
  assert.equal(reminder, "Reminder from Acme Roofing: you're booked for Thursday, January 7, 2027 at 10:00 AM CST. Need a different time? Just reply to this text.")
  for (const t of [booked, reminder]) assert.match(t, /^[\x20-\x7e]+$/)
})

test('the text box promises only what will go', () => {
  const now = at('2027-01-04T15:00:00Z')
  const base = { texting: 'live', phone: '+15125550100', agreed: true, stopped: false, start: at('2027-01-07T16:00:00Z'), now, unconfirmed: false }
  const pick = (o) => plan.textChoice({ ...base, ...o })
  assert.deepEqual(pick({}), { can: true, why: null, label: 'Text them a confirmation now and a reminder the day before', on: true, records: false })
  // Less than a day away: no reminder will go, so none is promised.
  assert.equal(pick({ start: at('2027-01-05T14:00:00Z') }).label, 'Text them a confirmation now')
  // No yes on record: empty until they tick it, and the tick is the yes.
  const asked = pick({ agreed: false })
  assert.deepEqual([asked.on, asked.records, asked.can], [false, true, true])
  assert.match(asked.label, /^They said texts are OK/)
  // A time that isn't settled doesn't say "you're booked" on its own.
  assert.equal(pick({ unconfirmed: true }).on, false)
  for (const [o, why] of [[{ texting: 'none' }, /isn’t set up/], [{ texting: 'pending' }, /waiting on texting approval/], [{ stopped: true }, /STOP/], [{ phone: ' ' }, /mobile number/], [{ start: now }, /already passed/]]) {
    const c = pick(o)
    assert.deepEqual([c.can, c.on, c.records], [false, false, false])
    assert.match(c.why, why)
  }
})

test('nobody books it from a website, and staff saving Calendar Settings keeps it closed', () => {
  const s = fresh()
  assert.deepEqual([s.publicBooking, s.allowReschedule, s.allowCancellation, s.ownSetup], [false, false, false, true])
  const saved = cleanCalendarSettings({ eventTitle: 'Estimate: {{contact.name}}' }, s, new Set())
  assert.deepEqual([saved.publicBooking, saved.ownSetup], [false, true])
  assert.equal(cleanCalendarSettings({ publicBooking: true }, s, new Set()).publicBooking, true)
})

const quiet = { './automation': {}, './contacts': {}, './google-calendar': {}, './resources': {}, './calendar-records': { getPrefs: async () => ({ timeFormat: '12h', weekStartsOn: 0 }) }, './legal-links': { ownLegalLinks: async () => ({}) }, './accounts': { readProfile: (p) => p ?? {} }, './twilio': { publicBase: () => 'https://hub' }, './http': { HlInputError: class extends Error {} } }

test('the public booking page and API find nothing there; an ordinary calendar still opens', async () => {
  const row = (settings) => ({ id: 'c', accountId: 'a', name: 'Estimates', isActive: true, kind: 'round_robin', description: null, settings, account: { id: 'a', name: 'Acme', timezone: 'America/Chicago', profile: {}, archivedAt: null } })
  const open = (settings) => loadTs(lib('booking.ts'), { ...quiet, './calendar-notify': {}, '@/lib/prisma': { prisma: { hlCalendar: { findUnique: async () => row(settings) } } } })
  const closed = open(fresh())
  assert.equal(await closed.publicCalendar('c'), null)
  await assert.rejects(closed.book('c', { start: '2027-01-07T16:00:00Z', firstName: 'Pat', phone: '5125550100' }), /isn’t taking bookings/)
  assert.equal((await open(shared.defaultCalendarSettings()).publicCalendar('c'))?.name, 'Estimates')
})

function notifier({ meta = {}, start, created = '2027-01-01T00:00:00Z', settings = fresh(), status = 'confirmed' }) {
  const sent = []
  const appt = { id: 'x', accountId: 'a', calendarId: 'c', contactId: 'p', title: 'Pat', source: 'manual', status, token: null, address: null, assignedUserId: null, startTime: at(start), endTime: new Date(at(start).getTime() + 3600_000), createdAt: at(created), meta, calendar: { name: 'Estimates', settings }, contact: {}, account: { id: 'a', name: 'Acme', timezone: 'America/Chicago', profile: { businessName: 'Acme' } } }
  const prisma = {
    hlCalendar: { findMany: async () => [{ id: 'c', settings }] },
    hlAppointment: {
      findUnique: async () => appt,
      findMany: async ({ where }) => (where.status.in.includes(appt.status) && appt.startTime >= where.startTime.gte && appt.startTime <= where.startTime.lte ? [{ id: 'x' }] : []),
      update: async ({ data }) => Object.assign(appt, data),
    },
  }
  const mod = loadTs(lib('calendar-notify.ts'), {
    '@/lib/prisma': { prisma },
    './accounts': { readProfile: (p) => p ?? {} },
    './churned': { CHURNED_OFF: 'off', accountChurned: async () => false },
    './messages': { sendSmsToContact: async (o) => (sent.push(o.body), { ok: true, detail: 'sent' }) },
    './staff': { staffOf: async () => [] },
    './twilio': { publicBase: () => 'https://hub' },
  })
  return { ...mod, sent, appt }
}

test('a booking texts once now and once the day before; an unticked box sends neither', async () => {
  const start = '2099-01-08T16:00:00Z'
  const n = notifier({ start })
  await n.notifyAppointment('x', 'booked')
  assert.match(n.sent[0], /^Acme: you're booked/)
  await n.sendDueReminders(at('2099-01-07T15:59:00Z')) // a minute early
  assert.equal(n.sent.length, 1)
  await n.sendDueReminders(at('2099-01-07T16:00:30Z'))
  await n.sendDueReminders(at('2099-01-07T16:01:30Z'))
  assert.equal(n.sent.length, 2)
  assert.match(n.sent[1], /^Reminder from Acme/)

  const no = notifier({ start, meta: { noTexts: true } })
  await no.notifyAppointment('x', 'booked')
  await no.sendDueReminders(at('2099-01-07T16:00:30Z'))
  assert.deepEqual(no.sent, [])
})

test('no “you’re booked” about a time that has passed, no reminder for a cancelled one, none at night', async () => {
  const past = notifier({ start: '2020-01-08T16:00:00Z' })
  await past.notifyAppointment('x', 'booked')
  assert.deepEqual(past.sent, [])
  const off = notifier({ start: '2099-01-08T16:00:00Z', status: 'cancelled' })
  await off.sendDueReminders(at('2099-01-07T16:00:30Z'))
  assert.deepEqual(off.sent, [])
  // 6 AM Chicago, the day before a 6 AM visit: it waits for 8.
  const early = notifier({ start: '2099-01-08T12:00:00Z' })
  await early.sendDueReminders(at('2099-01-07T12:00:30Z'))
  assert.deepEqual(early.sent, [])
  await early.sendDueReminders(at('2099-01-07T14:00:30Z'))
  assert.equal(early.sent.length, 1)
})

function saver(rows, staff = []) {
  const made = []
  const tx = { $executeRaw: async () => 1, hlCalendar: { findMany: async () => rows, create: async ({ data }) => (made.push(data), { id: 'new', ...data }), update: async ({ where, data }) => (made.push({ id: where.id, ...data }), { id: where.id, ...data }) } }
  const mod = loadTs(lib('own-calendar.ts'), { '@/lib/prisma': { prisma: { $transaction: (f) => f(tx) } }, './http': { HlInputError: class extends Error {} }, './staff': { staffOf: async () => staff } })
  return { save: (raw) => mod.saveOwnCalendar('a', raw), made }
}

test('the first save makes the calendar, the next changes it, and one Genisys made is left alone', async () => {
  const want = { days: week('08:00', '16:00'), minutes: 45 }
  const first = saver([], [{ id: 's1', ghlId: null, name: 'Jo' }])
  assert.equal((await first.save(want)).made, true)
  assert.deepEqual([first.made[0].name, first.made[0].isActive, first.made[0].settings.publicBooking, first.made[0].settings.teamMembers[0].userId], ['Estimates', true, false, 's1'])
  const again = saver([{ id: 'c1', settings: fresh() }])
  assert.equal((await again.save(want)).made, false)
  assert.deepEqual([again.made.length, again.made[0].id, plan.readOwnCalendar(again.made[0].settings)], [1, 'c1', want])
  const ours = saver([{ id: 'c2', settings: shared.defaultCalendarSettings() }])
  await assert.rejects(ours.save(want), /Genisys already set up/)
  assert.equal(ours.made.length, 0)
  await assert.rejects(saver([]).save({ days: [], minutes: 60 }), /at least one day/)
})

test('a client’s own login may set it up, on their own sub-account only', () => {
  const route = readFileSync(join(root, 'src/app/api/hl/accounts/[id]/calendar-setup/route.ts'), 'utf8')
  assert.match(route, /const guard = await hlAccountGuard\(id\)\s+if \(guard instanceof NextResponse\) return guard/)
  // Every other calendar setting stays Genisys-only.
  for (const f of ['calendars/route.ts', 'calendars/[calendarId]/route.ts']) assert.ok(!readFileSync(join(root, 'src/app/api/hl/accounts/[id]', f), 'utf8').includes('hlAccountGuard'))
})

test('the help page says how to set it up, with the words on the screen', () => {
  const guide = readFileSync(join(root, 'src/components/genisys-os/help-guide.ts'), 'utf8')
  const screens = ['own-calendar.tsx', 'calendar-view.tsx'].map((f) => readFileSync(join(root, 'src/components/genisys-os', f), 'utf8')).join('\n')
  for (const words of ['Set up my calendar', 'Different hours on some days', 'Change hours', 'Save hours', 'Block time', 'Book appointment']) {
    assert.ok(guide.includes(`**${words}**`), `the guide names ${words}`)
    assert.ok(screens.includes(words), `a screen has ${words}`)
  }
  assert.ok(!/Genisys sets one up for you/.test(guide + screens))
})
