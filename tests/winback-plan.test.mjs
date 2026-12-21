import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The win-back rules (src/lib/winback/plan.ts): when the trial-end $297
// charge declines, ONE message (Alex, 2026-12-21) — who we are, what we've done
// for them, $150/month for two months with Stripe's own pay link — goes out
// behind approval, dry-run and kill-switch rails, 9 AM–7 PM Eastern, and never
// once the client pays, cancels, replies or texts STOP.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath) {
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    const path = id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/winback/plan.ts'))

// All in Eastern (UTC−5 in December): 2 AM, 10 AM, 8 PM.
const AT_2AM = Date.parse('2026-12-17T07:00:00Z')
const AT_10AM = Date.parse('2026-12-17T15:00:00Z')
const AT_8PM = Date.parse('2026-12-18T01:00:00Z')

test('the send window is 9 AM to 7 PM Eastern, and overnight messages wait for the morning', () => {
  assert.equal(plan.inSendWindow(AT_10AM), true)
  assert.equal(plan.inSendWindow(AT_2AM), false)
  assert.equal(plan.inSendWindow(AT_8PM), false)
  // Due inside the window: goes at its own time.
  assert.equal(plan.nextSendTime(AT_10AM), AT_10AM)
  // Due at 2 AM: moved to about 9 AM the same morning (5-minute steps).
  const morning = plan.nextSendTime(AT_2AM)
  assert.ok(plan.inSendWindow(morning))
  const hour = Number(new Date(morning).toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }))
  assert.equal(hour, 9)
  assert.ok(morning - AT_2AM < 7.2 * 3600_000)
  // Due at 8 PM: waits for 9 AM the next day.
  const nextDay = plan.nextSendTime(AT_8PM)
  assert.ok(plan.inSendWindow(nextDay))
  assert.ok(nextDay > AT_8PM + 12 * 3600_000 && nextDay < AT_8PM + 14 * 3600_000)
})

test('only the live trial-end conversion invoice qualifies', () => {
  const trialEnd = AT_10AM
  const ok = plan.qualifyTrialConversionFailure({ livemode: true, billingReason: 'subscription_cycle', trialEndMs: trialEnd, periodStartMs: trialEnd, failedAtMs: trialEnd + 60_000 })
  assert.deepEqual(ok, { ok: true })
  assert.equal(plan.qualifyTrialConversionFailure({ livemode: false, billingReason: 'subscription_cycle', trialEndMs: trialEnd, periodStartMs: trialEnd, failedAtMs: trialEnd }).ok, false)
  // A one-off or manually created invoice is not the conversion.
  assert.equal(plan.qualifyTrialConversionFailure({ livemode: true, billingReason: 'manual', trialEndMs: trialEnd, periodStartMs: trialEnd, failedAtMs: trialEnd }).ok, false)
  // No trial: an ordinary renewal failure, Stripe's retries handle it.
  assert.equal(plan.qualifyTrialConversionFailure({ livemode: true, billingReason: 'subscription_cycle', trialEndMs: null, periodStartMs: trialEnd, failedAtMs: trialEnd }).ok, false)
  // A cycle months after the trial ended: a later renewal, not the conversion.
  assert.equal(plan.qualifyTrialConversionFailure({ livemode: true, billingReason: 'subscription_cycle', trialEndMs: trialEnd, periodStartMs: trialEnd + 60 * 86_400_000, failedAtMs: trialEnd + 60 * 86_400_000 }).ok, false)
  // No period on the invoice: the failure time stands in.
  assert.equal(plan.qualifyTrialConversionFailure({ livemode: true, billingReason: 'subscription_cycle', trialEndMs: trialEnd, periodStartMs: null, failedAtMs: trialEnd + 86_400_000 }).ok, true)
  assert.equal(plan.qualifyTrialConversionFailure({ livemode: true, billingReason: 'subscription_cycle', trialEndMs: trialEnd, periodStartMs: null, failedAtMs: trialEnd + 60 * 86_400_000 }).ok, false)
})

// Real titles from the SEO work log (ServiceLedgerEntry kind "seo").
const LOG = [
  { title: 'SEO: pages match the searches customers use', detail: '5 other site files changed · commit 538c3d7' },
  { title: 'SEO: give every service-area page its own sourced local notes', detail: '2 other site files changed' },
  { title: 'SEO perf: shrink oversized images so pages load faster', detail: '5 other site files changed' },
  { title: 'SEO: Added to Bing Webmaster Tools: site verified and sitemap submitted', detail: 'Imported from Google Search Console into Bing Webmaster Tools' },
  { title: 'SEO: link the Google Business Profile and point review buttons at Google', detail: '3 other site files changed' },
  { title: 'SEO round 3: construction debris in Fort Worth, custom home build time', detail: '3 blog posts published: https://a.co/blog/x, https://a.co/blog/y' },
  { title: 'SEO round 2: call before you dig in Texas', detail: '3 blog posts published: https://a.co/blog/z' },
  { title: 'SEO: Arlington demolition permits', detail: '3 blog posts published: https://a.co/blog/w' },
  { title: 'SEO setup: service page content, search titles, schema and cleanup', detail: '45 other site files changed' },
  { title: 'SEO: Sitemap submitted to Google Search Console', detail: 'https://a.co/sitemap.xml (30 pages)' },
  { title: 'SEO 2026-W43', detail: '6 other posts added but not on the live site when logged' },
]

const WORK = { ...plan.EMPTY_WORK, domain: 'acmeroofing.com', ...plan.workFromLog(LOG) }

test('the work log reads into facts: published posts counted, unpublished ones not', () => {
  const w = plan.workFromLog(LOG)
  assert.equal(w.blogPosts, 9)
  assert.equal(w.servicePages, true)
  assert.equal(w.serviceAreaNotes, true)
  assert.equal(w.google, true)
  assert.equal(w.bing, true)
  assert.equal(w.gbpLinked, true)
  assert.equal(w.fasterPages, true)
  const none = plan.workFromLog([])
  assert.equal(none.blogPosts, 0)
  assert.equal(none.google, false)
})

test('the tier: on Google, SEO done, site only, and no site means no message', () => {
  assert.equal(plan.workTier(WORK), 2)
  assert.equal(plan.workTier({ ...WORK, topQueries: ['roof repair'], totalImpressions: 437 }), 1)
  assert.equal(plan.workTier({ ...plan.EMPTY_WORK, domain: 'acmeroofing.com' }), 3)
  assert.equal(plan.workTier({ ...WORK, domain: null }), null)
})

test('one message per client: email when we have one, else a text', () => {
  assert.equal(plan.winbackChannel(true, true), 'email')
  assert.equal(plan.winbackChannel(false, true), 'sms')
  assert.equal(plan.winbackChannel(false, false), null)
  assert.equal(plan.MESSAGE_DELAY_MS, 20 * 60_000)
})

const PAY = 'https://invoice.stripe.com/i/acct_123/live_abc'
const O = { name: 'Maria Lopez', business: 'Acme Roofing', work: WORK, payUrl: PAY, amountDueCents: 29700 }

test('the email says who we are, lists the real work, and makes the $150 offer with Stripe’s own link', () => {
  const m = plan.winbackMessage('email', O)
  assert.equal(m.subject, 'Your website with Lead Genisys')
  assert.ok(m.body.startsWith('Hey Maria,\n\nIt\'s Alex from Lead Genisys. Your trial ended and the $297 payment for Acme Roofing didn\'t go through'))
  for (const line of [
    '- Built your website, acmeroofing.com',
    '- Wrote and published 9 blog posts aimed at searches in your service area',
    '- Rewrote your service pages and the titles Google shows in search results',
    '- Added local details to each of your service-area pages',
    '- Linked your Google Business Profile to the site',
    '- Made your pages load faster',
    '- Submitted your site to Google and Bing so they index it',
  ]) assert.ok(m.body.includes(line), line)
  assert.ok(m.body.includes(`I can do $150/month for the next two months. You can pay here: ${PAY}`))
  assert.ok(m.body.endsWith('Alex\nLead Genisys'))
  // Search Console visibility only when Google really showed it.
  assert.ok(!m.body.includes('already shown'))
  const seen = plan.winbackMessage('email', { ...O, work: { ...WORK, topQueries: ['uneven sidewalk repair', 'decorative concrete dallas tx'], totalImpressions: 437 } })
  assert.ok(seen.body.includes('- Google has already shown your site 437 times in search, for things like "uneven sidewalk repair" and "decorative concrete dallas tx"'))
  // Only what's true: a site with no SEO work lists just the site.
  const bare = plan.winbackMessage('email', { ...O, work: { ...plan.EMPTY_WORK, domain: 'acmeroofing.com' } })
  assert.equal(bare.body.split('\n').filter((l) => l.startsWith('- ')).length, 1)
})

test('the text is one short paragraph with the three biggest things', () => {
  const m = plan.winbackMessage('sms', O)
  assert.equal(m.subject, null)
  assert.equal(m.body, `Hey Maria, it's Alex from Lead Genisys. Your trial ended and the $297 payment for Acme Roofing didn't go through. So far we've built acmeroofing.com, published 9 blog posts for local searches, and submitted it to Google and Bing. I'd hate for you to lose that progress, so if you want to keep going I can do $150/month for the next two months: ${PAY}`)
  assert.ok(!m.body.includes('Reply STOP'))
  assert.ok(plan.winbackMessage('sms', { ...O, smsOptOut: true }).body.endsWith(plan.SMS_OPTOUT_LINE))
  const bare = plan.winbackMessage('sms', { ...O, work: { ...plan.EMPTY_WORK, domain: 'acmeroofing.com' } })
  assert.ok(bare.body.includes("So far we've built acmeroofing.com. I'd hate"))
})

test('no message carries an agency pitch, a date, a call offer, or a link that is not Stripe’s', () => {
  for (const channel of ['sms', 'email']) {
    const body = plan.winbackMessage(channel, O).body
    assert.ok(!/case study|isn't something we offer|searchenginejournal|onrender\.com|hub\//i.test(body), `${channel} pitches`)
    assert.ok(!/\b(call|phone you|hop on)\b/i.test(body), `${channel} offers a call`)
    assert.ok(!/\b20\d\d\b|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.test(body), `${channel} carries a date`)
    assert.deepEqual(body.match(/https?:\/\/\S+/g), [PAY], `${channel} links something else`)
    assert.equal(plan.brokenRender(body), false, `${channel} renders broken`)
  }
  // No pay link: it renders broken and never sends.
  assert.equal(plan.brokenRender(plan.winbackMessage('email', { ...O, payUrl: null }).body), true)
  // $297 − $147 = $150 (a 50% coupon would give $148.50).
  assert.equal(plan.OFFER_AMOUNT_OFF_CENTS, 14700)
  assert.equal(29700 - plan.OFFER_AMOUNT_OFF_CENTS, 15000)
})

test('a broken render never passes: empty tokens, nulls, zero metrics', () => {
  assert.equal(plan.brokenRender('Hey Maria, your site…'), false)
  assert.equal(plan.brokenRender('pay here: [pay link]'), true)
  assert.equal(plan.brokenRender('your site null is live'), true)
  assert.equal(plan.brokenRender('you got 0 impressions'), true)
  assert.equal(plan.brokenRender(''), true)
  assert.equal(plan.brokenRender(null), true)
})

test('STOP words opt out; an ordinary reply is not an opt-out (it still stops the sequence elsewhere)', () => {
  for (const t of ['STOP', 'stop', ' Stop. ', 'UNSUBSCRIBE', 'quit', 'End', 'stop texting me']) assert.equal(plan.isOptOut(t), true, t)
  for (const t of ['ok sounds good', 'who is this?', "don't stop the SEO work", '']) assert.equal(plan.isOptOut(t), false, t)
})

test('the send gate, in order: kill, master switch, stop signals, render, churn, window, dry run, approval, offer', () => {
  const base = {
    killEnv: false,
    killDb: false,
    enabled: true,
    dryRun: false,
    campaignStatus: 'active',
    campaignApproved: true,
    messageApproved: false,
    stopSignal: null,
    clientChurned: false,
    channel: 'sms',
    offerApplied: true,
    renderedBody: 'Hey Maria, it\'s Alex from Lead Genisys.',
    smsSentToday: false,
    now: AT_10AM,
  }
  assert.deepEqual(plan.decideSend(base), { action: 'send' })
  assert.deepEqual(plan.decideSend({ ...base, killEnv: true }), { action: 'block', reason: 'kill_env' })
  assert.deepEqual(plan.decideSend({ ...base, killDb: true }), { action: 'block', reason: 'kill_db' })
  assert.deepEqual(plan.decideSend({ ...base, enabled: false }), { action: 'block', reason: 'disabled' })
  assert.deepEqual(plan.decideSend({ ...base, campaignStatus: 'stopped_paid' }), { action: 'block', reason: 'campaign stopped_paid' })
  assert.deepEqual(plan.decideSend({ ...base, stopSignal: 'replied' }), { action: 'block', reason: 'replied' })
  assert.deepEqual(plan.decideSend({ ...base, renderedBody: 'pay here: [pay link]' }), { action: 'hold', reason: 'broken_render' })
  // A churned client's site redirects to our sign-up page: "we built your site" waits for an Un-churn.
  assert.deepEqual(plan.decideSend({ ...base, clientChurned: true }), { action: 'hold', reason: 'client_churned' })
  assert.deepEqual(plan.decideSend({ ...base, clientChurned: true, dryRun: true }), { action: 'hold', reason: 'client_churned' })
  assert.deepEqual(plan.decideSend({ ...base, now: AT_2AM }), { action: 'defer', reason: 'outside_window' })
  assert.deepEqual(plan.decideSend({ ...base, smsSentToday: true }), { action: 'defer', reason: 'sms_daily_cap' })
  assert.deepEqual(plan.decideSend({ ...base, smsSentToday: true, channel: 'email' }), { action: 'send' })
  // Dry run wins over approval: the payload is logged, nothing sends, approved or not.
  assert.deepEqual(plan.decideSend({ ...base, dryRun: true, campaignApproved: false, offerApplied: false }), { action: 'dry_run' })
  assert.deepEqual(plan.decideSend({ ...base, campaignApproved: false }), { action: 'hold', reason: 'awaiting_approval' })
  assert.deepEqual(plan.decideSend({ ...base, campaignApproved: false, messageApproved: true }), { action: 'send' })
  // The message promises $150/month: it holds until the discount is real in Stripe.
  assert.deepEqual(plan.decideSend({ ...base, offerApplied: false }), { action: 'hold', reason: 'offer_not_applied' })
})
