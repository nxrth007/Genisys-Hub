import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

/** The monthly invoices (src/lib/renewals), $297 and the New Year's special: who gets one and when, what it says, and that it goes once. Real modules, fake database, mail and texts. */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
function loadTs(relPath, stubs = {}, cache = new Map()) {
  const absPath = join(root, relPath)
  if (cache.has(absPath)) return cache.get(absPath).exports
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const real = createRequire(pathToFileURL(absPath))
  const req = (spec) => {
    if (spec in stubs) return stubs[spec]
    if (spec.startsWith('@/')) return loadTs(`src/${spec.slice(2)}.ts`, stubs, cache)
    if (spec.startsWith('.')) return loadTs(join(dirname(relPath), `${spec}.ts`), stubs, cache)
    return real(spec)
  }
  const m = { exports: {} }
  cache.set(absPath, m)
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}
const plan = loadTs('src/lib/renewals/plan.ts')
const mail = loadTs('src/lib/renewals/email.ts')

const OK = { kind: 'trial', decision: null, paid: false, saved: false, sent: false, stripeStatus: 'trialing', stripePaused: false, stripeEnding: false, amountCents: 29700, email: 'ed@x.com', phone: '5125550123', client: { left: false, siteUrl: 'https://x.com' }, whop: [], tagada: [], invoicedTwice: false, flag: null }
const state = (over) => plan.judge({ ...OK, ...over }).state

test('the day is Eastern: the end of the trial, or of the paid month', () => {
  const s = (status, trialEnd, periodEnd) => plan.dueOf({ status, trialEnd, periodEnd, created: null })
  assert.deepEqual(s('trialing', '2026-12-30T21:39:35Z', '2026-12-30T21:39:35Z'), { dueOn: '2026-12-30', kind: 'trial' })
  assert.equal(s('trialing', '2027-01-02T03:00:00Z', null).dueOn, '2027-01-01', '10 PM Eastern is still the day before')
  assert.deepEqual(s('active', '2026-12-24T21:04:29Z', '2027-01-24T21:04:29Z'), { dueOn: '2026-12-24', kind: 'trial' }, 'ended after Stripe closed: never charged')
  assert.deepEqual(s('active', '2026-12-16T20:17:01Z', '2027-01-16T20:17:01Z'), { dueOn: '2027-01-16', kind: 'renewal' }, 'paid before Stripe closed: the next month')
  assert.deepEqual(s('past_due', '2026-12-17T20:17:01Z', '2027-01-17T20:17:01Z'), { dueOn: '2026-12-17', kind: 'trial' }, 'declined')
  assert.equal(s('active', null, null), null)
})

test('nobody who pays elsewhere, left, or has no live site is billed, whatever a person clicked', () => {
  assert.equal(state({}), 'ready')
  for (const decision of [null, 'send']) {
    assert.equal(state({ decision, whop: ['active'] }), 'no')
    assert.equal(state({ decision, tagada: ['trialing'] }), 'no')
    assert.equal(state({ decision, client: null }), 'no')
    assert.equal(state({ decision, client: { left: true, siteUrl: 'https://x.com' } }), 'no')
    assert.equal(state({ decision, client: { left: false, siteUrl: ' ' } }), 'no')
    assert.equal(state({ decision, invoicedTwice: true }), 'no')
    assert.equal(state({ decision, amountCents: 6000 }), 'no')
    assert.equal(state({ decision, amountCents: null }), 'no')
    assert.equal(state({ decision, email: null, phone: null }), 'no')
  }
  assert.equal(state({ whop: ['drafted', 'canceled'] }), 'ready', 'an unfinished checkout is nobody paying')
})

test('a person decides about paused, cancelled, declined and unhappy clients', () => {
  for (const over of [{ stripePaused: true }, { stripeEnding: true }, { stripeStatus: 'past_due' }, { stripeStatus: 'canceled' }, { whop: ['past_due'] }, { flag: 'Texted Dec 20: “cancel”' }]) {
    assert.equal(state(over), 'check')
    assert.equal(state({ ...over, decision: 'send' }), 'ready')
    assert.equal(state({ ...over, decision: 'skip' }), 'skipped')
  }
  assert.equal(state({ paid: true, decision: 'skip' }), 'paid')
  assert.equal(state({ sent: true }), 'sent')
})

test('second thoughts are noticed; everyday talk is not', () => {
  for (const s of ['Please cancel my subscription', "I don't want to be charged", 'I want a refund', 'Stop texting me', 'I’m not interested', 'this is a scam', 'dont charge my card', 'I dont want this anymore', 'We don’t need a website', 'I don’t want to continue']) assert.ok(plan.secondThoughts(s), s)
  for (const s of ['Looks great, thank you!', 'I will continue and may update my card', 'What does it charge monthly?', 'Can we add my logo', 'I dont want people to think we focus on one city', "I don't want that to be the main service", null, '']) assert.equal(plan.secondThoughts(s), null, String(s))
})

test('our own email quoted in a reply is not their words, on one line or many', () => {
  const said = (s) => plan.secondThoughts(plan.ownWords(s))
  assert.equal(said('Yes that works On Thu, Nov 27, 2026 at 9:02 AM Alex <a@x.com> wrote: cancel anytime'), null)
  assert.equal(said('Sounds good. Contractor Appointments On Auto Pilot +1 603 If you no longer wish to receive these emails you may unsubscribe'), null)
  assert.ok(said('Please cancel. On Thu, Nov 27, 2026 Alex <a@x.com> wrote: hello'))
  assert.ok(said('On Monday I will cancel this'))
})

test('only searches about their own work and towns are shown', () => {
  const pairs = [
    ['fence repair casa grande', '/services/fence-repair', 1, 20, 6],
    ['fence repair casa grande', '/service-areas/casa-grande', 0, 20, 8],
    ['bobs fencing casa grande', '/services/fence-repair', 0, 50, 5],
    ['casa grande fence permit', '/blog/casa-grande-fence-permit', 0, 90, 4],
    ['fence installation', '/services/fence-installation', 0, 9, 14],
    ['fence staining', '/services/fence-staining', 0, 2, 3],
    ['casa grande fence', '/service-areas/casa-grande', 0, 30, 41],
  ]
  const got = plan.goodSearches(pairs)
  assert.deepEqual(got.map((s) => s.query), ['fence repair casa grande', 'fence installation'])
  assert.equal(got[0].position, 7)
  assert.equal(plan.spot(7), 'Page 1, spot 7')
  assert.equal(plan.spot(14), 'Page 2')
  assert.equal(plan.topSearches(got).length, 2)
  assert.deepEqual(plan.topSearches(got.slice(0, 1)), [])
  assert.match(plan.gamePlan({ searches: [], pages: { total: 0, indexed: null }, gbpLinked: true }, got.slice(0, 1))[0].title, /more searches/)
})

const log = (title, detail = null, on = '2026-12-10T15:00:00Z') => ({ title, detail, occurredAt: on })
const LOG = [
  log('SEO: Fuller handyman page for Casa Grande and the East Valley', null, '2026-12-23T15:00:00Z'),
  log('SEO: every guide links to four more guides', null, '2026-12-22T15:00:00Z'),
  log('SEO: add Devine, Lytle, Castroville and Hondo service-area pages', null, '2026-12-21T15:00:00Z'),
  log('SEO: new blog posts - fence rules', '2 blog posts published: https://x.com/blog/a, https://x.com/blog/b · 1 other site file changed · commit 1 https://github.com/a/b/commit/1', '2026-12-21T16:00:00Z'),
  log('SEO: pages match the searches customers use', null, '2026-12-19T15:00:00Z'),
  log('SEO: give every service-area page its own sourced local notes', null, '2026-12-19T15:00:00Z'),
  log('SEO perf: shrink oversized images so pages load faster', null, '2026-12-17T15:00:00Z'),
  log('SEO: Added to Bing Webmaster Tools: site verified and sitemap submitted'),
  log('SEO: link the Google Business Profile and point review buttons at Google'),
  log('SEO: something only a developer would follow'),
]

test('the work log reads in plain words, each kind of work once, nothing unknown', () => {
  assert.deepEqual(plan.workLines(LOG).map((w) => w.text), [
    'Rewrote your service pages with more detail',
    'Linked your pages together so Google can find every one',
    'Added new town pages: Devine, Lytle, Castroville and Hondo',
    'Matched your page titles and wording to what customers type into Google',
    'Wrote real local details into your town pages',
    'Made your pages load faster',
    'Added your site to Bing and sent it your list of pages',
    'Linked your Google Business Profile to your site',
  ])
  assert.deepEqual(plan.articleLinks(LOG).map((a) => a.url), ['https://x.com/blog/a', 'https://x.com/blog/b'])
  assert.equal(plan.headline('<title>x</title><h1 class="a">Who pays for a <b>fence</b>, you &amp; me?</h1>'), 'Who pays for a fence, you & me?')
  assert.equal(plan.headline('<h1>Page not found</h1>'), null)
})

test('weak Google numbers stay out, and a name nobody typed is never used', () => {
  const s = (impressions, clicks, prior) => plan.googleNumbers({ totals: { impressions, clicks }, prior: { impressions: prior }, range: { end: '2026-12-25' } })
  assert.equal(s(99, 9, 0), null)
  assert.deepEqual(s(738, 1, 0), { shown: 738, before: null, clicks: 0, to: '2026-12-25' })
  assert.equal(s(738, 8, 20).before, 20)
  assert.equal(s(738, 8, 900).before, null, 'a drop is not dressed up')
  assert.equal(plan.businessName(['Don’t have one', 'No', 'Ben Hall'], 'x.com'), 'Ben Hall')
  assert.equal(plan.businessName([null, 'Don’t know'], 'x.com'), 'x.com')
})

const report = (over = {}) => {
  const base = { searches: [{ query: 'fence repair casa grande', position: 7, impressions: 40, clicks: 1 }], pages: { total: 47, indexed: 40 }, gbpLinked: false }
  return { v: 1, business: 'Eddie Do LLC', firstName: 'Edward', site: { href: 'https://x.com', host: 'x.com' }, google: { shown: 738, before: 20, clicks: 8, to: '2026-12-25' }, ...base, articles: [{ title: 'Fence <rules> in Casa Grande', url: 'https://x.com/blog/a', on: '2026-12-21' }], work: plan.workLines(LOG), customers: { count: 2, latest: [{ name: 'Ann', how: 'Called', on: 'Dec 20' }] }, next: plan.gamePlan(base, base.searches), ...over }
}
const invoice = (over = {}) => ({ report: report(), dueOn: '2026-12-27', kind: 'trial', today: '2026-12-28', special: false, pageUrl: 'https://os.example/invoice/t', payUrl: 'https://os.example/invoice/t/pay', ...over })

test('the text carries their numbers, the price, the link and STOP, in plain characters', () => {
  assert.equal(
    plan.invoiceText(invoice()),
    "Hi Edward, it's Alex with Lead Genisys. Your 30-day trial for Eddie Do LLC ended on December 27. So far: 2 customers reached out, you showed up on Google 738 times in the last 4 weeks and your site has 47 pages and 1 article live.\n\nHere's everything we've done, our plan for next month, and your $297 invoice to keep it going: https://os.example/invoice/t\n\nIt's monthly, cancel anytime. Questions? Just reply. Reply STOP to opt out.",
  )
  assert.match(plan.invoiceText(invoice({ today: '2026-12-27' })), /ends today/)
  const bare = plan.invoiceText(invoice({ report: report({ google: null, customers: { count: 0, latest: [] }, articles: [], pages: { total: 0, indexed: null }, firstName: '' }) }))
  assert.match(bare, /^Hi there, .*x\.com is live\./)
  assert.doesNotMatch(bare, /\b0\b/)
})

test('the email says what we did, what is next and how to pay and cancel; nothing from a site can break it', () => {
  const { subject, body } = mail.invoiceEmail(invoice())
  assert.equal(subject, 'Eddie Do LLC: what we’ve done so far, and your $297 invoice')
  for (const s of ['$297.00', '738', 'up from 20', 'Added new town pages: Devine', 'fence repair casa grande', 'Our plan for the next month', 'Google has 40 of your 47 pages', 'cancel anytime', 'https://os.example/invoice/t/pay', 'Fence &lt;rules&gt;']) assert.ok(body.includes(s), s)
  assert.ok(!body.includes('<rules>'))
  assert.ok(body.startsWith('<!DOCTYPE'), 'sendEmail takes it as HTML')
  assert.ok(body.split('\n').every((l) => Buffer.byteLength(l) < 950), 'no line too long for mail')
  assert.ok(!mail.broken(body) && mail.broken('Hi undefined') && mail.broken(' '))
  const bare = mail.invoiceEmail(invoice({ report: report({ google: null, searches: [], customers: { count: 0, latest: [] }, articles: [], work: [], pages: { total: 0, indexed: null } }) })).body
  assert.doesNotMatch(bare, /Your numbers so far|Searches you|SEO work we/)
  assert.doesNotMatch(body + bare, /guarantee|\bfree\b|rank #1/i)
})

test('Pay opens the $297 plan with their email in it', () => {
  assert.equal(plan.whopCheckout(plan.RENEWAL_PLAN, 'a+b@x.com'), 'https://whop.com/checkout/plan_tiY8yK8cfk0SG?email=a%2Bb%40x.com')
})

// --- Sending ----------------------------------------------------------------------------------

const NOW = Date.parse('2026-12-28T18:00:00Z') // 1 PM Eastern
function hub(over = {}) {
  const out = { mail: [], sms: [], team: [], ledger: [], sweeps: 0 }
  const row = { id: 'r1', subscriptionId: 'sub_1', clientId: 'c1', client: { id: 'c1', name: 'Eddie Do LLC', siteUrl: 'https://x.com', lifecycle: 'onboarding', archivedAt: null, contactPhone: null, contactName: 'Edward' }, token: 't'.repeat(24), name: 'Edward', email: 'ed@x.com', phone: '(512) 555-0123', amountCents: 29700, dueOn: '2026-12-27', kind: 'trial', stripeStatus: 'active', stripePaused: false, stripeEnding: false, decision: null, decidedAt: null, flag: null, checkedAt: null, report: null, sendingAt: null, paidAt: null, whopMembershipId: null, emailSentAt: null, smsSentAt: null, offerCents: null, cardSavedAt: null, chaseStep: 0, chaseAt: null, payBy: null, chaseHold: null, chaseClearedAt: null, chaseError: null, ...over.row }
  const world = { row, settings: new Map(Object.entries(over.settings ?? {})), whop: over.whop ?? [], texts: over.texts ?? [], mails: over.mails ?? [], googleAt: over.googleAt ?? new Date(NOW - 3600e3).toISOString(), mailFails: false, smsFails: false, whopDown: false, stripe: over.stripe ?? null }
  const matches = (w) => Object.entries(w).every(([k, v]) => (k === 'OR' ? v.some(matches) : k === 'client' ? false : k === 'whopMembershipId' && !v ? !world.row[k] : v && typeof v === 'object' && 'not' in v ? world.row[k] !== v.not : v && typeof v === 'object' && 'equals' in v ? world.row[k]?.toLowerCase() === v.equals.toLowerCase() : v && typeof v === 'object' && !(v instanceof Date) ? true : world.row[k] === v))
  const prisma = {
    renewalInvoice: {
      findUnique: async ({ where }) => (matches(where) ? { ...world.row } : null),
      findFirst: async ({ where }) => (matches(where) ? { ...world.row } : null),
      findMany: async ({ where } = {}) => (!where || matches(where) ? [{ ...world.row }] : []),
      update: async ({ data }) => ({ ...Object.assign(world.row, data) }),
      updateMany: async ({ where, data }) => (matches(where) ? (Object.assign(world.row, data), { count: 1 }) : { count: 0 }),
      create: async ({ data }) => void ((world.created = data), (world.creates = (world.creates ?? 0) + 1)),
    },
    appSetting: { findMany: async ({ where }) => [...world.settings].filter(([k]) => k.startsWith(where.key.startsWith)).map(([key, value]) => ({ key, value })), findUnique: async ({ where }) => (world.settings.has(where.key) ? { key: where.key, value: world.settings.get(where.key) } : null), upsert: async ({ where, update }) => void world.settings.set(where.key, update.value) },
    email: { findMany: async () => world.mails },
    client: { findUnique: async () => ({ id: 'c1' }) },
  }
  const stubs = {
    '@/lib/prisma': { prisma },
    '@/lib/hub-alerts': { hubLink: (p) => `https://os.example${p}` },
    '@/lib/gmail': { sendEmail: async (m) => { if (world.mailFails) throw new Error('Gmail said no'); out.mail.push(m); return { id: 'm1' } } },
    '@/lib/ghl': { findContactByPhone: async (_v, _p, o) => { if (world.ghlDown && o?.orThrow) throw new Error('GHL 503'); return world.ghlDown ? null : { id: 'k' } }, getConversations: async () => ({ conversations: [{ id: 'v' }] }), getConversationMessages: async () => ({ messages: { messages: world.texts.map(([body, at]) => ({ direction: 'inbound', body, dateAdded: at })) } }) },
    '@/lib/stripe-signup-alerts': { textFromTeamLine: async (m) => (world.smsFails ? { sent: false, why: 'GHL refused it' } : (out.sms.push(m), { sent: true, contactId: 'k' })) },
    '@/lib/team-sms': { textTeam: async (m) => (out.team.push(m), []), textTeamThrottled: async (_k, _e, m) => (out.team.push(m), []) },
    '@/lib/disputes/ledger': { writeLedger: async (rows) => (out.ledger.push(...rows), rows.length) },
    '@/lib/seo/portfolio': { startSweep: async () => void out.sweeps++ },
    '@/lib/whop-signup': { whopMemberships: async () => { if (world.whopDown) throw new Error('Whop returned 502'); return world.whop } },
    '@/lib/whop': { createWhopPrepaidPlan: async (o) => { if (world.planFails) throw new Error('Whop returned 403.'); (world.plans ??= []).push(o); return `plan_${o.days}` } },
    '@/lib/tagada-signup': { tagadaMembers: async () => [] },
    '@/lib/stripe-billing': { clientsForBilling: async () => over.clients ?? [{ id: 'c1', emails: ['ed@x.com', 'office@x.com'], archived: false, lifecycle: 'onboarding', people: ['Edward'] }], clientSubscriptionsView: async () => world.stripe ?? { error: 'Stripe answered 401', rows: [] } },
    './report': { buildReport: async () => ({ ok: true, report: report(), siteId: 's1', googleAt: world.googleAt }) },
  }
  const cache = new Map()
  return { ...out, out, world, send: loadTs('src/lib/renewals/send.ts', stubs, cache), store: loadTs('src/lib/renewals/store.ts', stubs, cache), page: loadTs('src/lib/renewals/page.ts', stubs, cache), paid: loadTs('src/lib/renewals/paid.ts', stubs, cache), chase: loadTs('src/lib/renewals/chase.ts', stubs, cache) }
}
const live = async (fn) => {
  const was = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try { return await fn() } finally { process.env.NODE_ENV = was }
}
const ON = { 'renewals.on': '2026-12-28T17:00:00Z' }

test('off means off: nothing goes to a client', async () => {
  const h = hub()
  await live(() => h.send.maybeSendRenewalInvoices(NOW))
  assert.equal(h.mail.length + h.sms.length, 0)
})

test('on: one email and one text, once, even when it runs again or Stripe has gone dark', async () => {
  const h = hub({ settings: ON })
  assert.deepEqual(await live(() => h.send.maybeSendRenewalInvoices(NOW)), { sent: 1, held: 0 })
  assert.equal(h.mail[0].to, 'ed@x.com')
  assert.equal(h.sms[0].to, '+15125550123')
  assert.equal(h.ledger[0].kind, 'invoice')
  await live(() => h.send.maybeSendRenewalInvoices(NOW + 6 * 60_000))
  await h.send.sendInvoice('r1', await h.store.payingElsewhere(), NOW)
  assert.deepEqual([h.mail.length, h.sms.length], [1, 1])
})

test('not at night, not before the day, not when Whop can’t be asked', async () => {
  for (const [now, over, down] of [[Date.parse('2026-12-29T03:00:00Z'), {}, false], [NOW, { row: { dueOn: '2026-12-29' } }, false], [NOW, {}, true]]) {
    const h = hub({ settings: ON, ...over })
    h.world.whopDown = down
    await live(() => h.send.maybeSendRenewalInvoices(now)).catch(() => null)
    assert.equal(h.mail.length + h.sms.length, 0)
  }
})

test('paying on Whop under any of their emails stops it', async () => {
  const h = hub({ settings: ON, whop: [{ id: 'mem_1', email: 'office@x.com', status: 'active', planId: 'plan_other' }] })
  await live(() => h.send.maybeSendRenewalInvoices(NOW))
  assert.equal(h.mail.length, 0)
})

test('a “cancel” they wrote holds it until a person says send, and a newer one holds it again', async () => {
  const texts = [['Please cancel', '2026-12-20T15:00:00Z']]
  const h = hub({ texts })
  const go = async () => h.send.sendInvoice('r1', await h.store.payingElsewhere(), NOW)
  assert.match((await go()).why, /Texted Dec 20: “Please cancel”/)
  Object.assign(h.world.row, { decision: 'send', decidedAt: new Date('2026-12-21T15:00:00Z') })
  h.world.texts.unshift(['I said cancel it', '2026-12-27T15:00:00Z'])
  assert.equal((await go()).ok, false)
  Object.assign(h.world.row, { decision: 'send', decidedAt: new Date('2026-12-28T15:00:00Z') })
  assert.equal((await go()).ok, true)
})

test('our own words quoted under a reply don’t count as theirs', async () => {
  const h = hub({ mails: [{ subject: 'Re', bodyText: 'Thanks, looks good!\n\nOn Mon, Dec 21, Alex wrote:\n> cancel anytime', snippet: '', date: new Date('2026-12-21T15:00:00Z') }] })
  assert.equal((await h.send.sendInvoice('r1', await h.store.payingElsewhere(), NOW)).ok, true)
})

test('when their messages can’t be read, it waits', async () => {
  const h = hub()
  h.world.ghlDown = true
  const r = await h.send.sendInvoice('r1', await h.store.payingElsewhere(), NOW)
  assert.equal(r.ok, false)
  assert.equal(r.wait, true)
  assert.equal(h.mail.length + h.sms.length, 0)
})

test('STOP means no text; the email still waits for a person', async () => {
  const h = hub({ settings: { 'winback.optout:+15125550123': 'x' } })
  const r = await h.send.sendInvoice('r1', await h.store.payingElsewhere(), NOW)
  assert.deepEqual(r, { ok: true, email: true, text: false })
  const stop = hub({ texts: [['STOP', '2026-12-20T15:00:00Z']] })
  assert.equal((await stop.send.sendInvoice('r1', await stop.store.payingElsewhere(), NOW)).ok, false)
})

test('old Google numbers are read again first', async () => {
  const h = hub({ googleAt: '2026-12-20T00:00:00Z' })
  const e = await h.store.payingElsewhere()
  assert.equal((await h.send.sendInvoice('r1', e, NOW)).wait, true)
  assert.equal(h.out.sweeps, 1)
  assert.equal(h.mail.length, 0)
  h.world.googleAt = new Date(NOW).toISOString()
  assert.equal((await h.send.sendInvoice('r1', e, NOW + 300_000)).ok, true)
})

test('when both fail the team hears, and only then may it go again', async () => {
  const h = hub()
  h.world.mailFails = h.world.smsFails = true
  const e = await h.store.payingElsewhere()
  assert.deepEqual(await h.send.sendInvoice('r1', e, NOW), { ok: true, email: false, text: false })
  assert.match(h.team[0], /neither the email nor the text/)
  assert.equal(h.ledger.length, 0)
})

test('a payment is matched by any of their emails, told once, and never invoiced after', async () => {
  const h = hub({ whop: [{ id: 'mem_9', email: 'ed@x.com', name: null, status: 'active', planId: plan.RENEWAL_PLAN }] })
  assert.equal(await h.paid.catchRenewalPayments(), 1)
  assert.equal(await h.paid.renewalPaid({ membershipId: 'mem_9', email: 'ed@x.com', name: null }), false)
  assert.equal(h.team.length, 1)
  assert.match(h.team[0], /Eddie Do LLC paid their \$297 invoice on Whop\. It covers 3 months, then it renews there at \$297 a month\./)
  assert.equal(h.store.standing({ ...h.world.row }, [], await h.store.payingElsewhere()).state, 'paid')
})

test('the dates are kept when Stripe goes dark, and a sent invoice keeps its date', async () => {
  const h = hub()
  assert.match(await h.store.syncRenewals(), /401/)
  assert.equal(h.world.row.dueOn, '2026-12-27')
  const sub = { id: 'sub_1', livemode: true, status: 'trialing', trialEnd: '2027-01-09T20:00:00Z', periodEnd: null, created: null, currency: 'usd', interval: 'month', intervalCount: 1, amountCents: 29700, customerId: 'cus_1', name: 'Edward', email: 'ED@x.com', phone: null, collectionPaused: false, cancelAtPeriodEnd: false, client: { id: 'c1' } }
  h.world.stripe = { error: null, rows: [sub, { ...sub, id: 'sub_2', client: null }, { ...sub, id: 'sub_3', status: 'canceled' }, { ...sub, id: 'sub_4', livemode: false }] }
  assert.equal(await h.store.syncRenewals(), null)
  assert.equal(h.world.row.dueOn, '2027-01-09')
  assert.equal(h.world.created.subscriptionId, 'sub_2')
  h.world.row.sendingAt = new Date(NOW)
  h.world.stripe.rows = [{ ...sub, trialEnd: '2027-02-01T20:00:00Z' }]
  await h.store.syncRenewals()
  assert.equal(h.world.row.dueOn, '2027-01-09')
})

// --- The New Year's special: $297 covers 3 months (Alex, 2026-12-28) ---------------------------------

const EARLY = { special: true, dueOn: '2027-01-14', today: '2026-12-29' }

test('the special: what they pay today, what it covers, and what comes after are said every time', () => {
  const now = plan.invoiceText(invoice({ special: true }))
  for (const s of ['ended on December 27', 'site is still up', 'the card you gave us at sign-up didn\'t carry over', 'pay $297 and you\'re covered for 3 months', 'After that it\'s $297 a month until you cancel', 'Reply STOP']) assert.ok(now.includes(s), s)
  assert.doesNotMatch(now, /[^\x20-\x7E\n]/)
  assert.deepEqual(plan.invoiceLines(true).map((l) => l[1]), ['$891.00', '-$594.00', '$297.00'])
  assert.match(plan.whyPayHere(invoice(EARLY)), /start when your 30 days end on January 14/)
  assert.doesNotMatch(plan.whyPayHere(invoice({ special: true })), /They start/)
  const lapsed = invoice({ special: true, kind: 'lapsed', dueOn: '2027-01-14', today: '2026-12-29' })
  assert.match(plan.invoiceText(lapsed), /last payment for Eddie Do LLC didn't go through, but your site is still up/)
  assert.doesNotMatch(plan.invoiceText(lapsed), /trial|sign-up/)
  assert.match(plan.whyPayHere(lapsed), /After that it’s \$297 a month until you cancel\. This takes the place of your old \$297 plan/)
})

test('the special’s email sells it without a promise, and only claims the parts of Genisys OS that work', () => {
  const os = { number: '(855) 609-0482', missed: true, replies: false, waiting: false, login: false }
  const { subject, body } = mail.invoiceEmail(invoice({ special: true, report: report({ os }) }))
  assert.equal(subject, 'Eddie Do LLC: your results so far, and 3 months for the price of 1')
  for (const s of ['-$594.00', '$891.00', 'Total today', 'Pay $297 for 3 months', 'After that it’s $297 a month until you cancel', '(855) 609-0482', 'gets a text back right away', 'can take several months', 'your site comes down', 'It’s $297 for 3 months, then $297 a month, and you can cancel anytime']) assert.ok(body.includes(s), s)
  assert.ok(!body.includes('starts a chat'), 'their form isn’t connected')
  assert.doesNotMatch(body, /guarantee|\bfree\b|rank #1|Stripe|\$200/i)
  assert.ok(body.split('\n').every((l) => Buffer.byteLength(l) < 950))
  assert.doesNotMatch(mail.invoiceEmail(invoice({ special: true, report: report({ os: null }) })).body, /Genisys OS app does/)
})

test('the four sent before it keep the plain $297 plan; everyone after gets the special', async () => {
  assert.equal(plan.isSpecial({ offerCents: null, sendingAt: new Date(NOW) }), false)
  const h = hub()
  assert.equal((await h.send.sendInvoice('r1', await h.store.payingElsewhere(), NOW)).ok, true)
  assert.equal(plan.isSpecial(h.world.row), true)
  assert.deepEqual([h.world.plans[0].days, h.world.plans[0].cents], [90, 29_700])
  assert.match(await h.page.payLinkFor('t'.repeat(24)), /plan_/)
  const first = hub({ row: { sendingAt: new Date(NOW), report: report() } })
  assert.match(await first.page.payLinkFor('t'.repeat(24)), new RegExp(plan.RENEWAL_PLAN))
})

test('a plain invoice goes again once as the special, says it replaces the first, and its link never breaks', async () => {
  const h = hub({ settings: ON, row: { sendingAt: new Date(NOW - 86_400_000), emailSentAt: new Date(NOW - 86_400_000), smsSentAt: new Date(NOW - 86_400_000), report: report() } })
  const token = 't'.repeat(24)
  assert.equal(await h.send.offerSpecial('r1'), null)
  const page = await h.page.invoicePage(token)
  assert.deepEqual([page.draft, page.words.per], [false, 'for 3 months'])
  await live(() => h.send.maybeSendRenewalInvoices(NOW))
  await live(() => h.send.maybeSendRenewalInvoices(NOW + 6 * 60_000))
  assert.deepEqual([h.mail.length, h.sms.length], [1, 1])
  assert.equal(h.mail[0].subject, 'Eddie Do LLC: your $297 now covers 3 months')
  assert.match(h.mail[0].body, /use this one instead/)
  assert.match(h.sms[0].message, /I recently sent you a \$297 invoice for 1 month\. .*use this one instead/)
  assert.ok(await h.send.offerSpecial('r1'), 'only once')
  assert.equal((await h.page.invoicePage(token)).draft, false)
})

test('someone in their 3 paid months counts as paid, though Whop calls it a trial', async () => {
  const h = hub({ settings: { 'renewals.plan:special:90': 'plan_x' }, row: { sendingAt: new Date(NOW), offerCents: 29_700, kind: 'lapsed' }, whop: [{ id: 'mem_7', email: 'ed@x.com', name: null, status: 'trialing', planId: 'plan_x' }] })
  assert.equal(await h.paid.catchRenewalPayments(), 1)
  assert.ok(h.world.row.paidAt)
  assert.match(h.team[0], /Cancel their old \$297 plan on Whop/)
  assert.equal(await h.paid.catchRenewalPayments(), 0)
})

test('early: off waits for their day, on writes to them now and the 3 months start that day', async () => {
  const row = { dueOn: '2027-01-14', stripeStatus: 'trialing' }
  const off = hub({ settings: ON, row })
  await live(() => off.send.maybeSendRenewalInvoices(NOW))
  assert.equal(off.mail.length, 0)
  const on = hub({ settings: { ...ON, 'renewals.early': 'on' }, row })
  await live(() => on.send.maybeSendRenewalInvoices(NOW))
  assert.equal(on.mail.length, 1)
  assert.equal(on.world.plans[0].days, 107, 'the 17 days they have left, then the 3 months')
})

test('a cut-off date: due by then goes out, due after it waits even once its day has come', async () => {
  const limit = (d) => ({ ...ON, 'renewals.early': 'on', 'renewals.through': d })
  const after = hub({ settings: limit('2026-12-26'), row: { dueOn: '2026-12-27' } })
  await live(() => after.send.maybeSendRenewalInvoices(NOW))
  assert.equal(after.mail.length + after.sms.length, 0)
  const by = hub({ settings: limit('2026-12-27'), row: { dueOn: '2026-12-27' } })
  await live(() => by.send.maybeSendRenewalInvoices(NOW))
  assert.equal(by.mail.length, 1)
})

test('no checkout, no message', async () => {
  const h = hub()
  h.world.planFails = true
  const r = await h.send.sendInvoice('r1', await h.store.payingElsewhere(), NOW)
  assert.deepEqual([r.ok, r.wait, h.mail.length + h.sms.length], [false, true, 0])
})

test('a saved card is told once, stops the pay button and any invoice, then counts as paid when it is charged', async () => {
  const settings = { 'renewals.plan:special:107': 'plan_x' }
  const member = { id: 'mem_5', email: 'ed@x.com', name: null, status: 'scheduled', planId: 'plan_x' }
  const h = hub({ settings, row: { dueOn: '2027-01-14', report: report(), sendingAt: new Date(NOW), offerCents: 29_700 }, whop: [member] })
  assert.ok(await h.page.payLinkFor('t'.repeat(24)))
  assert.equal(await h.paid.catchRenewalPayments(), 1)
  assert.equal(await h.paid.catchRenewalPayments(), 0)
  assert.equal(h.team.length, 1)
  assert.match(h.team[0], /saved a card on Whop\. \$297 a month, first charge January 14/)
  assert.equal(await h.page.payLinkFor('t'.repeat(24)), null)
  assert.equal(h.store.standing({ ...h.world.row }, [], await h.store.payingElsewhere()).state, 'saved')
  member.status = 'past_due'
  assert.equal(await h.paid.catchRenewalPayments(), 0)
  assert.match(h.team[1], /declined on Whop/)
  assert.equal(h.world.row.paidAt, null, 'a declined first charge is not a payment')
  member.status = 'active'
  assert.equal(await h.paid.catchRenewalPayments(), 1)
  assert.ok(h.world.row.paidAt)
})

test('a client whose Whop payment failed is added once; one who pays, left, or is already listed is not', async () => {
  const client = (id, over = {}) => ({ id, emails: [`${id}@x.com`], archived: false, lifecycle: 'active', people: ['Pat Lee'], ...over })
  const owed = (id) => ({ id: `mem_${id}`, email: `${id}@x.com`, name: null, phone: null, status: 'past_due', planId: 'plan_old' })
  const h = hub({ clients: [client('c1'), client('c2'), client('c3', { lifecycle: 'churned' }), client('c4')], whop: [owed('c1'), owed('c2'), owed('c3'), owed('c4'), { ...owed('c4'), id: 'mem_ok', status: 'active' }] })
  assert.equal(await h.store.addLapsed(NOW), 1)
  assert.deepEqual([h.world.created.clientId, h.world.created.kind, h.world.created.subscriptionId], ['c2', 'lapsed', 'whop:mem_c2'])
  assert.equal(state({ kind: 'lapsed', whop: ['past_due'] }), 'ready')
  assert.equal(state({ kind: 'lapsed', whop: ['past_due', 'scheduled'] }), 'no')
})

// --- Follow-ups on an unpaid invoice (Ethan, 2026-12-29) ------------------------------------------------

const chase = loadTs('src/lib/renewals/chase-plan.ts')
const at = (s) => Date.parse(s)
const SENT = { sendingAt: new Date('2026-12-29T16:09:00Z'), emailSentAt: new Date('2026-12-29T16:09:00Z'), smsSentAt: new Date('2026-12-29T16:09:00Z'), offerCents: 29_700, report: report() }
const CHASE = { 'renewals.chase': 'on' }
const DAY2 = at('2026-12-30T16:05:00Z') // 11:05 AM Eastern
const turn = (h, now) => live(() => h.chase.maybeChaseInvoices(now))

test('two the next day, the last notice the day after, then the team hears and nobody is written to again', async () => {
  const h = hub({ settings: CHASE, row: SENT })
  await turn(h, at('2026-12-30T01:00:00Z'))
  await turn(h, at('2026-12-30T15:55:00Z'))
  assert.equal(h.sms.length + h.mail.length, 0, 'not the same night, not before 11 AM')
  await turn(h, DAY2)
  assert.deepEqual([h.sms.length, h.mail.length], [1, 0])
  await turn(h, at('2026-12-30T20:50:00Z'))
  assert.equal(h.mail.length, 0, 'not before 4 PM')
  await turn(h, at('2026-12-30T21:05:00Z'))
  assert.deepEqual([h.sms.length, h.mail.length], [1, 1])
  await turn(h, at('2026-12-31T00:30:00Z'))
  await turn(h, at('2026-12-31T16:05:00Z'))
  assert.deepEqual([h.sms.length, h.mail.length], [2, 2])
  assert.equal(h.world.row.payBy, '2027-01-03')
  assert.match(h.sms[1].message, /paid by Sunday, January 3, we'll cancel your account/)
  assert.match(h.mail[1].subject, /cancelled after January 3/)
  await turn(h, at('2027-01-03T18:00:00Z'))
  assert.equal(h.team.length, 0, 'they have all of the 3rd')
  await turn(h, at('2027-01-04T16:05:00Z'))
  await turn(h, at('2027-01-05T16:05:00Z'))
  assert.equal(h.team.length, 1)
  assert.match(h.team[0], /Eddie Do LLC.*Nothing is cancelled yet/)
  assert.deepEqual([h.sms.length, h.mail.length], [2, 2])
})

test('switched on late, they still come in order with a gap, never bunched', () => {
  const sentAt = new Date('2026-12-29T16:09:00Z')
  assert.equal(chase.chaseDue({ sentAt, step: 0, lastAt: null }, at('2027-01-02T23:30:00Z')), 1)
  const lastAt = new Date('2027-01-02T23:30:00Z')
  assert.equal(chase.chaseDue({ sentAt, step: 1, lastAt }, at('2027-01-02T23:40:00Z')), null)
  assert.equal(chase.chaseDue({ sentAt, step: 1, lastAt }, at('2027-01-03T16:05:00Z')), 2)
  assert.equal(chase.chaseDue({ sentAt, step: 2, lastAt: new Date('2027-01-03T16:05:00Z') }, at('2027-01-03T23:00:00Z')), null)
  assert.equal(chase.chaseDue({ sentAt, step: 2, lastAt: new Date('2027-01-03T16:05:00Z') }, at('2027-01-04T16:05:00Z')), 3)
})

test('off, paid, card saved, paying elsewhere, left, the plain price or a trial still running: no follow-up', async () => {
  for (const [over, settings] of [[{}, {}], [{ paidAt: new Date(NOW) }], [{ cardSavedAt: new Date(NOW) }], [{ offerCents: null }], [{ dueOn: '2027-01-14' }], [{ emailSentAt: null, smsSentAt: null }], [{ client: { id: 'c1', name: 'x', siteUrl: 'https://x.com', lifecycle: 'churned', archivedAt: null, contactPhone: null } }]]) {
    const h = hub({ settings: settings ?? CHASE, row: { ...SENT, ...over } })
    await turn(h, DAY2)
    assert.equal(h.sms.length + h.mail.length, 0, JSON.stringify(over))
  }
  const elsewhere = hub({ settings: CHASE, row: SENT, whop: [{ id: 'm', email: 'office@x.com', status: 'active', planId: 'plan_other' }] })
  await turn(elsewhere, DAY2)
  assert.equal(elsewhere.sms.length, 0)
})

test('any reply holds the rest and tells the team once; carry on starts again from there', async () => {
  const h = hub({ settings: CHASE, row: SENT, texts: [['That one customer was my friend.', '2026-12-29T16:11:00Z'], ['Thanks', '2026-12-20T16:00:00Z']] })
  await turn(h, DAY2)
  await turn(h, DAY2 + 6 * 60_000)
  assert.equal(h.sms.length, 0)
  assert.equal(h.team.length, 1)
  assert.match(h.world.row.chaseHold, /was my friend/)
  assert.match(h.chase.chaseLine(h.world.row, true), /on hold/)
  assert.equal(await h.chase.holdChase('r1', false, null), null)
  h.world.row.chaseClearedAt = new Date(DAY2)
  await turn(h, DAY2 + 12 * 60_000)
  assert.equal(h.sms.length, 1)
  const old = hub({ settings: CHASE, row: SENT, texts: [['Thanks', '2026-12-20T16:00:00Z']] })
  await turn(old, DAY2)
  assert.equal(old.sms.length, 1, 'what they wrote before the invoice is not a reply to it')
})

test('when their messages or Whop can’t be read, it waits', async () => {
  for (const down of ['ghlDown', 'whopDown']) {
    const h = hub({ settings: CHASE, row: SENT })
    h.world[down] = true
    await turn(h, DAY2).catch(() => null)
    assert.equal(h.sms.length, 0)
    assert.equal(h.world.row.chaseStep, 0)
  }
})

test('the follow-ups say the price and what comes after, make no promise and count no leads', () => {
  const o = { report: report(), dueOn: '2026-12-16', kind: 'trial', today: '2026-12-31', payBy: '2027-01-03', pageUrl: 'https://os.example/invoice/t' }
  for (const over of [{}, { report: report({ google: null }) }, { kind: 'lapsed' }, { report: report({ google: null, firstName: '', pages: { total: 0, indexed: null } }) }])
    for (const step of [1, 2, 3]) {
      const m = chase.chaseMessage(step, { ...o, ...over })
      for (const s of [m.text, m.email].filter(Boolean)) {
        assert.match(s, /\$297 a month until you cancel/)
        assert.ok(s.includes(o.pageUrl))
        assert.doesNotMatch(s, /guarantee|\bfree\b|Stripe|reached out|undefined|null/i)
      }
      if (m.text) {
        assert.doesNotMatch(m.text, /[^\x20-\x7E\n]/)
        assert.match(m.text, /Reply STOP/)
      }
    }
})
