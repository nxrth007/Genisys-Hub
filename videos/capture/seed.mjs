// The demo contractor the Genisys OS walkthroughs are recorded on. Every name, number and email here is made up
// (555-01xx numbers, example.com addresses); never point this at a real database. capture.mjs runs it against a
// throwaway local database it starts itself.
import { repoRequire, repoImport } from '../scripts/lib.mjs'

export const DEMO_ACCOUNT = 'acc_demo'
export const DEMO_TIMEZONE = 'America/New_York'

/** The UTC instant at h:m wall-clock time in `zone`, `days` from today there. */
function zoned(zone, days, h, m = 0) {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date())
  const [y, mo, d] = today.split('-').map(Number)
  const guess = Date.UTC(y, mo - 1, d + days, h, m)
  // How far the zone's wall clock is from UTC at that instant (DST-safe to the hour).
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(new Date(guess)).map((p) => [p.type, p.value]))
  const wall = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute)
  return new Date(guess - (wall - guess))
}

/**
 * Fills an empty local database (after `prisma db push`) with the demo sub-account, a contractor login on it,
 * and two Google Business Profile setup pages. Returns the contractor's session cookie value and the setup tokens.
 */
export async function seedDemo(databaseUrl, authSecret) {
  const pg = repoRequire('pg')
  const { encode } = await repoImport('@auth/core/jwt')
  const db = new pg.Client({ connectionString: databaseUrl })
  await db.connect()
  // Prisma keeps timestamps without a zone, in UTC: send ISO strings, or pg would send local wall-clock time.
  const q = (sql, params = []) => db.query(sql, params.map((p) => (p instanceof Date ? p.toISOString() : p)))
  const j = (v) => JSON.stringify(v)
  const A = DEMO_ACCOUNT
  const now = new Date()
  const ago = (min) => new Date(now.getTime() - min * 60_000)

  await q(`DELETE FROM "HlAccount" WHERE id = $1`, [A])
  await q(`DELETE FROM "User" WHERE id = 'u_demo_owner' OR email = 'mike@summitridge.example.com'`)
  await q(`DELETE FROM "AppSetting" WHERE key LIKE 'gbp.%demo%' OR key IN ('gbp.client.cl_demo_create', 'gbp.client.cl_demo_claim')`)
  await q(`DELETE FROM "Client" WHERE id IN ('cl_demo_create', 'cl_demo_claim')`)

  await q(`INSERT INTO "User" (id, email, name, role, "updatedAt") VALUES ('u_demo_owner', 'mike@summitridge.example.com', 'Mike Daniels', 'hl_user', now())`)
  const profile = {
    businessName: 'Summit Ridge Roofing',
    ownerFirstName: 'Mike',
    ownerName: 'Mike Daniels',
    businessPhone: '+16175550142',
    website: 'https://summitridge.example.com',
    notifyPhone: '+16175550188',
    address: 'Springfield, MA',
    serviceArea: 'Springfield, Chicopee and Holyoke, MA',
    services: 'Roof repair, roof replacement, gutters',
  }
  await q(`INSERT INTO "HlAccount" (id, name, timezone, profile, "updatedAt") VALUES ($1, 'Summit Ridge Roofing', $2, $3, now())`, [A, DEMO_TIMEZONE, j(profile)])
  await q(`INSERT INTO "HlMember" (id, "accountId", "userId") VALUES ('m_demo_owner', $1, 'u_demo_owner')`, [A])
  // An approved number, so Send works in Conversations. capture.mjs answers the send itself: nothing reaches Twilio.
  await q(`INSERT INTO "HlPhoneNumber" (id, "accountId", number, kind, "forwardTo", "verificationStatus", "isDefault", "updatedAt") VALUES ('pn_demo', $1, '+16175550142', 'local', '+16175550188', 'approved', true, now())`, [A])

  // [id, first, last, phone, email, source, tags, minutes since last message, unread, messages]
  // message: [direction, channel, body, minutes ago, by, call status]
  const contacts = [
    ['c_sarah', 'Sarah', 'Mitchell', '+14135550123', 'sarah.mitchell@example.com', 'form', ['roof repair'], 4, 1, [
      ['inbound', 'activity', 'Submitted the website form', 6],
      ['outbound', 'sms', 'Hi Sarah, thanks for reaching out to Summit Ridge Roofing! We got your request and will be in touch shortly.', 5, 'automation'],
      ['inbound', 'sms', 'Hi! After the storm last night there’s a leak over my kitchen. Could someone come take a look this week?', 4],
    ]],
    ['c_james', 'James', 'Carter', '+14135550147', 'jcarter@example.com', 'call', [], 38, 1, [
      ['inbound', 'call', '', 40, null, 'missed'],
      ['outbound', 'sms', 'Sorry we missed your call! This is Summit Ridge Roofing. How can we help?', 39, 'automation'],
      ['inbound', 'sms', 'Looking for a quote on new gutters for a ranch house', 38],
    ]],
    ['c_linda', 'Linda', 'Brooks', '+14135550166', 'linda.brooks@example.com', 'chat', ['replacement'], 190, 0, [
      ['inbound', 'activity', 'Started a chat on the website', 200],
      ['inbound', 'sms', 'Do you do full roof replacements? Our shingles are 25 years old.', 195],
      ['outbound', 'sms', 'We sure do, Linda. I can come by Thursday for a free estimate. Does 10am work?', 190, 'mike@summitridge.example.com'],
    ]],
    ['c_robert', 'Robert', 'Nguyen', '+14135550178', 'rnguyen@example.com', 'sms', [], 60 * 26, 0, [['inbound', 'sms', 'Thanks again for fixing the flashing, looks great.', 60 * 26]]],
    ['c_maria', 'Maria', 'Lopez', '+14135550191', 'maria.lopez@example.com', 'form', ['roof repair'], 60 * 50, 0, [
      ['inbound', 'activity', 'Submitted the website form', 60 * 51],
      ['outbound', 'sms', 'Hi Maria, thanks for reaching out to Summit Ridge Roofing! We got your request and will be in touch shortly.', 60 * 50, 'automation'],
    ]],
    ['c_kevin', 'Kevin', 'Walsh', '+14135550104', 'kwalsh@example.com', 'call', [], 60 * 75, 0, [['inbound', 'call', '', 60 * 75, null, 'answered']]],
    ['c_emily', 'Emily', 'Park', '+14135550135', 'emily.park@example.com', 'form', ['gutters'], 60 * 99, 0, [['inbound', 'activity', 'Submitted the website form', 60 * 99]]],
    ['c_tom', 'Tom', 'Hughes', '+14135550159', 'tom.hughes@example.com', 'manual', [], 60 * 140, 0, []],
    ['c_dana', 'Dana', 'Reyes', '+14135550112', 'dana.reyes@example.com', 'chat', [], 60 * 170, 0, [['inbound', 'sms', 'Can you send me a picture of the shingle colors?', 60 * 170]]],
  ]
  let n = 0
  for (const [id, first, last, phone, email, source, tags, minsAgo, unread, msgs] of contacts) {
    const lastSms = msgs.filter((m) => m[1] === 'sms').at(-1)
    const lastAny = msgs.at(-1)
    const preview = lastSms ? lastSms[2] : lastAny ? (lastAny[1] === 'call' ? 'Call' : lastAny[2]) : null
    await q(
      `INSERT INTO "HlContact" (id, "accountId", "firstName", "lastName", phone, email, tags, source, "smsConsent", "smsConsentAt", "lastMessageAt", "lastMessage", unread, "createdAt", "updatedAt")
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10,$11,$12,$9,now())`,
      [id, A, first, last, phone, email, tags, source, ago(minsAgo + 30), msgs.length ? ago(minsAgo) : null, preview, unread],
    )
    for (const [direction, channel, body, mAgo, by = null, callStatus] of msgs) {
      const status = channel === 'call' ? callStatus : channel === 'activity' ? 'logged' : direction === 'inbound' ? 'received' : 'delivered'
      await q(
        `INSERT INTO "HlMessage" (id, "accountId", "contactId", direction, channel, body, status, "from", "to", by, "createdAt", "updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,now())`,
        [`msg_demo_${++n}`, A, id, direction, channel, body, status, direction === 'inbound' ? phone : '+16175550142', direction === 'inbound' ? '+16175550142' : phone, by, ago(mAgo)],
      )
    }
  }

  const stages = [
    { id: 'st_missed', name: 'Missed Call Lead' },
    { id: 'st_new', name: 'New Lead' },
    { id: 'st_quote', name: 'Quote Given' },
    { id: 'st_booked', name: 'Job Booked' },
    { id: 'st_done', name: 'Job Completed' },
  ]
  await q(`INSERT INTO "HlPipeline" (id, "accountId", name, stages, "updatedAt") VALUES ('pl_demo', $1, 'Jobs', $2, now())`, [A, j(stages)])
  const opps = [
    ['o1', 'c_james', 'st_missed', 'James Carter', 0],
    ['o2', 'c_sarah', 'st_new', 'Sarah Mitchell', 0],
    ['o3', 'c_emily', 'st_new', 'Emily Park', 0],
    ['o4', 'c_linda', 'st_quote', 'Linda Brooks', 14500],
    ['o5', 'c_maria', 'st_quote', 'Maria Lopez', 2200],
    ['o6', 'c_dana', 'st_booked', 'Dana Reyes', 1850],
    ['o7', 'c_robert', 'st_done', 'Robert Nguyen', 950],
  ]
  let pos = 0
  for (const [id, contactId, stageId, name, value] of opps) {
    await q(`INSERT INTO "HlOpportunity" (id, "accountId", "pipelineId", "stageId", "contactId", name, value, status, position, "createdAt", "updatedAt") VALUES ($1,$2,'pl_demo',$3,$4,$5,$6,'open',$7,$8,now())`, [
      `opp_demo_${id}`, A, stageId, contactId, name, value, ++pos, ago(60 * pos * 7),
    ])
  }

  // One calendar, with a few appointments around today.
  const hours = (open, close) => [{ openHour: open, openMinute: 0, closeHour: close, closeMinute: 0 }]
  const settings = {
    calendarType: 'round_robin',
    eventType: 'RoundRobin_OptimizeForAvailability',
    teamMembers: [],
    // Open every day, so the recording can book tomorrow whatever day it runs.
    openHours: [0, 1, 2, 3, 4, 5, 6].map((d) => ({ daysOfTheWeek: [d], hours: hours(7, 19) })),
    availabilities: [],
    slotDuration: 60,
    slotDurationUnit: 'mins',
    slotInterval: 30,
    slotIntervalUnit: 'mins',
  }
  await q(`INSERT INTO "HlCalendar" (id, "accountId", name, description, kind, settings, "updatedAt") VALUES ('cal_demo', $1, 'Free Estimate', 'On-site roof inspection and quote', 'round_robin', $2, now())`, [A, j(settings)])
  const appts = [
    ['ap1', 'c_linda', 'Free estimate: Linda Brooks', 0, 8, 60, '18 Maple St, Springfield, MA'],
    ['ap2', 'c_dana', 'Gutter install: Dana Reyes', 0, 13, 120, '42 Oak Ave, Chicopee, MA'],
    ['ap3', 'c_maria', 'Free estimate: Maria Lopez', 1, 9, 60, '7 Birch Rd, Holyoke, MA'],
    ['ap4', 'c_kevin', 'Roof repair: Kevin Walsh', 2, 13, 180, '120 Elm St, Springfield, MA'],
    ['ap5', 'c_robert', 'Follow-up: Robert Nguyen', -1, 11, 30, null],
  ]
  for (const [id, contactId, title, d, h, len, address] of appts) {
    const start = zoned(DEMO_TIMEZONE, d, h)
    await q(`INSERT INTO "HlAppointment" (id, "accountId", "calendarId", "contactId", title, "startTime", "endTime", status, address, source, "updatedAt") VALUES ($1,$2,'cal_demo',$3,$4,$5,$6,$7,$8,'manual',now())`, [
      `appt_demo_${id}`, A, contactId, title, start, new Date(start.getTime() + len * 60_000), d < 0 ? 'showed' : 'confirmed', address,
    ])
  }
  await q(`INSERT INTO "HlTask" (id, "accountId", "contactId", title, "dueDate", "updatedAt") VALUES ('task_demo_1', $1, 'c_linda', 'Send Linda the shingle samples', $2, now())`, [A, zoned(DEMO_TIMEZONE, 1, 12)])

  // Two Google Business Profile setup pages (/gbp-setup/<token>): one starts from scratch, one claims a Maps listing.
  const tokens = { create: 'demoSetupCreate000000000001', claim: 'demoSetupClaim0000000000001' }
  const pages = [
    ['cl_demo_create', 'Summit Ridge Roofing (demo)', tokens.create, null, {
      businessName: 'Summit Ridge Roofing',
      primaryCategory: 'Roofing contractor',
      extraCategories: 'Gutter cleaning service\nRoofing supply store',
      locationMode: 'service_area',
      serviceAreas: 'Springfield, MA\nChicopee, MA\nHolyoke, MA\nWest Springfield, MA\nLudlow, MA',
      phone: '(617) 555-0142',
      website: 'https://summitridge.example.com',
      hours: 'Mon–Fri 8 AM–6 PM, Sat 8 AM–12 PM',
      services: 'Roof repair\nRoof replacement\nGutter installation\nStorm damage inspections',
      description:
        'Summit Ridge Roofing is a family-owned roofing contractor serving Springfield and the Pioneer Valley. We repair leaks, replace worn-out roofs and install seamless gutters, with free on-site estimates and clean job sites.',
      ownerFirstName: 'Mike',
      ownerEmail: 'mike@summitridge.example.com',
    }],
    ['cl_demo_claim', 'Blue Ox Plumbing (demo)', tokens.claim, {
      at: now.toISOString(),
      query: 'Blue Ox Plumbing',
      error: null,
      v: 2,
      byHand: { by: 'demo seed' },
      candidates: [{ placeId: 'demo-place', name: 'Blue Ox Plumbing', address: '55 Water St, Worcester, MA 01604, USA', phone: '(508) 555-0137', website: null, mapsUrl: 'https://maps.google.com/?cid=1', status: 'OPERATIONAL', matches: ['set by hand'], byHand: true }],
    }, {
      businessName: 'Blue Ox Plumbing',
      primaryCategory: 'Plumber',
      locationMode: 'service_area',
      serviceAreas: 'Worcester, MA\nShrewsbury, MA',
      phone: '(508) 555-0137',
      ownerFirstName: 'Dana',
      ownerEmail: 'dana@blueox.example.com',
    }],
  ]
  for (const [id, name, token, lookup, values] of pages) {
    await q(`INSERT INTO "Client" (id, name, "updatedAt") VALUES ($1,$2,now())`, [id, name])
    const state = { status: 'verifying', values, lookup, profileUrl: null, reviewUrl: null, texts: [], remind: false, history: [], publicToken: token }
    await q(`INSERT INTO "AppSetting" (id, key, value) VALUES (md5($1),$1,$2)`, [`gbp.client.${id}`, j(state)])
    await q(`INSERT INTO "AppSetting" (id, key, value) VALUES (md5($1),$1,$2)`, [`gbp.public.${token}`, id])
  }
  await db.end()

  const cookie = await encode({
    token: { id: 'u_demo_owner', sub: 'u_demo_owner', email: 'mike@summitridge.example.com', role: 'hl_user', name: 'Mike Daniels' },
    secret: authSecret,
    salt: 'authjs.session-token',
    maxAge: 60 * 60 * 24,
  })
  return { cookie, accountId: A, tokens }
}
