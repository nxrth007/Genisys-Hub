/**
 * The $1 card check for the 30-day free trial on Tagada, step by step (the rules are card-hold-plan.ts, the
 * calls are tagada-pay.ts). Off until SIGNUP_OFFER in signup-offer.ts says 'tagada-free'.
 *
 *   startHold    the page has their card's id (never the number): prepaid is refused here, before the bank is
 *                asked anything. Otherwise a $1 payment that can only be approved, for the page to confirm.
 *   finishHold   the bank approved it: see that nothing was collected, cancel it, see that it's cancelled,
 *                start the 30 free days on that card. Safe to run twice; the page and the sweep both do.
 *   sweepHolds   every two minutes: whatever isn't finished (they closed the page, Tagada was slow), and a
 *                text to Alex and Ethan when something stays stuck.
 */
import type { CardHold } from '@/generated/prisma/client'
import { randomUUID } from 'node:crypto'
import {
  declinedWords,
  HOLD_CENTS,
  isPrepaid,
  isReleased,
  longDay,
  PREPAID_WORDS,
  readAnswer,
  readCard,
  reminderDue,
  REMIND_DAYS,
  START_OVER_WORDS,
  TOO_MANY_WORDS,
  TRIAL_DAYS,
  trialEndingEmail,
  troubleText,
  type Trouble,
} from '@/lib/card-hold-plan'
import { firstName } from '@/lib/gbp-plan'
import { sendEmail } from '@/lib/gmail'
import { hubLink } from '@/lib/hub-alerts'
import { emailHoursOk, ONBOARDING_EMAIL_FROM, ONBOARDING_EMAIL_FROM_NAME } from '@/lib/onboarding-email-plan'
import { prisma } from '@/lib/prisma'
import { getTagadaSubscriptionRaw, listTagadaSubscriptionsRaw, TAGADA_STORE, TagadaUnavailable } from '@/lib/tagada'
import { cancelHold, createCustomer, createHold, createTrial, getPayment, getPaymentMethod, TagadaRefused, type PayMode } from '@/lib/tagada-pay'
import { readTagadaSubscription, TAGADA_MONTHLY_PRICE } from '@/lib/tagada-signup-plan'
import { textTeam } from '@/lib/team-sms'
import { findStart } from '@/lib/whop-signup'
import { ALREADY_A_MEMBER, signupSessionId, type NotWhopMember, type WhopMember } from '@/lib/whop-signup-plan'

const MIN = 60_000
const DAY = 24 * 60 * MIN
/** Cards one sign-up may try in a day: plenty for a person, useless for testing stolen cards. */
const MAX_TRIES_A_DAY = 6
/** Approved longer ago than this and never finished: the $1 is let go, and no trial starts behind their back. */
const LATE_MS = DAY
const LEASE_MS = 90_000
/** Between looks at whether the $1 is cancelled. The tests shorten it. */
export const LOOK = { everyMs: 700 }
const RETURN_URL = 'https://free.leadgenisys.com/signup'

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const reason = (err: unknown) => (err instanceof Error ? err.message : String(err))

// --- Starting ----------------------------------------------------------------

export type HoldStart = { signupId: string; email: string; name?: string; instrument: string; ip: string | null; userAgent: string | null }
export type Started =
  | { ok: true; hold: string; clientSecret: string }
  /** They're already through (a double press, or a second tab). */
  | { ok: true; done: true }
  | { ok: false; words: string; prepaid?: boolean }

/** Throws TagadaUnavailable when Tagada can't be asked, or says the store may not do this. */
export async function startHold(o: HoldStart, mode: PayMode, now: number = Date.now()): Promise<Started> {
  // Who they are and what they agreed to, as the button sent it a moment ago. A test run has nobody's.
  const start = mode === 'live' ? await findStart(o.email) : null
  if (mode === 'live' && (!start || start.signupId !== o.signupId || now - Date.parse(start.at) > DAY)) return { ok: false, words: START_OVER_WORDS }
  const email = (start?.email ?? o.email).trim().toLowerCase()
  const name = start?.name ?? o.name ?? 'Test Person'

  const tries = await prisma.cardHold.findMany({ where: { mode, OR: [{ signupId: o.signupId }, { email }] }, orderBy: { createdAt: 'desc' }, take: 50 })
  if (tries.some((h) => h.state === 'approved' && h.signupId === o.signupId)) return { ok: true, done: true }
  if (tries.some((h) => h.state === 'approved')) return { ok: false, words: ALREADY_A_MEMBER }
  if (tries.filter((h) => now - h.createdAt.getTime() < DAY).length >= MAX_TRIES_A_DAY) return { ok: false, words: TOO_MANY_WORDS }

  try {
    const card = readCard(await getPaymentMethod(o.instrument, mode))
    if (!card) return { ok: false, words: START_OVER_WORDS }
    if (isPrepaid(card)) {
      console.log(`[card-hold] ${email}: prepaid card refused before the bank was asked`)
      return { ok: false, words: PREPAID_WORDS, prepaid: true }
    }
    const run = randomUUID()
    const [first, ...rest] = name.trim().split(/\s+/)
    const customerId = tries.find((h) => h.customerId)?.customerId ?? idOf(await createCustomer({ mode, email, firstName: first, lastName: rest.join(' '), key: `${run}-customer`, metadata: { signup_id: o.signupId } }))
    const payment = await createHold({
      mode,
      cents: HOLD_CENTS,
      customer: customerId,
      reference: `trial-check-${o.signupId}`.slice(0, 80),
      returnUrl: RETURN_URL,
      key: `${run}-hold`,
      metadata: { signup_id: o.signupId, what: 'card check, cancelled right away' },
      shopper: { ...(o.ip ? { ip: o.ip } : {}), ...(o.userAgent ? { user_agent: o.userAgent.slice(0, 300) } : {}) },
    })
    const secret = typeof payment.client_secret === 'string' ? payment.client_secret : ''
    if (!secret) throw new TagadaUnavailable('Tagada gave no way to confirm the $1')
    // Written down before the page can confirm it, so no approved $1 is ever forgotten.
    const hold = await prisma.cardHold.create({
      data: { signupId: o.signupId, email, name, phone: start?.phone ?? null, mode, customerId, paymentId: idOf(payment), instrumentId: card.id, cardFunding: card.funding, cardBrand: card.brand, cardLast4: card.last4 },
    })
    return { ok: true, hold: hold.id, clientSecret: secret }
  } catch (err) {
    if (err instanceof TagadaRefused && (err.code === 'resource_not_found' || err.code === 'vault_token_invalid')) return { ok: false, words: START_OVER_WORDS }
    if (err instanceof TagadaRefused) throw new TagadaUnavailable(err.message)
    throw err
  }
}

function idOf(raw: Record<string, unknown>): string {
  if (typeof raw.id !== 'string' || !raw.id) throw new TagadaUnavailable('Tagada answered without an id')
  return raw.id
}

// --- Finishing ---------------------------------------------------------------

export type Finished = { is: 'done'; sessionId: string } | { is: 'waiting' } | { is: 'no'; words: string }

/** The newest try of a sign-up, finished as far as it goes. */
export async function finishSignup(signupId: string, mode: PayMode): Promise<Finished> {
  const holds = await prisma.cardHold.findMany({ where: { signupId, mode }, orderBy: { createdAt: 'desc' }, take: 20 })
  const h = holds.find((x) => x.state === 'approved') ?? holds[0]
  if (!h) return { is: 'no', words: START_OVER_WORDS }
  return verdict(await finishHold(h.id))
}

function verdict(h: CardHold): Finished {
  if (h.state === 'approved') return h.subscriptionId ? { is: 'done', sessionId: signupSessionId(h.signupId) } : { is: 'waiting' }
  if (h.state === 'open') return { is: 'waiting' }
  if (h.state === 'refused') return { is: 'no', words: PREPAID_WORDS }
  if (h.state === 'declined') return { is: 'no', words: declinedWords(h.declineReason) }
  return { is: 'no', words: START_OVER_WORDS }
}

/** One hold, as far as Tagada lets it go right now. Never throws over Tagada: the sweep comes back to it. */
export async function finishHold(id: string, now: number = Date.now()): Promise<CardHold> {
  const mine = await prisma.cardHold.updateMany({ where: { id, OR: [{ leaseUntil: null }, { leaseUntil: { lt: new Date(now) } }] }, data: { leaseUntil: new Date(now + LEASE_MS) } })
  let h = await prisma.cardHold.findUniqueOrThrow({ where: { id } })
  if (!mine.count) return h
  const save = async (data: Partial<CardHold>) => void (h = await prisma.cardHold.update({ where: { id }, data }))
  try {
    if (h.state === 'open') await askBank(h, save, now)
    if (['approved', 'refused', 'late'].includes(h.state) && !h.releasedAt) await letGo(h, save)
    // The bank said yes and the $1 is on its way back. If Tagada is slow to say "cancelled", the person isn't
    // kept waiting for it: the sweep stays on it until it is.
    if (h.state === 'approved' && !h.subscriptionId) await startTrial(h, save, now)
  } finally {
    await save({ leaseUntil: null })
  }
  return h
}

type Save = (data: Partial<CardHold>) => Promise<void>

async function askBank(h: CardHold, save: Save, now: number): Promise<void> {
  const mode = h.mode as PayMode
  try {
    const answer = readAnswer(await getPayment(h.paymentId, mode), TAGADA_STORE)
    if (answer.is === 'waiting') {
      // Never confirmed: closed for good after a day, so it can't be approved later.
      if (now - h.createdAt.getTime() > DAY) {
        await cancelHold(h.paymentId, mode, `${h.id}-close`)
        await save({ state: 'left' })
      }
      return
    }
    if (answer.is === 'cancelled') return save({ state: 'left', releasedAt: new Date() })
    if (answer.is === 'declined') return save({ state: 'declined', declineReason: answer.reason })
    if (answer.is === 'wrong') {
      await save({ state: 'wrong', lastError: answer.why })
      // Whatever it is, we don't want it: cancelling is all the Hub can do with a payment.
      await cancelHold(h.paymentId, mode, `${h.id}-wrong`).catch((err) => console.warn(`[card-hold] ${h.id}: couldn't cancel it: ${reason(err)}`))
      return tell('collected', h, answer.why, save)
    }
    // The card the bank approved is the one that counts, whatever card the page named at the start.
    const card = answer.instrument && answer.instrument !== h.instrumentId ? readCard(await getPaymentMethod(answer.instrument, mode)) : null
    const now2 = card ? { instrumentId: card.id, cardFunding: card.funding, cardBrand: card.brand, cardLast4: card.last4 } : {}
    const prepaid = card ? isPrepaid(card) : false
    await save({ ...now2, approvedAt: new Date(), state: prepaid ? 'refused' : now - h.createdAt.getTime() > LATE_MS ? 'late' : 'approved' })
  } catch (err) {
    if (!(err instanceof TagadaUnavailable || err instanceof TagadaRefused)) throw err
    console.warn(`[card-hold] ${h.id}: the bank's answer couldn't be read: ${reason(err)}`)
    await save({ lastError: reason(err).slice(0, 300) })
  }
}

/** Cancel the $1, and see Tagada say so. */
async function letGo(h: CardHold, save: Save): Promise<void> {
  const mode = h.mode as PayMode
  let why = 'Tagada hasn’t said it’s cancelled'
  try {
    for (let look = 0; look < 4; look++) {
      if (look) await wait(LOOK.everyMs)
      const raw = look ? await getPayment(h.paymentId, mode) : await cancelHold(h.paymentId, mode, `${h.id}-cancel-${h.releaseTries}`).catch((err) => {
        // "Can't be cancelled" is also what a cancelled one says.
        if (err instanceof TagadaRefused) { why = err.message; return getPayment(h.paymentId, mode) }
        throw err
      })
      if (isReleased(raw)) {
        console.log(`[card-hold] ${h.id}: the $1 is cancelled`)
        return save({ releasedAt: new Date() })
      }
      const answer = readAnswer(raw, TAGADA_STORE)
      if (answer.is === 'wrong') {
        await save({ state: 'wrong', lastError: answer.why })
        return tell('collected', h, answer.why, save)
      }
    }
  } catch (err) {
    if (!(err instanceof TagadaUnavailable || err instanceof TagadaRefused)) throw err
    why = reason(err)
  }
  console.warn(`[card-hold] ${h.id}: the $1 isn't cancelled yet: ${why}`)
  await save({ releaseTries: h.releaseTries + 1, lastError: why.slice(0, 300) })
}

/** The $297 a month on that card, first charged when the 30 days end. Looks before it makes one: a lost answer never makes two. */
async function startTrial(h: CardHold, save: Save, now: number): Promise<void> {
  try {
    let sub = await theirSubscription(h)
    if (!sub) {
      const made = await createTrial({ customer: h.customerId, priceId: TAGADA_MONTHLY_PRICE, days: TRIAL_DAYS, instrument: h.instrumentId, key: `${h.id}-trial-${h.trialTries}`, metadata: { signup_id: h.signupId, name: h.name, ...(h.phone ? { phone: h.phone } : {}), offer: 'free_trial', source: 'free.leadgenisys.com' } })
      sub = readTagadaSubscription(made) ?? (await theirSubscription(h))
      if (!sub) throw new TagadaUnavailable('Tagada answered without a subscription')
      // Its own page has the dates; the answer to "make one" may not.
      sub = readTagadaSubscription(await getTagadaSubscriptionRaw(sub.id).catch(() => null)) ?? sub
    }
    await save({ subscriptionId: sub.id, nextChargeAt: sub.periodEnd ? new Date(sub.periodEnd) : new Date(now + TRIAL_DAYS * DAY) })
    console.log(`[card-hold] ${h.id}: trial started (${sub.id})`)
  } catch (err) {
    if (!(err instanceof TagadaUnavailable || err instanceof TagadaRefused)) throw err
    console.error(`[card-hold] ${h.id}: the trial didn't start: ${reason(err)}`)
    await save({ trialTries: h.trialTries + 1, lastError: reason(err).slice(0, 300) })
  }
}

async function theirSubscription(h: CardHold) {
  for (const raw of await listTagadaSubscriptionsRaw({ email: h.email })) {
    const r = (raw && typeof raw === 'object' ? raw : {}) as { customerId?: unknown; customer?: { id?: unknown } }
    const s = readTagadaSubscription(raw)
    if (s && ['trialing', 'active'].includes(s.status) && (s.signupId === h.signupId || r.customerId === h.customerId || r.customer?.id === h.customerId)) return s
  }
  return null
}

/** One text per sign-up about trouble. A test run only writes it down. */
async function tell(what: Trouble, h: CardHold, why: string | null, save: Save): Promise<void> {
  await save({ toldAt: new Date() })
  const message = troubleText(what, { name: h.name, email: h.email, why, link: hubLink('/payments') })
  console.error(`[card-hold] ${h.id}: ${message}`)
  if (h.mode === 'live') await textTeam(message, 'Card check').catch((err) => console.error('[card-hold] the text failed:', err))
}

// --- Every two minutes -------------------------------------------------------

const EVERY_MS = 2 * MIN
let lastRun = 0
let inFlight = false

export async function maybeSweepHolds(now: number = Date.now()): Promise<{ finished: number; reminded: number } | null> {
  // The scheduler also runs under `next dev`; only the live Hub moves anyone's sign-up along.
  if (process.env.NODE_ENV !== 'production' || inFlight || now - lastRun < EVERY_MS) return null
  lastRun = now
  inFlight = true
  try {
    return { finished: await sweepHolds(now), reminded: await remindTrialsEnding(now) }
  } finally {
    inFlight = false
  }
}

export async function sweepHolds(now: number): Promise<number> {
  const due = await prisma.cardHold.findMany({
    where: {
      OR: [
        // Three minutes: the page finishes it itself when they're still there.
        { state: 'open', createdAt: { lt: new Date(now - 3 * MIN) } },
        { state: { in: ['approved', 'refused', 'late'] }, releasedAt: null },
        { state: 'approved', subscriptionId: null },
      ],
    },
    orderBy: { updatedAt: 'asc' },
    take: 25,
  })
  let finished = 0
  for (const before of due) {
    const h = await finishHold(before.id, now)
    const held = ['approved', 'refused', 'late'].includes(h.state) && !h.releasedAt
    const noTrial = h.state === 'approved' && !h.subscriptionId
    if (!held && !noTrial) finished++
    else if (!h.toldAt && Math.max(held ? h.releaseTries : 0, noTrial ? h.trialTries : 0) >= 3) {
      await tell(noTrial ? 'no_trial' : 'not_cancelled', h, h.lastError, async (data) => void (await prisma.cardHold.update({ where: { id: h.id }, data })))
    }
  }
  return finished
}

/** A week before the first $297: the date, the amount, and how to cancel. Tagada has no email for it. */
export async function remindTrialsEnding(now: number): Promise<number> {
  if (!emailHoursOk(now)) return 0
  const due = await prisma.cardHold.findMany({
    where: { mode: 'live', state: 'approved', subscriptionId: { not: null }, remindedAt: null, nextChargeAt: { gt: new Date(now), lte: new Date(now + REMIND_DAYS * DAY) } },
    take: 25,
  })
  let sent = 0
  for (const h of due) {
    try {
      // Ask Tagada: they may have cancelled, or been given more time.
      const sub = readTagadaSubscription(await getTagadaSubscriptionRaw(h.subscriptionId!), undefined, now)
      if (!sub) continue
      const ends = sub.periodEnd ? new Date(sub.periodEnd) : h.nextChargeAt
      const over = sub.status !== 'trialing' || sub.cancelAtPeriodEnd
      if (over || !reminderDue(ends, now)) {
        await prisma.cardHold.update({ where: { id: h.id }, data: over ? { remindedAt: new Date(now) } : { nextChargeAt: ends } })
        continue
      }
      const mine = await prisma.cardHold.updateMany({ where: { id: h.id, remindedAt: null }, data: { remindedAt: new Date(now), nextChargeAt: ends } })
      if (!mine.count) continue
      const mail = trialEndingEmail({ firstName: firstName(h.name), chargeOn: longDay(ends!) })
      try {
        await sendEmail({ accountEmail: ONBOARDING_EMAIL_FROM, fromName: ONBOARDING_EMAIL_FROM_NAME, to: h.email, ...mail })
        sent++
      } catch (err) {
        await prisma.cardHold.update({ where: { id: h.id }, data: { remindedAt: null } })
        console.error(`[card-hold] ${h.id}: the trial-ending email failed: ${reason(err)}`)
      }
    } catch (err) {
      if (!(err instanceof TagadaUnavailable)) throw err
      console.warn(`[card-hold] ${h.id}: no reminder yet: ${err.message}`)
    }
  }
  return sent
}

// --- "May this person onboard?" ----------------------------------------------

/**
 * A sign-up from the page that had its card checked here; null when it didn't (then it's a Whop one). The bank
 * approved their card, so a slow Tagada never keeps them off the form: the team hears about a trial that
 * won't start. Throws TagadaUnavailable.
 */
export async function holdMember(sessionId: string): Promise<WhopMember | NotWhopMember | null> {
  const signupId = sessionId.replace(/^signup_/, '')
  const holds = await prisma.cardHold.findMany({ where: { signupId, mode: 'live' }, orderBy: { createdAt: 'desc' }, take: 20 })
  if (!holds.length) return null
  let h = holds.find((x) => x.state === 'approved') ?? holds[0]
  if (h.state === 'open' || (h.state === 'approved' && !h.subscriptionId)) h = await finishHold(h.id)
  if (h.state !== 'approved') return { valid: false, reason: `card check ${h.state}` }
  const sub = h.subscriptionId ? readTagadaSubscription(await getTagadaSubscriptionRaw(h.subscriptionId)) : null
  if (sub && !['trialing', 'active'].includes(sub.status)) return { valid: false, reason: `subscription ${sub.status}` }
  return { valid: true, email: h.email, name: h.name, phone: h.phone, membershipId: h.subscriptionId ?? h.id, subscriptionStatus: sub?.status ?? 'trialing', trialEnd: sub?.status === 'active' ? null : (sub?.periodEnd ?? h.nextChargeAt?.toISOString() ?? null), livemode: true }
}
