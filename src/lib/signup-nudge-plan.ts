/**
 * The "didn't finish" texts (Ethan and Alex, 2026-11-30): someone types their name, email and
 * phone at free.leadgenisys.com and presses the button, which opens a checkout, but
 * they never put their card in. Half an hour later they get a text, from Ethan: what it costs
 * today (src/lib/signup-offer.ts), here's the link to finish, and if they want to know more first they
 * can book a quick call. Two follow-ups come on days 2 and 5 (Alex, 2026-12-08) unless they've
 * signed up or written back by then.
 *
 * src/lib/stripe-signup-alerts.ts finds these in the five-minute look at Stripe's newest checkouts,
 * src/lib/whop-signup.ts among the starts the page tells the Hub about when it sells on Whop,
 * and sends the texts from Lead Genisys's GHL line, one run per person ever. This file decides which
 * checkouts count, when a text may go, what each says, and which follow-up a run is due for. Pure:
 * the tests load it.
 */
import { digits10, firstName } from './gbp-plan'
import { splitName } from './hl/phone'
import { costsDollar, SIGNUP_OFFER, type SignupOffer } from './signup-offer'
import { isTrialCheckout } from './stripe-onboarding-plan'

/** Straight to the checkout (the home page is the long version, with the trial further down). */
export const FINISH_SIGNUP_URL = 'https://free.leadgenisys.com/signup'
/** The "Book your free strategy call" page: the strategy-call calendar right under the headline. */
export const BOOK_CALL_URL = 'https://contractors.leadgenisys.com'

/** How long after opening the checkout someone counts as not finishing. */
export const NUDGE_AFTER_MS = 30 * 60_000
/** Stripe closes an unfinished checkout after a day; nothing older is texted. */
export const NUDGE_MAX_AGE_MS = 24 * 60 * 60_000

/**
 * The text. Plain characters (straight apostrophes), first name when they typed a person's name.
 * The price-today line answers why most people stop at the card step.
 */
export function signupNudgeText(name: string | null | undefined, offer: SignupOffer = SIGNUP_OFFER): string {
  const first = firstName(name)
  const price = costsDollar(offer) ? "It's $1 for your first 30 days, then $297/mo, cancel anytime:" : "It's $0 today, free for 30 days, cancel anytime:"
  return [
    `Hey ${first || 'there'}, it's Ethan from Lead Genisys. Saw you didn't finish signing up. Let's get you booking more jobs! ${price}`,
    FINISH_SIGNUP_URL,
    '',
    'Questions first? Book a quick call with me:',
    BOOK_CALL_URL,
    '',
    'Reply STOP to opt out.',
  ].join('\n')
}

const DAY_MS = 24 * 60 * 60_000

/**
 * The follow-ups (Alex, 2026-12-08): two more texts to someone who still hasn't finished, this many
 * days after the first text. Each goes in the same hours, once, and never once they've signed up or
 * written back (followUpUnfinishedSignups in src/lib/stripe-signup-alerts.ts).
 */
export const FOLLOW_UP_DAYS = [2, 5]
/** A follow-up the Hub missed by more than this (it was down, say) is passed over, not sent stale. */
export const FOLLOW_UP_GRACE_MS = 2 * DAY_MS

/** Follow-up `step` (0: the day-2 text; 1: the day-5 text, the last one). Same voice and links as the first. */
export function signupFollowUpText(step: number, name: string | null | undefined, offer: SignupOffer = SIGNUP_OFFER): string {
  const hey = `Hey ${firstName(name) || 'there'}, `
  if (step === 0) {
    return [
      `${hey}Ethan again from Lead Genisys. ${costsDollar(offer) ? 'Your trial is still open: $1 for your first 30 days, then $297/mo, cancel anytime.' : 'Your free month is still open: 30 days free, $0 today, cancel anytime.'} Finish signing up here:`,
      FINISH_SIGNUP_URL,
      '',
      'Rather see how it works first? Grab a quick call with me:',
      BOOK_CALL_URL,
      '',
      'Reply STOP to opt out.',
    ].join('\n')
  }
  return [
    `${hey}last one from me (Ethan at Lead Genisys). If booking more jobs is on your list this month, ${costsDollar(offer) ? 'your first 30 days are still $1' : 'your free 30 days is still here'}:`,
    FINISH_SIGNUP_URL,
    '',
    "Or book a quick call and I'll walk you through it:",
    BOOK_CALL_URL,
    '',
    'Reply STOP to opt out.',
  ].join('\n')
}

/**
 * Whether a text may go out now: 11 AM to 8 PM Eastern, which is between 8 AM and 9 PM local time
 * everywhere in the mainland US (the Hub doesn't know their time zone). Outside it, the text waits
 * for 11 AM.
 */
export function nudgeHoursOk(now: number = Date.now()): boolean {
  const hour = Number(new Date(now).toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }))
  return hour >= 11 && hour < 20
}

export type Unfinished = { sessionId: string; customerId: string; openedAt: string }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const idOf = (v: unknown): string | null => (typeof v === 'string' ? str(v) : isObj(v) ? str(v.id) : null)

/**
 * From Stripe's list of newest checkouts: the people who opened a live trial checkout at or after
 * `sinceMs`, at least half an hour and at most a day before `now`, and haven't finished one. One
 * per customer (the signup page makes one customer per email, and a fresh checkout each time they
 * press Start Free Trial); anyone with a completed checkout in the list is left out.
 */
export function unfinishedCheckouts(list: unknown, o: { sinceMs: number; now?: number }): Unfinished[] {
  const now = o.now ?? Date.now()
  const items = isObj(list) && Array.isArray(list.data) ? list.data.filter(isObj) : []
  const trials = items.filter((s) => isTrialCheckout(s) && s.livemode === true)
  const finished = new Set(trials.filter((s) => str(s.status) === 'complete').map((s) => idOf(s.customer)).filter((c): c is string => !!c))
  const out = new Map<string, Unfinished>()
  for (const s of trials) {
    const id = str(s.id)
    const customerId = idOf(s.customer)
    const created = typeof s.created === 'number' ? s.created * 1000 : NaN
    if (!id || !customerId || !Number.isFinite(created) || str(s.status) !== 'open') continue
    if (created < o.sinceMs || now - created < NUDGE_AFTER_MS || now - created > NUDGE_MAX_AGE_MS) continue
    if (finished.has(customerId)) continue
    const seen = out.get(customerId)
    // The newest checkout is the one they last tried.
    if (!seen || Date.parse(seen.openedAt) < created) out.set(customerId, { sessionId: id, customerId, openedAt: new Date(created).toISOString() })
  }
  return [...out.values()]
}

export type NudgePlan =
  | {
      send: true
      /** +1 and ten digits. */
      to: string
      message: string
      /** For the GHL contact, used only when GHL has nobody at this number yet. */
      firstName: string | null
      lastName: string | null
    }
  | { send: false; why: string }

/** Whether the text goes and where: `phone` and `name` are what they typed on the signup page. */
export function planSignupNudge(o: { phone: string | null | undefined; name: string | null | undefined; offer?: SignupOffer }): NudgePlan {
  const typed = (o.phone ?? '').trim()
  if (!typed) return { send: false, why: 'there is no phone number on the sign-up' }
  const ten = digits10(typed)
  if (!ten) return { send: false, why: `the phone number they typed (${typed.slice(0, 24)}) isn't a US number` }
  const { firstName: first, lastName } = splitName(o.name)
  return { send: true, to: `+1${ten}`, message: signupNudgeText(o.name, o.offer), firstName: first, lastName }
}

/** +1 and ten digits for a US number, however they typed it; null for anything else. */
export function signupPhoneKey(phone: string | null | undefined): string | null {
  const ten = digits10(phone)
  return ten ? `+1${ten}` : null
}

/**
 * One person's run of texts, kept by the Hub from the first text on (AppSetting
 * stripe.nudgeSeq:<customer id> while it runs, stripe.nudgeDone:<customer id> with why once it's over).
 * Someone who started on Whop has no customer yet: their id is whop:<email>.
 */
export type NudgeSequence = {
  v: 1
  customerId: string
  /** The checkout that started it. */
  sessionId: string
  /** +1 and ten digits. */
  to: string
  /** What they typed on the signup page, for the greeting. */
  name: string | null
  firstName: string | null
  lastName: string | null
  /** The GHL contact the texts go to, for seeing whether they wrote back (null when GHL didn't say). */
  contactId: string | null
  /** When each text went out (or was tried), the first text first. */
  sent: string[]
  /** Follow-ups passed over, and why. */
  skipped: { step: number; why: string }[]
}

/** A stored run, or null when the row can't be read (then it's closed, never texted). */
export function readNudgeSequence(raw: unknown): NudgeSequence | null {
  let v: unknown = raw
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!isObj(v) || v.v !== 1) return null
  const customerId = str(v.customerId)
  const to = str(v.to)
  const sent = Array.isArray(v.sent) ? v.sent : []
  if (!customerId || !to || !sent.length || !sent.every((s) => typeof s === 'string' && Number.isFinite(Date.parse(s)))) return null
  const skipped = Array.isArray(v.skipped) ? v.skipped.filter(isObj).filter((s) => Number.isInteger(s.step)).map((s) => ({ step: s.step as number, why: str(s.why) ?? '' })) : []
  return { v: 1, customerId, sessionId: str(v.sessionId) ?? '', to, name: str(v.name), firstName: str(v.firstName), lastName: str(v.lastName), contactId: str(v.contactId), sent: sent as string[], skipped }
}

export type FollowUpNext =
  | { kind: 'send'; step: number }
  | { kind: 'skip'; step: number; why: string }
  | { kind: 'wait'; dueAt: string }
  | { kind: 'done' }

/**
 * What a run is due for at `now`: the next follow-up once its day has come (and for the grace after
 * it), passing it over when the Hub missed its day by more than the grace, waiting until then, and
 * done once every follow-up has gone out or been passed over. Days count from the first text.
 */
export function nextFollowUp(seq: Pick<NudgeSequence, 'sent' | 'skipped'>, now: number = Date.now()): FollowUpNext {
  const handled = Math.max(0, seq.sent.length - 1) + seq.skipped.length
  if (handled >= FOLLOW_UP_DAYS.length) return { kind: 'done' }
  const first = Date.parse(seq.sent[0] ?? '')
  if (!Number.isFinite(first)) return { kind: 'done' }
  const due = first + FOLLOW_UP_DAYS[handled] * DAY_MS
  if (now < due) return { kind: 'wait', dueAt: new Date(due).toISOString() }
  if (now > due + FOLLOW_UP_GRACE_MS) return { kind: 'skip', step: handled, why: `its day (${new Date(due).toISOString().slice(0, 10)}) was more than ${FOLLOW_UP_GRACE_MS / DAY_MS} days ago` }
  return { kind: 'send', step: handled }
}
