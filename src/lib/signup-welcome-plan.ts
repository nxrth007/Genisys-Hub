/**
 * The welcome text (Alex, 2026-11-30): the moment someone signs up at free.leadgenisys.com and puts
 * their card in (Stripe's checkout completes), they get a text thanking them, saying we're looking
 * forward to onboarding them, with the onboarding form's link in case they need to come back to it.
 * The signup page already sends them straight to the form; the text keeps the link on their phone.
 *
 * src/lib/stripe-signup-alerts.ts sends it once per checkout, with the team's sign-up text, from
 * Lead Genisys's GHL line. This file decides whether it goes, to which number, and what it says.
 * Pure: the tests load it.
 */
import { digits10, firstName } from './gbp-plan'
import { splitName } from './hl/phone'

/**
 * The onboarding form. Opened without the checkout's link it asks for the email they signed up
 * with and checks Stripe, so this plain address is enough for coming back.
 */
export const ONBOARDING_FORM_URL = 'https://clientonboarding.leadgenisys.com/'

/**
 * A sign-up the Hub only hears about later than this gets no welcome text: "thanks for signing up"
 * hours afterwards, possibly in the night, reads wrong. It happens only when the Hub was down; the
 * team's sign-up text then says the welcome didn't go, so someone can text them.
 */
export const WELCOME_WINDOW_MS = 6 * 60 * 60_000

/** The text. Plain characters only (straight apostrophes), so it stays the cheap SMS encoding. */
export function signupWelcomeText(name: string | null | undefined): string {
  const first = firstName(name)
  return `Hi ${first || 'there'}, thanks for signing up with Lead Genisys! We're looking forward to onboarding you. If you need to come back to your onboarding form later, it's here: ${ONBOARDING_FORM_URL} Reply STOP to opt out.`
}

export type WelcomePlan =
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

/**
 * Whether the welcome text goes and where. `phone` is what they typed on the signup page (any US
 * format); `name` is their full name; `signedUpAt` is when the checkout completed (ISO), unknown
 * counting as just now.
 */
export function planSignupWelcome(o: { phone: string | null | undefined; name: string | null | undefined; signedUpAt: string | null | undefined; now?: number }): WelcomePlan {
  const typed = (o.phone ?? '').trim()
  if (!typed) return { send: false, why: 'there is no phone number on the sign-up' }
  const ten = digits10(typed)
  if (!ten) return { send: false, why: `the phone number they typed (${typed.slice(0, 24)}) isn't a US number` }
  const at = o.signedUpAt ? Date.parse(o.signedUpAt) : NaN
  if (Number.isFinite(at) && (o.now ?? Date.now()) - at > WELCOME_WINDOW_MS) {
    return { send: false, why: 'the Hub heard about the sign-up more than 6 hours after it happened' }
  }
  const { firstName: first, lastName } = splitName(o.name)
  return { send: true, to: `+1${ten}`, message: signupWelcomeText(o.name), firstName: first, lastName }
}
