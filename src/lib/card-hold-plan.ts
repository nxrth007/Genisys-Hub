/**
 * The $1 card check for the free trial on Tagada: the rules (src/lib/card-hold.ts does the steps).
 *
 *   right   the bank approves $1 → we see it's approved and nothing was collected → we cancel it →
 *           Tagada says it's cancelled. Then the 30 free days start on that card.
 *   wrong   collecting the $1 and refunding it, keeping it held for the month, or taking any of the
 *           $297 against it.
 *
 * Prepaid cards are refused before the bank is asked. Pure: tests/card-hold.test.mjs loads it.
 */
import { shortDate } from './stripe-onboarding-plan'

export const HOLD_CENTS = 100
export const TRIAL_DAYS = 30

type Obj = Record<string, unknown>
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

// --- The card ----------------------------------------------------------------

export type HeldCard = { id: string; funding: string | null; brand: string | null; last4: string | null }

export function readCard(raw: unknown): HeldCard | null {
  const m = obj(raw)
  const id = str(m.id)
  const card = obj(m.card)
  return id ? { id, funding: str(card.funding)?.toLowerCase() ?? null, brand: str(card.brand), last4: str(card.last4) } : null
}
/** A card Tagada can't name is let in, and the team's text says so: a real client is never shut out by a missing word. */
export const isPrepaid = (c: HeldCard | null): boolean => !!c?.funding && /prepaid|gift/.test(c.funding)

// --- What the bank said ------------------------------------------------------

export type BankAnswer =
  /** Approved, $1, nothing collected: now it has to be cancelled. */
  | { is: 'approved'; instrument: string | null }
  | { is: 'waiting' }
  | { is: 'declined'; reason: string | null }
  | { is: 'cancelled' }
  /** Money moved, or it isn't the $1 we asked for. Nobody is signed up on it, and the team hears at once. */
  | { is: 'wrong'; why: string }

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`

export function readAnswer(raw: unknown, store: string): BankAnswer {
  const p = obj(raw)
  const captured = typeof p.amount_captured === 'number' ? p.amount_captured : null
  const status = str(p.status)
  if (captured !== null && captured > 0) return { is: 'wrong', why: `Tagada says ${dollars(captured)} was collected` }
  if (status === 'succeeded') return { is: 'wrong', why: 'Tagada says it was collected' }
  if (status === 'canceled') return { is: 'cancelled' }
  if (status === 'failed') return { is: 'declined', reason: str(obj(p.last_outcome).reason) }
  if (status !== 'requires_capture') return { is: 'waiting' }
  // Approved, but only "nothing collected" said out loud counts.
  if (captured !== 0) return { is: 'wrong', why: "Tagada doesn't say what was collected" }
  if (p.amount !== HOLD_CENTS || p.currency !== 'USD' || p.store !== store) return { is: 'wrong', why: 'it isn’t the $1 we asked for' }
  return { is: 'approved', instrument: str(p.payment_method) }
}
/** Cancelled, and nothing was collected. */
export const isReleased = (raw: unknown): boolean => obj(raw).status === 'canceled' && !(Number(obj(raw).amount_captured) > 0)

// --- What the person reads on the page ---------------------------------------

export const PREPAID_WORDS = "Prepaid and gift cards can't be used for the free trial. Please use a regular credit or debit card."
export const TRY_LATER_WORDS = "We couldn't check your card just now. Nothing was charged. Please try again in a minute."
export const START_OVER_WORDS = 'Something went wrong. Please refresh the page and try again.'
export const TOO_MANY_WORDS = 'Too many tries with this sign-up. Please wait a while, or email ethan@leadgenisys.com and we’ll help.'

export function declinedWords(reason: string | null): string {
  if (reason === 'expired_card') return 'That card has expired. Please use a different one.'
  if (reason === 'invalid_card_number') return "That card number doesn't look right. Please check it and try again."
  if (reason === 'authentication_required' || reason === 'sca_required') return "Your bank's security check wasn't finished. Please try again, or use a different card."
  return "Your bank didn't approve this card, so nothing was charged. Please try a different card, or call your bank and try again."
}

// --- What the team reads -----------------------------------------------------

type Who = { name: string | null; email: string | null }
const whom = (o: Who): string => `${o.name ?? o.email ?? 'Someone'}${o.name && o.email ? ` (${o.email})` : ''}`

export function freeTrialText(o: Who & { nextCharge: string | null; worry: string | null; cardUnknown: boolean; welcomeMissed: string | null; link: string }): string {
  const next = shortDate(o.nextCharge)
  return `Genisys: New sign-up! ${whom(o)} started the 30-day free trial on Tagada${!o.worry && next ? `; the $297 charge is ${next}` : ''}.${o.worry ? ` ${o.worry}` : ''}${o.cardUnknown ? " Tagada didn't say if their card is prepaid." : ''}${o.welcomeMissed ? ` Their welcome text didn't go out: ${o.welcomeMissed}.` : ''} ${o.link}`
}

export type Trouble = 'collected' | 'not_cancelled' | 'no_trial'
export function troubleText(what: Trouble, o: Who & { why: string | null; link: string }): string {
  const why = o.why ? ` (${o.why.replace(/[.\s]+$/, '')})` : ''
  if (what === 'collected') return `Genisys: Check the $1 card check for ${whom(o)} in Tagada now: it should only be approved and cancelled, never collected${why}. Their trial was not started. ${o.link}`
  if (what === 'not_cancelled') return `Genisys: The $1 hold on the card of ${whom(o)} hasn't cancelled yet${why}. Nothing was collected, and the Hub keeps trying. To do it by hand: Tagada, Payments, open it, Cancel. ${o.link}`
  return `Genisys: ${whom(o)} signed up and their bank approved the card, but Tagada didn't start the trial${why}. The Hub keeps trying. Without it their $297 won't be charged, so check before building. ${o.link}`
}

// --- The email before the first $297 -----------------------------------------

export const REMIND_DAYS = 7
const DAY = 24 * 60 * 60_000

/** "February 3", Eastern. */
export const longDay = (d: Date): string => d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'America/New_York' })

export function reminderDue(nextChargeAt: Date | null, now: number): boolean {
  if (!nextChargeAt) return false
  const left = nextChargeAt.getTime() - now
  return left > 0 && left <= REMIND_DAYS * DAY
}

export function trialEndingEmail(o: { firstName: string | null; chargeOn: string }): { subject: string; body: string } {
  return {
    subject: `Your free trial ends ${o.chargeOn}`,
    body: [
      `Hi ${o.firstName || 'there'},`,
      `Your 30-day free trial with Lead Genisys ends on ${o.chargeOn}. On that day the card you signed up with is charged $297 for your first month, and then $297 every month until you cancel.`,
      `Happy with everything? There's nothing to do.`,
      `Want to cancel? Just reply "cancel" to this email before ${o.chargeOn} and you won't be charged. Questions, or something you'd like changed? Reply and tell us.`,
      'Alex\nLead Genisys',
    ].join('\n\n'),
  }
}
