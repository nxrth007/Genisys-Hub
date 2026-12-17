import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The win-back rules (src/lib/winback/plan.ts), 2026-12-17: when the trial-end
// $297 charge declines, three messages — Alex's wording, real SEO proof, the
// $150/month two-month offer — go out behind approval, dry-run and kill-switch
// rails, 9 AM–7 PM Eastern, and stop the moment the client pays, cancels,
// replies or texts STOP.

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

const PROOF = {
  domain: 'acmeroofing.com',
  topQueries: ['roof repair springfield', 'metal roofing cost', 'roofers near me'],
  pagesWithImpressions: 7,
  totalImpressions: 240,
  totalClicks: 5,
  priorImpressions: 120,
  builtPages: 12,
  seoLedgerEntries: 9,
  foundationInstalled: true,
}

test('the proof line: tier 1 names queries, tier 2 names pages built, tier 3 the live site, and no site means no campaign', () => {
  const t1 = plan.renderProofLine(PROOF)
  assert.equal(t1.tier, 1)
  assert.equal(t1.line, 'So far your site is showing up on Google for "roof repair springfield", "metal roofing cost" and "roofers near me", and 7 of your pages are getting impressions, with impressions up on the month before.')
  // No gain claim when impressions fell.
  const flat = plan.renderProofLine({ ...PROOF, priorImpressions: 500 })
  assert.ok(!flat.line.includes('up on the month'))
  // Two queries read naturally.
  const two = plan.renderProofLine({ ...PROOF, topQueries: ['roof repair', 'roofers near me'], pagesWithImpressions: 1 })
  assert.ok(two.line.includes('"roof repair" and "roofers near me"'))
  assert.ok(two.line.includes('1 of your page is getting impressions'))
  const t2 = plan.renderProofLine({ ...PROOF, topQueries: [], pagesWithImpressions: 0 })
  assert.equal(t2.tier, 2)
  assert.equal(t2.line, "So far we've built out 12 pages on acmeroofing.com targeting your services and service areas, with the technical SEO foundation in place.")
  const t3 = plan.renderProofLine({ ...PROOF, topQueries: [], pagesWithImpressions: 0, builtPages: 0, seoLedgerEntries: 0, foundationInstalled: false })
  assert.equal(t3.tier, 3)
  assert.equal(t3.line, "Your custom site is live at acmeroofing.com, and we're building out its local search presence in your service area.")
  assert.equal(plan.renderProofLine({ ...PROOF, domain: null, topQueries: [], pagesWithImpressions: 0, builtPages: 0, seoLedgerEntries: 0, foundationInstalled: false }), null)
})

test("message 1 and 3 keep Alex's wording, message 2 carries the $150 offer, and emails sign off", () => {
  const proof = plan.renderProofLine(PROOF).line
  const o = { name: 'Maria Lopez', business: 'Acme Roofing', proofLine: proof, offerUrl: 'https://hub/api/public/winback-offer/tok1' }
  const m1 = plan.winbackMessage(1, 'sms', o)
  assert.equal(m1.subject, null)
  assert.ok(m1.body.startsWith(`Hey Maria, your site has a lot of potential. ${proof} I'd like to do a case study on your brand.`))
  assert.ok(m1.body.includes("There's not much competition in your area for the search terms we're indexing for."))
  const m2 = plan.winbackMessage(2, 'email', o)
  assert.ok(m2.subject.includes('$150'))
  assert.ok(m2.body.includes('half off for the next two months, $150/month'))
  assert.ok(m2.body.includes(plan.SEJ_URL))
  assert.ok(m2.body.includes('https://hub/api/public/winback-offer/tok1'))
  assert.ok(m2.body.includes('Acme Roofing'))
  assert.ok(m2.body.endsWith('Alex\nLead Genisys'))
  const m3 = plan.winbackMessage(3, 'sms', o)
  assert.ok(m3.body.includes('It would be a shame to lose all this progress'))
  assert.ok(m3.body.includes('The $150/month case-study rate is still open here:'))
  // The STOP line rides only when Alex turned it on.
  assert.ok(!m3.body.includes('Reply STOP'))
  assert.ok(plan.winbackMessage(3, 'sms', { ...o, smsOptOut: true }).body.endsWith(plan.SMS_OPTOUT_LINE))
  // No message ever carries a date, a time, or a call offer.
  for (const step of [1, 2, 3]) {
    for (const channel of ['sms', 'email']) {
      const body = plan.winbackMessage(step, channel, o).body
      assert.ok(!/\b(call|phone you|hop on)\b/i.test(body), `step ${step} ${channel} offers a call`)
      assert.ok(!/\b20\d\d\b|\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b/.test(body), `step ${step} ${channel} carries a date`)
      assert.equal(plan.brokenRender(body), false, `step ${step} ${channel} renders broken`)
    }
  }
})

test('a broken render never passes: empty tokens, nulls, zero metrics', () => {
  assert.equal(plan.brokenRender('Hey Maria, your site…'), false)
  assert.equal(plan.brokenRender('lock in $150 here: [offer link]'), true)
  assert.equal(plan.brokenRender('your site null is live'), true)
  assert.equal(plan.brokenRender('you got 0 impressions'), true)
  assert.equal(plan.brokenRender(''), true)
  assert.equal(plan.brokenRender(null), true)
})

test('STOP words opt out; an ordinary reply is not an opt-out (it still stops the sequence elsewhere)', () => {
  for (const t of ['STOP', 'stop', ' Stop. ', 'UNSUBSCRIBE', 'quit', 'End', 'stop texting me']) assert.equal(plan.isOptOut(t), true, t)
  for (const t of ['ok sounds good', 'who is this?', "don't stop the SEO work", '']) assert.equal(plan.isOptOut(t), false, t)
})

test('the send gate, in order: kill, master switch, stop signals, render, offer, window, dry run, approval', () => {
  const base = {
    killEnv: false,
    killDb: false,
    enabled: true,
    dryRun: false,
    campaignStatus: 'active',
    campaignApproved: true,
    messageApproved: false,
    stopSignal: null,
    step: 1,
    channel: 'sms',
    offerApplied: false,
    renderedBody: 'Hey Maria, your site has a lot of potential.',
    smsSentToday: false,
    now: AT_10AM,
  }
  assert.deepEqual(plan.decideSend(base), { action: 'send' })
  assert.deepEqual(plan.decideSend({ ...base, killEnv: true }), { action: 'block', reason: 'kill_env' })
  assert.deepEqual(plan.decideSend({ ...base, killDb: true }), { action: 'block', reason: 'kill_db' })
  assert.deepEqual(plan.decideSend({ ...base, enabled: false }), { action: 'block', reason: 'disabled' })
  assert.deepEqual(plan.decideSend({ ...base, campaignStatus: 'stopped_paid' }), { action: 'block', reason: 'campaign stopped_paid' })
  assert.deepEqual(plan.decideSend({ ...base, stopSignal: 'replied' }), { action: 'block', reason: 'replied' })
  assert.deepEqual(plan.decideSend({ ...base, renderedBody: 'pay here: [offer link]' }), { action: 'hold', reason: 'broken_render' })
  // Messages 2–3 promise $150/month: they hold until the discount is real in Stripe.
  assert.deepEqual(plan.decideSend({ ...base, step: 2 }), { action: 'hold', reason: 'offer_not_applied' })
  assert.deepEqual(plan.decideSend({ ...base, step: 2, offerApplied: true }), { action: 'send' })
  assert.deepEqual(plan.decideSend({ ...base, now: AT_2AM }), { action: 'defer', reason: 'outside_window' })
  assert.deepEqual(plan.decideSend({ ...base, smsSentToday: true }), { action: 'defer', reason: 'sms_daily_cap' })
  assert.deepEqual(plan.decideSend({ ...base, smsSentToday: true, channel: 'email' }), { action: 'send' })
  // Dry run wins over approval: the payload is logged, nothing sends, approved or not.
  assert.deepEqual(plan.decideSend({ ...base, dryRun: true, campaignApproved: false }), { action: 'dry_run' })
  assert.deepEqual(plan.decideSend({ ...base, dryRun: true }), { action: 'dry_run' })
  assert.deepEqual(plan.decideSend({ ...base, campaignApproved: false }), { action: 'hold', reason: 'awaiting_approval' })
  assert.deepEqual(plan.decideSend({ ...base, campaignApproved: false, messageApproved: true }), { action: 'send' })
})

test('the sequence: step 1 is SMS + email, step 2 email, step 3 SMS + email, 24 h then 72 h apart', () => {
  assert.deepEqual(plan.STEP_CHANNELS[1], ['sms', 'email'])
  assert.deepEqual(plan.STEP_CHANNELS[2], ['email'])
  assert.deepEqual(plan.STEP_CHANNELS[3], ['sms', 'email'])
  assert.equal(plan.STEP1_DELAY_MS, 20 * 60_000)
  assert.equal(plan.STEP_GAP_MS[2], 24 * 3600_000)
  assert.equal(plan.STEP_GAP_MS[3], 72 * 3600_000)
  // $297 − $147 = $150 (a 50% coupon would give $148.50).
  assert.equal(plan.OFFER_AMOUNT_OFF_CENTS, 14700)
  assert.equal(29700 - plan.OFFER_AMOUNT_OFF_CENTS, 15000)
})
