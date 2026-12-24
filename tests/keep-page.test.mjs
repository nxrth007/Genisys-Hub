import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// The rules behind a client's private "keep your site" page (src/lib/keep/plan.ts).

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (f) => readFileSync(join(root, f), 'utf8')
const { outputText } = ts.transpileModule(read('src/lib/keep/plan.ts'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
const m = { exports: {} }
new Function('module', 'exports', outputText)(m, m.exports)
const keep = m.exports

const offer = { business: 'Summit Ridge Roofing', amountCents: 29_700, startsOn: '2027-01-04' }
const none = { domain: 'x.com', sitePages: 0, blogPosts: 0, servicePages: false, serviceAreaNotes: false, google: false, bing: false, gbpLinked: false, fasterPages: false, impressions: 0, priorImpressions: null, clicks: 0 }

test('the words above the button say the price, when it starts, that nothing is charged, and how to cancel', () => {
  const t = keep.keepTerms(offer, '2026-12-24').join('\n')
  assert.match(t, /Summit Ridge Roofing pays Lead Genisys LLC \$297 a month/)
  assert.match(t, /free until January 4, 2027/)
  assert.match(t, /doesn’t charge you/)
  assert.match(t, /renews every month until you cancel/)
  assert.match(t, /cancel at any time/)
  assert.match(t, /aren’t refunded/)
})

test('a free month that’s over, or was never set, starts with their first payment', () => {
  for (const o of [{ ...offer, startsOn: null }, offer]) assert.match(keep.startsLine(o, '2027-01-04'), /first payment/)
})

test('a yes keeps the included list and every line of the terms, word for word', () => {
  const t = keep.agreementText(offer, '2026-12-24')
  for (const line of [...keep.KEEP_INCLUDES, ...keep.keepTerms(offer, '2026-12-24')]) assert.ok(t.includes(line), line)
  assert.notEqual(t, keep.agreementText({ ...offer, amountCents: 19_700 }, '2026-12-24'))
})

test('the page leaves out what it has no number for, and never says zero', () => {
  assert.deepEqual(keep.keepFigures(none, 0, false), [])
  assert.deepEqual(keep.keepWork(none), [])
  const all = keep.keepFigures({ ...none, sitePages: 27, blogPosts: 1, impressions: 1240, clicks: 1 }, 3, true)
  assert.deepEqual(all.map((f) => f.figure), ['3', '1,240', '27', '1'])
  assert.match(all[1].text, /1 person clicked/)
  assert.equal(all[3].text, 'article written for your area')
  assert.equal(keep.keepFigures({ ...none, impressions: 12 }, 0, false).length, 0)
})

test('a new page takes the trial’s end and the real monthly price, or the standard price', () => {
  const sub = { status: 'trialing', amountCents: 19_700, currency: 'usd', interval: 'month', intervalCount: 1, trialEnd: '2027-01-05T03:00:00.000Z', periodEnd: null }
  assert.deepEqual(keep.offerFrom(sub), { amountCents: 19_700, startsOn: '2027-01-04' })
  assert.deepEqual(keep.offerFrom({ ...sub, intervalCount: 3, amountCents: 79_700 }), { amountCents: 29_700, startsOn: '2027-01-04' })
  assert.deepEqual(keep.offerFrom({ ...sub, status: 'past_due' }), { amountCents: 19_700, startsOn: null })
  assert.deepEqual(keep.offerFrom(null), { amountCents: 29_700, startsOn: null })
})

test('only clients with a live site and a trial or failed payment get a page made for them', () => {
  const c = { siteUrl: 'https://x.com', archived: false, lifecycle: 'onboarding', billing: 'trialing' }
  assert.equal(keep.wantsKeepPage(c), true)
  assert.equal(keep.wantsKeepPage({ ...c, billing: 'problem' }), true)
  for (const no of [{ siteUrl: ' ' }, { archived: true }, { lifecycle: 'churned' }, { lifecycle: 'denied' }, { billing: 'canceled' }, { billing: 'ending' }, { billing: null }]) assert.equal(keep.wantsKeepPage({ ...c, ...no }), false, JSON.stringify(no))
})

test('names and dates typed by a person are checked', () => {
  assert.equal(keep.readName('  Mike   Daniels '), 'Mike Daniels')
  for (const bad of ['', ' ', '.', 'x', '12', null, 5]) assert.equal(keep.readName(bad), null, String(bad))
  assert.equal(keep.readDay('2027-01-04'), '2027-01-04')
  for (const bad of ['2027-02-31', '01/04/2027', '', null, 5]) assert.equal(keep.readDay(bad), null, String(bad))
})

test('the page is public, keeps to its own token, and never carries a lead’s number, email or message', () => {
  const mw = read('src/middleware.ts')
  assert.match(mw, /'\/keep',/)
  assert.match(mw, /'\/api\/public\/keep',/)
  const pages = read('src/lib/keep/pages.ts')
  const people = pages.slice(pages.indexOf('people: people.slice'), pages.indexOf('export type PublicKeep'))
  assert.ok(people.length > 50 && !/phone|email|about|lastName/.test(people))
  assert.ok(!/publicKeep[\s\S]{0,900}answerIp/.test(pages), 'the public view must not carry the saved IP')
  assert.match(read('src/app/api/clients/keep/route.ts'), /requireStaff/)
})

test('nothing here messages a client or changes anything in Stripe', () => {
  for (const f of ['src/lib/keep/pages.ts', 'src/app/api/clients/keep/route.ts', 'src/app/api/public/keep/[token]/route.ts', 'src/components/clients/keep-pages.tsx']) {
    assert.ok(!/sendSms|sendEmail|sendMessage|stripeWrite|stripe-subscription-actions|cancelSubscription/.test(read(f)), f)
  }
})
