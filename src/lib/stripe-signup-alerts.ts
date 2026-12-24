import { prisma } from '@/lib/prisma'
import { findContactByPhone, getConversationMessages, getConversations, sendSmsToPhone } from '@/lib/ghl'
import { hubAlert, hubLink } from '@/lib/hub-alerts'
import { recordJourney, setJourneyStage } from '@/lib/client-journey'
import { markTrackerStep } from '@/lib/onboarding-tracker'
import { textTeam } from '@/lib/team-sms'
import { planSignupWelcome } from '@/lib/signup-welcome-plan'
import { sendWelcomeEmail } from '@/lib/onboarding-emails'
import { FOLLOW_UP_DAYS, nextFollowUp, nudgeHoursOk, planSignupNudge, readNudgeSequence, signupFollowUpText, signupPhoneKey, unfinishedCheckouts, type NudgeSequence } from '@/lib/signup-nudge-plan'
import { checkoutMember, claimCardCheckStuck, claimStripeNudge, claimStripeSignup, customerSignedUp, noteStripeStatus, recentCheckoutSessions, rememberMember, stripeCustomer, StripeUnavailable } from '@/lib/stripe-onboarding'
import { NO_SUBSCRIPTION, shortDate, signupIsLate, signupMoment, signupsFromSessions, stripeSignupText, type StripeNews } from '@/lib/stripe-onboarding-plan'

/**
 * Telling the team about a new Stripe trial, whichever door it comes through,
 * and welcoming the person who signed up.
 *
 * The person gets their text first (Alex, 2026-11-30), then a welcome email from alex@leadgenisys.com
 * with the same link and what the form asks for (2026-12-11, src/lib/onboarding-emails.ts, which also
 * emails reminders to trials with no onboarding form): thanks for signing up,
 * we're looking forward to onboarding you, and the onboarding form's link for
 * coming back later (src/lib/signup-welcome-plan.ts). It goes from Lead
 * Genisys's GHL line to the phone they typed on the signup page, once per
 * checkout like the team's text; when it can't go, the team's text says why.
 * Someone who typed their details but never put a card in gets a "didn't
 * finish" text half an hour later instead (nudgeUnfinishedSignups,
 * src/lib/signup-nudge-plan.ts), then follow-ups on days 2 and 5 unless they
 * sign up or write back (followUpUnfinishedSignups).
 *
 * The webhook (/api/webhooks/stripe) hears about a checkout seconds after it
 * completes. When Stripe can't get through, it retries on its own schedule,
 * hours and then a day apart: from 2026-11-17 to 11-19 the Hub's login check
 * refused every delivery, and the texts came in one to two days late, worded
 * as if the sign-ups were new. So the scheduler also asks Stripe for its newest
 * checkouts every five minutes (maybePollStripeSignups). Whichever door sees a
 * checkout first claims it (AppSetting stripe.signup:<session id>) and
 * announces it; the other only refreshes the member record. A sign-up announced
 * more than 15 minutes after it happened says when it happened.
 */

export type SignupNews = Extract<StripeNews, { kind: 'signup' }>

const clientsLink = () => hubLink('/clients')

/** Record a new trial and, if no one has yet, tell the team. True when this call announced it. `now`: the poll's clock. */
export async function announceSignup(n: SignupNews, source: 'webhook' | 'poll', now: number = Date.now()): Promise<boolean> {
  // The checkout doesn't carry the subscription: ask Stripe for the trial's dates and price.
  const looked = n.sessionId ? await checkoutMember(n.sessionId).catch(() => null) : null
  const m = looked && looked.valid ? looked : null
  // The $1 card check went through but the signup site hasn't started the trial (or Stripe can't say):
  // nobody is welcomed to a trial that isn't there. The five-minute poll asks again and announces it then.
  if (n.cardCheck && !m && (!looked || (!looked.valid && looked.reason === NO_SUBSCRIPTION))) {
    console.warn(`[stripe-signups] ${n.sessionId}: card check done, no trial yet (${source})`)
    if (looked && n.livemode && process.env.NODE_ENV === 'production' && signupIsLate(n.at) && (await claimCardCheckStuck(n.sessionId))) {
      await textTeam(`${n.name ?? n.email ?? 'Someone'}${n.name && n.email ? ` (${n.email})` : ''} passed the $1 card check at sign-up, but Stripe never started the free trial. Check them in Stripe: ${n.customerId ?? n.sessionId}`, 'Stripe sign-up without a trial').catch((err) => console.error('[stripe-signups] stuck card check:', err))
    }
    return false
  }
  const email = m?.email ?? n.email
  const name = m?.name ?? n.name
  const customerId = m?.customerId ?? n.customerId
  // What they typed on the signup page: its create-checkout-session saves their full name and phone on
  // the Stripe customer. The checkout itself has a phone only when Stripe's page asks for one, and its
  // name is the one on the card.
  const typed = customerId ? await stripeCustomer(customerId) : null
  const phone = m?.phone ?? n.phone ?? typed?.phone ?? null
  if (customerId) {
    await rememberMember({ customerId, subscriptionId: m?.subscriptionId ?? n.subscriptionId, email, name, phone, status: m?.subscriptionStatus ?? 'trialing', trialEnd: m?.trialEnd ?? null, periodEnd: m?.periodEnd ?? null, price: m?.price ?? null, livemode: n.livemode }).catch((err) => console.error(`[stripe-signups] remember (${source}):`, err))
  }
  // That they did sign up, by customer and by phone: the "didn't finish" follow-ups check it before texting.
  if (n.livemode) await rememberSignedUp({ customerId: customerId ?? null, phone }).catch((err) => console.error(`[stripe-signups] signed-up record (${source}):`, err))
  // Once per checkout: the webhook and the poll can both get here.
  if (n.sessionId && !(await claimStripeSignup(n.sessionId))) return false

  const who = name ?? email ?? 'someone'
  const signedUpAt = m?.startedAt ?? n.at ?? null
  const late = signupIsLate(signedUpAt) ? signupMoment(signedUpAt) : null
  // Only the live Hub texts anyone, and only about real money.
  const texting = process.env.NODE_ENV === 'production' && n.livemode
  // The person who signed up hears first: thanks, and the onboarding form's link for later.
  const welcome = texting ? await welcomeNewMember({ phone, name: typed?.name ?? name, signedUpAt, now }) : null
  if (welcome && !welcome.sent) console.warn(`[stripe-signups] ${n.sessionId}: no welcome text: ${welcome.why}`)
  // And the same from Alex's inbox: what the onboarding form needs, with their own sign-in link (src/lib/onboarding-emails.ts).
  const welcomeMail = texting ? await sendWelcomeEmail({ customerId: customerId ?? null, email: email ?? null, name: typed?.name ?? name ?? null, sessionId: n.sessionId ?? null, trialEnd: m?.trialEnd ?? null, now }) : null
  if (welcomeMail && !welcomeMail.sent) console.warn(`[stripe-signups] ${n.sessionId}: no welcome email: ${welcomeMail.why}`)
  await noteStripeStatus('signup', { at: new Date().toISOString(), who, email, price: m?.price ?? null, trialEnd: m?.trialEnd ?? null, livemode: n.livemode, welcome: welcome && { sent: welcome.sent, why: welcome.sent ? null : welcome.why }, welcomeEmail: welcomeMail && { sent: welcomeMail.sent, why: welcomeMail.sent ? null : welcomeMail.why } })

  // The team's text goes before the Slack post, which has no timeout.
  if (texting) {
    try {
      await textTeam(stripeSignupText({ name, email, price: m?.price ?? null, trialEnd: m?.trialEnd ?? null, link: clientsLink(), signedUpAt, welcomeMissed: welcome && !welcome.sent ? welcome.why : null }), 'Stripe sign-up')
      const tracked = await markTrackerStep('signup', { emails: email ? [email] : [], name }, { addIfMissing: true })
      if (!tracked.ok) console.warn(`[stripe-signups] tracker: ${tracked.detail}`)
    } catch (err) {
      console.error(`[stripe-signups] ${n.sessionId} (${source}): announce failed:`, err)
    }
  }
  const charge = shortDate(m?.trialEnd ?? null)
  await hubAlert(`:moneybag: *New sign-up* — ${who}${name && email ? ` (${email})` : ''} started the free trial${m?.price ? ` of *${m.price}*` : ''}${charge ? `; first charge ${charge}` : ''}${late ? ` _(signed up ${late} ET; this alert is late)_` : ''}${n.livemode ? '' : ' _(Stripe test mode)_'}${source === 'poll' ? ' _(found by the Hub’s own check of Stripe; the webhook hadn’t delivered it)_' : ''}. <${clientsLink()}|Clients>`).catch(() => {})

  // Journey: tick sign-up for a client already on file with this email (most sign-ups have no Client yet; the intake makes it).
  if (email) {
    await recordJourney(`stripe signup ${n.subscriptionId ?? n.sessionId}`, async () => {
      const client = await prisma.client.findFirst({ where: { contactEmail: { equals: email, mode: 'insensitive' } }, select: { id: true } })
      if (client) await setJourneyStage(client.id, 'signup', 'done', { note: `Stripe trial ${m?.subscriptionId ?? n.subscriptionId ?? ''}`.trim(), actor: source === 'poll' ? 'stripe-poll' : 'stripe-webhook' })
    })
  }
  return true
}

/** Lead Genisys's GHL sub-account: the line the team's texts to clients go out on (Send Site Update, the Google profile setup texts). */
const SMS_VAULT_ENTRY = 'GHL Genisys Token'

/** `contactId`: the GHL contact the text went to, when GHL said. */
type Sent = { sent: true; contactId: string | null } | { sent: false; why: string }

/** The welcome text to the person who just signed up (src/lib/signup-welcome-plan.ts), on Stripe or on Whop. Never throws. */
export async function welcomeNewMember(o: { phone: string | null; name: string | null; signedUpAt: string | null; now: number }): Promise<Sent> {
  const plan = planSignupWelcome(o)
  if (!plan.send) return { sent: false, why: plan.why }
  return textFromTeamLine(plan)
}

/**
 * A text to someone signing up, or whose payment failed (card-update-texts.ts), from the reminders'
 * sender number like the team's texts; when GHL
 * refuses that number outright, from the sub-account's default. Anything else isn't tried again:
 * GHL may have sent it. Never throws.
 */
export async function textFromTeamLine(plan: { to: string; message: string; firstName: string | null; lastName: string | null }): Promise<Sent> {
  const config = await prisma.remindersConfig.findUnique({ where: { id: 'singleton' }, select: { senderPhone: true } }).catch(() => null)
  const sender = config?.senderPhone?.trim() || null
  const send = async (fromNumber: string | null): Promise<{ contactId: string | null } | { why: string; refused: boolean }> => {
    try {
      const res = await sendSmsToPhone(SMS_VAULT_ENTRY, { phone: plan.to, message: plan.message, firstName: plan.firstName ?? undefined, lastName: plan.lastName ?? undefined, fromNumber: fromNumber ?? undefined })
      return { contactId: res && typeof res.contactId === 'string' && res.contactId ? res.contactId : null }
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err)
      // "GHL API error 400: …" is a no; a timeout, a 5xx or an unreadable answer isn't.
      return { why, refused: /GHL API error 4(?!08)\d\d/.test(why) }
    }
  }
  let out = await send(sender)
  if ('refused' in out && out.refused && sender) out = await send(null)
  if (!('refused' in out)) return { sent: true, contactId: out.contactId }
  const detail = out.why.replace(/\s+/g, ' ').slice(0, 120)
  return { sent: false, why: out.refused ? `GHL refused it (${detail})` : `GHL gave no clear answer, so it may have gone out (${detail})` }
}

const POLL_KEY = 'stripe.signupPoll'
const POLL_EVERY_MS = 5 * 60_000
let lastPoll = 0
let polling = false

/**
 * The net under the webhook: every five minutes, ask Stripe for its newest
 * checkouts and announce any completed live trial nobody has announced yet.
 * The first run only notes the time (AppSetting stripe.signupPoll); checkouts
 * opened before it stay the webhook's, so turning this on never re-texts a
 * sign-up. The same list finds the people who didn't finish
 * (nudgeUnfinishedSignups), and their follow-ups go from here too
 * (followUpUnfinishedSignups). One Stripe request per run, plus one or two per
 * person texted. Returns how many sign-ups it announced.
 */
export async function maybePollStripeSignups(o: { force?: boolean; now?: number } = {}): Promise<number> {
  // The scheduler also runs under `next dev`; only the live Hub texts anyone.
  if (process.env.NODE_ENV !== 'production') return 0
  const now = o.now ?? Date.now()
  if (polling || (!o.force && now - lastPoll < POLL_EVERY_MS)) return 0
  lastPoll = now
  polling = true
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: POLL_KEY } })
    let since = NaN
    try {
      since = row ? Date.parse((JSON.parse(row.value) as { since?: string }).since ?? '') : NaN
    } catch {
      since = NaN
    }
    if (!Number.isFinite(since)) {
      const value = JSON.stringify({ since: new Date(now).toISOString() })
      await prisma.appSetting.upsert({ where: { key: POLL_KEY }, create: { key: POLL_KEY, value }, update: { value } })
      console.log('[stripe-signups] poll started: checkouts from now on are checked every 5 minutes')
      return 0
    }
    const list = await recentCheckoutSessions(50)
    const news = signupsFromSessions(list, since)
    let announced = 0
    if (news.length) {
      // Nearly always the webhook got there first: one query for all of them.
      const keys = news.map((n) => `stripe.signup:${n.sessionId}`)
      const done = new Set((await prisma.appSetting.findMany({ where: { key: { in: keys } }, select: { key: true } })).map((r) => r.key))
      for (const n of news) {
        if (done.has(`stripe.signup:${n.sessionId}`)) continue
        if (await announceSignup(n, 'poll', now)) {
          announced++
          console.log(`[stripe-signups] ${n.sessionId}: announced by the poll; the webhook hadn't delivered it`)
        }
      }
    }
    await nudgeUnfinishedSignups(list, now).catch((err) => {
      if (err instanceof StripeUnavailable) console.warn(`[stripe-signups] unfinished sign-up texts: ${err.message}`)
      else console.error('[stripe-signups] unfinished sign-up texts failed:', err)
    })
    await followUpUnfinishedSignups(now).catch((err) => {
      if (err instanceof StripeUnavailable) console.warn(`[stripe-signups] follow-up texts: ${err.message}`)
      else console.error('[stripe-signups] follow-up texts failed:', err)
    })
    return announced
  } catch (err) {
    if (err instanceof StripeUnavailable) console.warn(`[stripe-signups] poll: ${err.message}`)
    else console.error('[stripe-signups] poll failed:', err)
    return 0
  } finally {
    polling = false
  }
}

const NUDGE_SINCE_KEY = 'stripe.nudgeSince'

/**
 * The "didn't finish signing up" text (src/lib/signup-nudge-plan.ts). From the poll's list of
 * Stripe's newest checkouts, each person who opened a trial checkout half an hour ago or more and
 * hasn't finished gets one text from Lead Genisys's GHL line, between 11 AM and 8 PM Eastern, once
 * ever (claimed per Stripe customer and per phone). The first run only notes the time (AppSetting
 * stripe.nudgeSince), so turning this on never texts anyone who stopped before it. Each text sent
 * starts a run of follow-ups (followUpUnfinishedSignups). Returns how many it texted.
 */
export async function nudgeUnfinishedSignups(list: unknown, now: number = Date.now()): Promise<number> {
  const row = await prisma.appSetting.findUnique({ where: { key: NUDGE_SINCE_KEY } })
  const since = row ? Date.parse(row.value) : NaN
  if (!Number.isFinite(since)) {
    const value = new Date(now).toISOString()
    await prisma.appSetting.upsert({ where: { key: NUDGE_SINCE_KEY }, create: { key: NUDGE_SINCE_KEY, value }, update: { value } })
    console.log('[stripe-signups] unfinished sign-up texts started: checkouts opened from now on count')
    return 0
  }
  // Outside the hours nothing is claimed: the next look inside them sends it.
  if (!nudgeHoursOk(now)) return 0
  const candidates = unfinishedCheckouts(list, { sinceMs: since, now })
  if (!candidates.length) return 0
  const keys = candidates.map((c) => `stripe.nudge:${c.customerId}`)
  const done = new Set((await prisma.appSetting.findMany({ where: { key: { in: keys } }, select: { key: true } })).map((r) => r.key))
  let texted = 0
  for (const c of candidates) {
    if (done.has(`stripe.nudge:${c.customerId}`)) continue
    // They may have finished on a checkout the list no longer shows.
    if (await customerSignedUp(c.customerId)) {
      await claimStripeNudge(c.customerId)
      continue
    }
    // What they typed on the signup page (its create-checkout-session saves it on the Stripe customer).
    const typed = await stripeCustomer(c.customerId)
    if (!typed) continue // Stripe didn't answer: the next look tries again.
    const plan = planSignupNudge({ phone: typed.phone, name: typed.name })
    if (!plan.send) {
      if (await claimStripeNudge(c.customerId)) console.warn(`[stripe-signups] ${c.sessionId}: no unfinished sign-up text: ${plan.why}`)
      continue
    }
    // Once per person: per customer, and per phone (two emails, one phone).
    if (!(await claimStripeNudge(c.customerId)) || !(await claimStripeNudge(plan.to))) continue
    const sent = await textFromTeamLine(plan)
    if (sent.sent) {
      texted++
      console.log(`[stripe-signups] ${c.sessionId}: sent the unfinished sign-up text`)
      // The follow-ups count from this text.
      await saveSequence({ v: 1, customerId: c.customerId, sessionId: c.sessionId, to: plan.to, name: typed.name, firstName: plan.firstName, lastName: plan.lastName, contactId: sent.contactId, sent: [new Date(now).toISOString()], skipped: [] }).catch((err) => console.error(`[stripe-signups] ${c.sessionId}: the follow-ups couldn't be set up:`, err))
    } else {
      console.warn(`[stripe-signups] ${c.sessionId}: unfinished sign-up text failed: ${sent.why}`)
    }
  }
  return texted
}

// --- The follow-ups ----------------------------------------------------------

const SEQ_PREFIX = 'stripe.nudgeSeq:'
const SEQ_DONE_PREFIX = 'stripe.nudgeDone:'
const SIGNED_UP_PREFIX = 'stripe.signedUp:'
/** How a run that started on Whop is named, where a Stripe one has its cus_… id. */
export const WHOP_RUN = 'whop:'

/** The running sequence for a customer, as one AppSetting row. */
export async function saveSequence(seq: NudgeSequence): Promise<void> {
  const key = `${SEQ_PREFIX}${seq.customerId}`
  const value = JSON.stringify(seq)
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

/**
 * The run is over: take it out of the running ones, then keep it under stripe.nudgeDone:<customer id>
 * with why. In that order, so a failure between the two can lose the record but never text again.
 */
async function finishSequence(key: string, seq: NudgeSequence | string, why: string, now: number): Promise<void> {
  const customerId = key.slice(SEQ_PREFIX.length)
  const doneKey = `${SEQ_DONE_PREFIX}${customerId}`
  const done = new Date(now).toISOString()
  const value = JSON.stringify(typeof seq === 'string' ? { raw: seq, done, why } : { ...seq, done, why })
  await prisma.appSetting.deleteMany({ where: { key } })
  console.log(`[stripe-signups] ${customerId}: no more follow-ups: ${why}`)
  await prisma.appSetting.upsert({ where: { key: doneKey }, create: { key: doneKey, value }, update: { value } })
}

/**
 * That this customer, and whoever has this phone, did sign up (AppSetting stripe.signedUp:<cus_…>
 * and stripe.signedUp:<+1…>): written for every announced sign-up, read by the follow-ups so nobody
 * who finished on another email keeps hearing they didn't finish.
 */
export async function rememberSignedUp(o: { customerId: string | null; phone: string | null }): Promise<void> {
  const at = new Date().toISOString()
  for (const id of [o.customerId, signupPhoneKey(o.phone)]) {
    if (!id) continue
    const key = `${SIGNED_UP_PREFIX}${id}`
    await prisma.appSetting.upsert({ where: { key }, create: { key, value: at }, update: { value: at } })
  }
}

/** The Hub's own record that this customer, or anyone on this phone, signed up. */
export async function onSignedUpRecord(seq: Pick<NudgeSequence, 'customerId' | 'to'>): Promise<boolean> {
  const keys = [`${SIGNED_UP_PREFIX}${seq.customerId}`, `${SIGNED_UP_PREFIX}${seq.to}`]
  return (await prisma.appSetting.findMany({ where: { key: { in: keys } }, select: { key: true } })).length > 0
}

/**
 * Whether they've signed up: the Hub's own record first (this customer, or anyone on this phone),
 * then Stripe. 'gone' when Stripe no longer has the customer (deleted there), which can't be checked
 * and isn't guessed at. Throws StripeUnavailable when Stripe can't be asked.
 */
async function signedUpSince(seq: NudgeSequence): Promise<boolean | 'gone'> {
  if (await onSignedUpRecord(seq)) return true
  try {
    return await customerSignedUp(seq.customerId)
  } catch (err) {
    if (err instanceof StripeUnavailable && /answered 404\b|No such customer/i.test(err.message)) return 'gone'
    throw err
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
/** A GHL time, which comes as a number or a string; NaN when it's neither. */
const when = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? Date.parse(v) : NaN)

/** GHL's page of messages, whichever way it nests them. */
function messagesOf(page: unknown): Obj[] {
  const nested = isObj(page) ? page.messages : null
  const arr = Array.isArray(nested) ? nested : isObj(nested) && Array.isArray(nested.messages) ? nested.messages : []
  return arr.filter(isObj)
}

/** A message the person sent (a text, a call, an email): not one of GHL's own activity entries, which can carry a direction too. */
function isFromThem(m: Obj): boolean {
  if (String(m.direction ?? '').toLowerCase() !== 'inbound') return false
  const type = String(m.messageType ?? '').toUpperCase()
  return !type.startsWith('TYPE_ACTIVITY') && !type.includes('CAMPAIGN')
}

/**
 * Whether they've written back on Lead Genisys's line since the first text (any inbound message, a
 * STOP included): then a person takes over and the texts stop. `ok: false` when GHL couldn't be
 * asked, so the follow-up waits for the next look.
 */
async function wroteBack(seq: NudgeSequence): Promise<{ ok: true; wrote: boolean } | { ok: false; why: string }> {
  try {
    const contactId = seq.contactId ?? (await findContactByPhone(SMS_VAULT_ENTRY, seq.to))?.id ?? null
    if (!contactId) return { ok: true, wrote: false }
    // A reply can be stamped a little before GHL stamps the send it answers.
    const since = Date.parse(seq.sent[0]) - 5 * 60_000
    const found = await getConversations(SMS_VAULT_ENTRY, { contactId, limit: 20 })
    const conversations = isObj(found) && Array.isArray(found.conversations) ? found.conversations.filter(isObj) : []
    for (const c of conversations) {
      const id = typeof c.id === 'string' ? c.id : null
      if (!id) continue
      // GHL was asked for this contact's conversations; one that names another contact is still left alone.
      if (typeof c.contactId === 'string' && c.contactId && c.contactId !== contactId) continue
      const last = when(c.lastMessageDate)
      if (Number.isFinite(last) && last < since) continue
      const messages = messagesOf(await getConversationMessages(id, SMS_VAULT_ENTRY, 50))
      // A message from them with no readable time counts: better one text fewer than one too many.
      if (messages.some((m) => isFromThem(m) && !(when(m.dateAdded) < since))) return { ok: true, wrote: true }
    }
    return { ok: true, wrote: false }
  } catch (err) {
    return { ok: false, why: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * The follow-ups to the "didn't finish" text (src/lib/signup-nudge-plan.ts): on days 2 and 5 after
 * the first text, in the same hours, one more text each, unless they've signed up (the Hub's record
 * or Stripe), written back, or GHL refused a text. Each person's run is an AppSetting row
 * (stripe.nudgeSeq:<customer id>) from the first text on, kept as stripe.nudgeDone:<customer id>
 * with why once it's over. One run's trouble (a database hiccup, say) is logged and leaves the
 * others alone. Returns how many it texted. Throws StripeUnavailable when Stripe can't be asked,
 * which stops the whole look (the next one tries again).
 *
 * Runs that started on Whop (whop:<email>) are the Whop look's (src/lib/whop-signup.ts), which
 * passes `whop`: how to tell whether they've signed up there. So neither look waits for the other's
 * provider, and no run is handled twice.
 */
export async function followUpUnfinishedSignups(now: number = Date.now(), whop?: { signedUp: (seq: NudgeSequence) => Promise<boolean> }): Promise<number> {
  if (!nudgeHoursOk(now)) return 0
  const rows = (await prisma.appSetting.findMany({ where: { key: { startsWith: SEQ_PREFIX } }, select: { key: true, value: true } })).filter((r) => r.key.startsWith(`${SEQ_PREFIX}${WHOP_RUN}`) === !!whop)
  let texted = 0
  for (const row of rows) {
    try {
      if (await followUpOne(row, now, whop?.signedUp ?? signedUpSince)) texted++
    } catch (err) {
      if (err instanceof StripeUnavailable) throw err
      console.error(`[stripe-signups] ${row.key.slice(SEQ_PREFIX.length)}: follow-up failed:`, err)
    }
  }
  return texted
}

/** One run's turn in the look: true when it texted. */
async function followUpOne(row: { key: string; value: string }, now: number, hasSignedUp: (seq: NudgeSequence) => Promise<boolean | 'gone'>): Promise<boolean> {
  const seq = readNudgeSequence(row.value)
  if (!seq) {
    await finishSequence(row.key, row.value, "the record couldn't be read", now)
    return false
  }
  const next = nextFollowUp(seq, now)
  if (next.kind === 'wait') return false
  if (next.kind === 'done') {
    await finishSequence(row.key, seq, 'every follow-up has been sent or passed over', now)
    return false
  }
  const label = `${seq.customerId}: text ${next.step + 2} of ${FOLLOW_UP_DAYS.length + 1}`
  if (next.kind === 'skip') {
    seq.skipped.push({ step: next.step, why: next.why })
    await saveSequence(seq)
    console.warn(`[stripe-signups] ${label} passed over: ${next.why}`)
    return false
  }
  const signedUp = await hasSignedUp(seq)
  if (signedUp) {
    await finishSequence(row.key, seq, signedUp === 'gone' ? 'Stripe no longer has this customer' : 'they signed up', now)
    return false
  }
  const reply = await wroteBack(seq)
  if (!reply.ok) {
    console.warn(`[stripe-signups] ${label} waits: GHL couldn't say whether they wrote back (${reply.why})`)
    return false
  }
  if (reply.wrote) {
    await finishSequence(row.key, seq, 'they wrote back', now)
    return false
  }
  // Written down before it goes: a crash mid-send can lose a text, never send one twice.
  seq.sent.push(new Date(now).toISOString())
  await saveSequence(seq)
  const sent = await textFromTeamLine({ to: seq.to, message: signupFollowUpText(next.step, seq.name, seq.customerId.startsWith(WHOP_RUN) ? 'whop' : undefined), firstName: seq.firstName, lastName: seq.lastName })
  if (!sent.sent) {
    await finishSequence(row.key, seq, `text ${next.step + 2} didn't go: ${sent.why}`, now)
    console.warn(`[stripe-signups] ${label} failed: ${sent.why}`)
    return false
  }
  console.log(`[stripe-signups] ${label}: sent`)
  if (!seq.contactId && sent.contactId) {
    seq.contactId = sent.contactId
    await saveSequence(seq)
  }
  if (nextFollowUp(seq, now).kind === 'done') await finishSequence(row.key, seq, 'every follow-up has been sent', now)
  return true
}
