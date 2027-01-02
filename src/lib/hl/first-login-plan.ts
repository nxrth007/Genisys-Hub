/**
 * A new client's first login to Genisys OS (Alex, 2027-01-01: "there's never a point in time where during
 * that process a Genisys OS account gets created for them and has them login"). Their sub-account was
 * already made a minute or two after the onboarding form; until now their login waited for the first
 * site update. Now one private link, /login/start/<token>, goes three ways: the button on the form's
 * "You're in" page, a text and an email. It opens before the account is ready (the page waits for it)
 * and keeps working until they've chosen a password.
 *
 * The decisions and the words, pure (tests load it); ./first-login.ts does it.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'

/** One per client (AppSetting). */
export const FIRST_LOGIN_KEY = 'hl.firstLogin:'
/** "true" when it's switched on (AppSetting). */
export const FIRST_LOGIN_ON_KEY = 'hl.firstLogin.on'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

/** How long the link can choose a password. An invite's 7 days ran out on people before they got to it. */
export const START_LINK_MS = 30 * DAY
/** A form the Hub only hears about later than this gets a login but no text or email: "thanks for the form" days on reads wrong. */
export const TELL_WINDOW_MS = 6 * 60 * MINUTE
/** An account normally takes up to two minutes (Claude tidies the answers first). Past this, something cut it off: make it. */
export const ACCOUNT_LATE_MS = 4 * MINUTE

/** How one of the two messages went. */
export type Told = { to: string; ok: boolean; detail: string | null }

export type FirstLogin = {
  v: 1
  /** In the link's signature: a new one would end every link sent before. */
  nonce: string
  /** When the form came in (ISO). */
  at: string
  /** waiting: no account yet. telling: the login is made and the messages are going out. done: nothing left to do. */
  state: 'waiting' | 'telling' | 'done'
  /** What they sign in with, once the login is made. */
  email: string | null
  text: Told | null
  mail: Told | null
  /** Why there's no login, or why nothing was sent. */
  why: string | null
}

export function readFirstLogin(raw: string | null | undefined): FirstLogin | null {
  try {
    const r = JSON.parse(raw ?? '') as Partial<FirstLogin> | null
    if (!r || r.v !== 1 || typeof r.nonce !== 'string' || !r.nonce || typeof r.at !== 'string' || !Number.isFinite(Date.parse(r.at))) return null
    if (r.state !== 'waiting' && r.state !== 'telling' && r.state !== 'done') return null
    return { v: 1, nonce: r.nonce, at: r.at, state: r.state, email: typeof r.email === 'string' ? r.email : null, text: r.text ?? null, mail: r.mail ?? null, why: typeof r.why === 'string' ? r.why : null }
  } catch {
    return null
  }
}

// ---------------------------------------------------------------------------
// The link: <clientId>.<signature>, so nothing that opens an account is stored
// ---------------------------------------------------------------------------

export function startToken(clientId: string, nonce: string, secret: string): string {
  return `${clientId}.${createHmac('sha256', secret).update(`first-login:${clientId}:${nonce}`).digest('base64url').slice(0, 32)}`
}

/** Whose link it says it is: only for finding the record, never proof. */
export function startTokenClient(token: string): string | null {
  return /^([A-Za-z0-9_-]{8,64})\.[A-Za-z0-9_-]{32}$/.exec(token)?.[1] ?? null
}

export function checkStartToken(token: string, nonce: string, secret: string): boolean {
  const clientId = startTokenClient(token)
  if (!clientId) return false
  const expected = Buffer.from(startToken(clientId, nonce, secret))
  const given = Buffer.from(token)
  return expected.length === given.length && timingSafeEqual(expected, given)
}

export const startLinkExpired = (r: FirstLogin, now: number): boolean => now - Date.parse(r.at) > START_LINK_MS
export const tooLateToTell = (r: FirstLogin, now: number): boolean => now - Date.parse(r.at) > TELL_WINDOW_MS
export const accountLate = (r: FirstLogin, now: number): boolean => now - Date.parse(r.at) > ACCOUNT_LATE_MS

// ---------------------------------------------------------------------------
// The words
// ---------------------------------------------------------------------------

/** `link` null: they chose a password before (a second business), so they're only told where to sign in. */
export type FirstLoginWords = { firstName: string; email: string; link: string | null; signInUrl: string }

/** Plain characters only (straight apostrophes), so it stays the cheap SMS encoding. */
export function firstLoginText(o: FirstLoginWords): string {
  const open = `Hey ${o.firstName || 'there'}, it's Lead Genisys. We got your onboarding form, thanks! Your Genisys OS account is ready. It's where your leads, texts and calendar will show up once your website is live.`
  if (!o.link) return `${open}\n\nSign in with ${o.email} and the password you already use:\n${o.signInUrl}`
  return `${open}\n\nChoose your password here:\n${o.link}\n\nAfter that, sign in any time at ${o.signInUrl} with ${o.email}`
}

export function firstLoginEmail(o: FirstLoginWords): { subject: string; body: string } {
  const open = [
    `Hi ${o.firstName || 'there'},`,
    `Thanks for filling out your onboarding form. We're building your website and setting up your system now.`,
    `Your Genisys OS account is ready too. It's where your leads, texts and calendar will be, all in one place.`,
  ]
  const how = o.link
    ? [`**[Choose your password](${o.link})**`, `After that, sign in any time at ${o.signInUrl} with ${o.email}.`]
    : [`**[Sign in to Genisys OS](${o.signInUrl})**`, `Use ${o.email} and the password you already have.`]
  return {
    subject: 'Your Genisys OS login',
    body: [...open, ...how, `It will look empty at first. Leads start showing up once your website is live.`, `Questions? Just reply to this email.`, 'Alex\nLead Genisys'].join('\n\n'),
  }
}

/** To Alex and Ethan when the client didn't hear about their login, so somebody tells them. */
export function firstLoginTroubleText(o: { business: string; why: string; link: string }): string {
  return `Genisys: ${o.business} filled out onboarding, but their Genisys OS login didn't reach them. ${o.why} ${o.link}`
}
