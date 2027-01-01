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

test('the day buttons say back which days they work and which they’re off', () => {
  const says = (...on) => plan.daysPicked(on)
  assert.equal(says(1, 2, 3, 4, 5), 'You work Mon–Fri. You’re off Sat, Sun.')
  // The mix-up it's for: Sunday picked as the day off, and saved as the only day they work.
  assert.equal(says(0), 'You work Sun. You’re off Mon–Sat.')
  assert.equal(says(6, 1, 3, 2), 'You work Mon–Wed, Sat. You’re off Thu, Fri, Sun.')
  assert.equal(says(0, 1, 2, 3, 4, 5, 6), 'You work every day.')
  assert.match(says(), /^No days picked yet/)
  // A working day is ticked and the others say Off: never colour alone.
  const form = readFileSync(join(root, 'src/components/genisys-os/own-calendar.tsx'), 'utf8')
  assert.match(form, /\{yes \? <Check [^>]*\/> : 'Off'\}/)
  assert.ok(form.includes('{daysPicked(on)}'))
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

test('a job can run to 8 hours, on a new booking and on one already made', () => {
  const s = fresh()
  const choices = shared.lengthChoices(s)
  assert.deepEqual([choices[0], choices.at(-1)], [15, 480])
  for (const m of [60, 120, 180, 240, 300, 360, 480]) assert.ok(choices.includes(m), `${m} minutes`)
  assert.deepEqual(choices, [...new Set(choices)].sort((a, b) => a - b))
  // An odd length it already has stays on the list, so saving its notes doesn't change it.
  assert.ok(shared.lengthChoices(s, 200).includes(200))
  const view = readFileSync(join(root, 'src/components/genisys-os/calendar-view.tsx'), 'utf8')
  assert.equal(view.match(/\{lengthChoices\(/g).length, 2)
  // Booked without "Book anyway": it has to fit their hours and not run into the next customer.
  const settings = fresh({ days: week('09:00', '17:00', [1]), minutes: 60 })
  const day = { calendarId: 'c', settings, timezone: 'America/Chicago', now: at('2027-01-01T00:00:00Z'), from: at('2027-01-04T00:00:00Z'), to: at('2027-01-06T00:00:00Z'), members: [], staff: true }
  const starts = (duration, busy = []) => computeSlots({ ...day, duration, busy }).map((x) => x.start.toISOString().slice(11, 16))
  assert.deepEqual(starts(480), ['15:00'])
  const five = starts(300)
  assert.deepEqual([five[0], five.at(-1)], ['15:00', '18:00'])
  const two = [{ start: at('2027-01-04T20:00:00Z'), end: at('2027-01-04T21:00:00Z'), member: null, calendarId: 'c' }]
  assert.deepEqual([starts(300, two), starts(480, two)], [['15:00'], []])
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
  for (const [o, why] of [[{ texting: 'none' }, /isn’t set up/], [{ texting: 'pending' }, /waiting on texting approval/], [{ stopped: true }, /opted out/], [{ phone: ' ' }, /mobile number/], [{ start: now }, /already passed/]]) {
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

test('moving or cancelling: nothing goes unless the box is ticked that time, whatever Calendar Settings has', async () => {
  const start = '2099-01-08T16:00:00Z'
  for (const on of ['rescheduled', 'cancelled']) {
    const staffText = { id: 's', on, to: 'contact', channel: 'sms', enabled: true, body: 'Ours: {{appointment.start_time}}' }
    const plain = fresh()
    for (const settings of [plain, { ...plain, hlNotifications: [...plain.hlNotifications, staffText] }]) {
      const quietly = notifier({ start, settings })
      await quietly.notifyAppointment('x', on)
      assert.deepEqual(quietly.sent, [], `${on}, unticked`)
    }
    const ticked = notifier({ start })
    await ticked.notifyAppointment('x', on, true)
    assert.equal(ticked.sent.length, 1)
    // What staff wrote for it is used instead of ours, not as well.
    const staffs = notifier({ start, settings: { ...plain, hlNotifications: [...plain.hlNotifications, staffText] } })
    await staffs.notifyAppointment('x', on, true)
    assert.deepEqual(staffs.sent, ['Ours: Thursday, January 8, 2099 at 10:00 AM CST'])
    // Ticked now counts, even if the booking itself was made without texts.
    const was = notifier({ start, meta: { noTexts: true } })
    await was.notifyAppointment('x', on, true)
    assert.equal(was.sent.length, 1)
    const past = notifier({ start: '2020-01-08T16:00:00Z' })
    await past.notifyAppointment('x', on, true)
    assert.deepEqual(past.sent, [], `${on}, already past`)
  }
  const off = notifier({ start, status: 'cancelled' })
  await off.notifyAppointment('x', 'rescheduled', true)
  assert.deepEqual(off.sent, [], 'no new time for one that’s cancelled')
})

test('the moved and cancelled texts say what changed, in letters that bill as plain text', async () => {
  const said = async (on) => {
    const n = notifier({ start: '2099-01-08T16:00:00Z' })
    await n.notifyAppointment('x', on, true)
    return n.sent[0]
  }
  assert.equal(await said('rescheduled'), "Acme: your appointment has moved to Thursday, January 8, 2099 at 10:00 AM CST. Doesn't work for you? Just reply to this text.")
  assert.equal(await said('cancelled'), 'Acme: your appointment on Thursday, January 8, 2099 at 10:00 AM CST is cancelled. Questions? Just reply to this text.')
  for (const n of Object.values(plan.OWN_CHANGE_TEXTS)) assert.match(n.body, /^[\x20-\x7e]+$/)
})

test('a calendar Genisys made still sends its own moved and cancelled texts by itself', async () => {
  const settings = { ...shared.defaultCalendarSettings(), hlNotifications: [{ id: 'g', on: 'cancelled', to: 'contact', channel: 'sms', enabled: true, body: 'Off' }] }
  const n = notifier({ start: '2099-01-08T16:00:00Z', settings })
  await n.notifyAppointment('x', 'cancelled')
  assert.deepEqual(n.sent, ['Off'])
  // And the box does nothing there.
  const none = notifier({ start: '2099-01-08T16:00:00Z', settings: shared.defaultCalendarSettings() })
  await none.notifyAppointment('x', 'cancelled', true)
  assert.deepEqual(none.sent, [])
})

test('a move re-arms the reminder for the new time, and never sends one straight away', async () => {
  const start = '2099-01-08T16:00:00Z'
  const moved = (at2) => ({ sent: { own_reminder: 'x' }, history: [{ at: at2, what: 'moved by jo', from: 'f', to: start }] })
  const early = notifier({ start, meta: moved('2099-01-05T12:00:00Z') })
  await early.notifyAppointment('x', 'rescheduled')
  await early.sendDueReminders(at('2099-01-07T16:00:30Z'))
  assert.equal(early.sent.length, 1)
  assert.match(early.sent[0], /^Reminder from Acme/)
  // Moved this afternoon to tomorrow morning: the day-before moment has gone, so nothing goes on its own.
  const late = notifier({ start, meta: moved('2099-01-07T20:00:00Z') })
  await late.notifyAppointment('x', 'rescheduled')
  await late.sendDueReminders(at('2099-01-07T20:01:00Z'))
  assert.deepEqual(late.sent, [])
  // The screen promises a reminder in the same cases.
  const ahead = (s, meta, now) => plan.reminderAhead(s, meta, at(start), at(now))
  assert.deepEqual([ahead(fresh(), {}, '2099-01-05T12:00:00Z'), ahead(fresh(), {}, '2099-01-07T20:00:00Z'), ahead(fresh(), { noTexts: true }, '2099-01-05T12:00:00Z'), ahead({ ...fresh(), hlNotifications: [] }, {}, '2099-01-05T12:00:00Z')], [true, false, false, false])
})

test('the box on a move or a cancellation always starts empty', () => {
  const base = { texting: 'live', phone: '+15125550100', agreed: true, stopped: false, start: at('2027-01-07T16:00:00Z'), now: at('2027-01-04T15:00:00Z') }
  const pick = (o) => plan.changeChoice({ ...base, change: 'moved', ...o })
  assert.deepEqual(pick({}), { can: true, why: null, label: 'Text them the new time', on: false, records: false })
  assert.equal(pick({ change: 'cancelled' }).label, 'Text them that it’s cancelled')
  const asked = pick({ change: 'cancelled', agreed: false })
  assert.deepEqual([asked.label, asked.on, asked.records], ['They said texts are OK: text them that it’s cancelled', false, true])
  for (const o of [{ texting: 'none' }, { texting: 'pending' }, { stopped: true }, { phone: null }, { start: base.now }]) assert.equal(pick(o).can, false)
  assert.match(pick({ texting: 'pending' }).why, /Call them to let them know\.$/)
})

function changer({ settings = fresh(), status = 'confirmed', consent = false } = {}) {
  const appt = { id: 'x', accountId: 'a', calendarId: 'c', contactId: 'p', title: 'Pat', source: 'manual', status, assignedUserId: null, startTime: at('2099-01-08T16:00:00Z'), endTime: at('2099-01-08T17:00:00Z'), meta: {}, calendar: { name: 'Estimates', kind: 'round_robin', settings } }
  const contact = { smsConsent: consent }
  const log = []
  const mod = loadTs(lib('appointments.ts'), {
    '@/lib/prisma': { prisma: { hlAppointment: { findFirst: async () => ({ ...appt }), update: async ({ data }) => Object.assign(appt, data) }, hlAccount: { findUniqueOrThrow: async () => ({ timezone: 'America/Chicago' }) }, hlContact: { updateMany: async () => (contact.smsConsent ? { count: 0 } : ((contact.smsConsent = true), { count: 1 })) } } },
    './automation': {},
    './booking': { BookingError: class extends Error {}, setStatus: async (_id, s) => (appt.status = s), slotsFor: async () => ({ slots: [], team: [] }) },
    './calendar-notify': {},
    './contacts': { logActivity: async (_a, _c, body) => log.push(body) },
    './google-calendar': {},
    './http': { HlInputError: class extends Error {} },
    './resources': { resourcesFor: async () => null },
    './staff': { staffOf: async () => [] },
  })
  return { change: (o) => mod.updateAppointment('a', 'x', o, 'jo'), contact, log }
}

test('the tick counts only for a real move or cancellation, and only then is their yes recorded', async () => {
  const yes = { textThem: true, agreedToTexts: true }
  const cancel = changer()
  assert.equal((await cancel.change({ status: 'cancelled', ...yes })).textThem, true)
  assert.deepEqual([cancel.contact.smsConsent, cancel.log], [true, ['They agreed to texts (by jo)']])
  // Cancelled twice (two taps, two people): the second sends nothing.
  assert.equal((await cancel.change({ status: 'cancelled', ...yes })).textThem, false)
  const move = changer()
  assert.deepEqual([(await move.change({ start: '2099-01-09T16:00:00Z', ignoreAvailability: true, textThem: true })).textThem, move.contact.smsConsent], [true, false])
  // A time that isn't free, notes only, the same time again, a show, or no tick: nothing.
  const busy = changer()
  await assert.rejects(busy.change({ start: '2099-01-09T16:00:00Z', ...yes }), /isn’t free/)
  assert.equal(busy.contact.smsConsent, false)
  for (const o of [{ notes: 'x', ...yes }, { start: '2099-01-08T16:00:00Z', ignoreAvailability: true, ...yes }, { status: 'showed', ...yes }, { status: 'cancelled' }, { status: 'cancelled', textThem: 'true', agreedToTexts: true }]) {
    const c = changer()
    assert.deepEqual([(await c.change(o)).textThem, c.contact.smsConsent], [false, false], JSON.stringify(o))
  }
  // A calendar Genisys made has no box.
  assert.equal((await changer({ settings: shared.defaultCalendarSettings() }).change({ status: 'cancelled', ...yes })).textThem, false)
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
  const labels = ['moved', 'cancelled'].map((change) => plan.changeChoice({ change, texting: 'live', phone: '1', agreed: true, stopped: false, start: new Date(2), now: new Date(1) }).label)
  for (const l of labels) assert.ok(guide.includes(`**${l}**`), `the guide names ${l}`)
  assert.ok(!/Genisys sets one up for you/.test(guide + screens))
})
