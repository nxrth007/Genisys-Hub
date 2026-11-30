/**
 * The "didn't finish" text (Ethan and Alex, 2026-11-30): someone types their name, email and
 * phone at free.leadgenisys.com and presses Start Free Trial, which opens a Stripe checkout, but
 * they never put their card in. Half an hour later they get one text, from Ethan: the trial is $0
 * today and free for 30 days, here's the link to finish, and if they want to know more first they
 * can book a quick call.
 *
 * src/lib/stripe-signup-alerts.ts finds these in the five-minute look at Stripe's newest checkouts
 * and sends the text from Lead Genisys's GHL line, once per person ever. This file decides which
 * checkouts count, when a text may go, and what it says. Pure: the tests load it.
 */
import { digits10, firstName } from './gbp-plan'
import { splitName } from './hl/phone'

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
 * The $0-today line answers why most people stop at the card step.
 */
export function signupNudgeText(name: string | null | undefined): string {
  const first = firstName(name)
  return [
    `Hey ${first || 'there'}, it's Ethan from Lead Genisys. Saw you didn't finish signing up. Let's get you booking more jobs! It's $0 today, free for 30 days, cancel anytime:`,
    FINISH_SIGNUP_URL,
    '',
    'Questions first? Book a quick call with me:',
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
  const trials = items.filter((s) => str(s.mode) === 'subscription' && s.livemode === true)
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
export function planSignupNudge(o: { phone: string | null | undefined; name: string | null | undefined }): NudgePlan {
  const typed = (o.phone ?? '').trim()
  if (!typed) return { send: false, why: 'there is no phone number on the sign-up' }
  const ten = digits10(typed)
  if (!ten) return { send: false, why: `the phone number they typed (${typed.slice(0, 24)}) isn't a US number` }
  const { firstName: first, lastName } = splitName(o.name)
  return { send: true, to: `+1${ten}`, message: signupNudgeText(o.name), firstName: first, lastName }
}
