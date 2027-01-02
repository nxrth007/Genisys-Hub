/**
 * "Send Site Update" in a client's Sites folder (Alex, 2026-11-25): once their site is live on its
 * own domain, a text to the owner from Lead Genisys's GHL sub-account with the link to the first
 * draft, their Delivery Packet (2026-12-10, src/lib/delivery-packet) and their Genisys OS login.
 * The decisions, pure (tests load it); ./site-update.ts does it.
 */
import { packetLines } from '../delivery-packet/plan'
import { EMAIL_RE, digits10, firstName, listingVerdict, ownHost, showsTheirSite, theirListing, type MapsLookup } from '../gbp-plan'
import { emailList, phoneList } from './phone'

/** Each client's sends, last 20 (AppSetting). */
export const SITE_UPDATE_LOG_KEY = 'hl.siteUpdate:'

/** Addresses a site has before its own domain is connected, and the Hub's own. */
const NOT_THEIRS = /(^|\.)(lovable\.app|lovableproject\.com|onrender\.com)$/i
const OUR_EMAIL = /@(?:leadgenisys|peakfinitylabs)\.com$/i
const TOLL_FREE = /^8(?:00|33|44|55|66|77|88)/

/** "https://www.acmeroofing.com/" → "acmeroofing.com"; null when blank, unreadable, or not their own domain yet. */
export function ownDomain(siteUrl: string | null | undefined): string | null {
  const raw = (siteUrl ?? '').trim()
  if (!raw) return null
  try {
    const host = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname.replace(/^www\./, '')
    return host && !NOT_THEIRS.test(host) ? host : null
  } catch {
    return null
  }
}

/** The button shows once the site is live (the Clients page has its link) on their own domain. */
export function siteUpdateReady(c: { siteUrl: string | null | undefined; archivedAt?: unknown }): { ready: boolean; why: string | null } {
  if (c.archivedAt) return { ready: false, why: 'This client is archived.' }
  if (!(c.siteUrl ?? '').trim()) return { ready: false, why: 'The site isn’t live yet: add the site link on Clients once it is.' }
  if (!ownDomain(c.siteUrl)) return { ready: false, why: 'The site is still on its Lovable address: connect their domain first.' }
  return { ready: true, why: null }
}

export type OwnerContactFacts = {
  /** Their Genisys OS Business Profile: where the owner's own alerts go. */
  profile: { ownerFirstName?: string | null; ownerName?: string | null; notifyPhone?: string | null; notifyEmail?: string | null }
  contactName: string | null
  contactPhone: string | null
  contactEmail: string | null
  /** The onboarding form's answers. */
  intake: { fullName: string | null; customerPhone: string | null; leadEmail: string | null } | null
  /** Numbers that are never the owner's: the team's own, and the business's Genisys OS numbers. */
  notOwner: string[]
}

/** A person's name as typed, spaces tidied, and one typed all in one case put in name case ("maria lopez" → "Maria Lopez"). Blank for a company name. */
function personName(raw: string | null | undefined): string {
  const s = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (!firstName(s)) return ''
  return s === s.toLowerCase() || s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_m, before: string, letter: string) => before + letter.toUpperCase()) : s
}

/**
 * Who the owner is: where their Genisys OS alerts go first, then the contact on Clients, then the
 * onboarding form. Never our own phones or emails, nor a toll-free line. The first name to greet them
 * by, and their full name (My Staff's first person, src/lib/hl/staff.ts), are blank when none of the
 * names is a person's.
 */
export function ownerContact(f: OwnerContactFacts): { phone: string | null; email: string | null; firstName: string; name: string } {
  const skip = new Set(f.notOwner.map(digits10).filter(Boolean))
  const phones = [...phoneList(f.profile.notifyPhone), f.contactPhone, f.intake?.customerPhone].map(digits10).filter((d) => d.length === 10 && !skip.has(d) && !TOLL_FREE.test(d))
  const emails = [...emailList(f.profile.notifyEmail), f.contactEmail, f.intake?.leadEmail].map((e) => (e ?? '').trim().toLowerCase()).filter((e) => EMAIL_RE.test(e) && !OUR_EMAIL.test(e))
  return {
    phone: phones[0] ?? null,
    email: emails[0] ?? null,
    firstName: firstName(f.profile.ownerFirstName) || firstName(f.profile.ownerName) || firstName(f.contactName) || firstName(f.intake?.fullName),
    name: personName(f.profile.ownerName) || personName(f.contactName) || personName(f.intake?.fullName) || personName(f.profile.ownerFirstName),
  }
}

/** `link` null: they've already chosen a password (from the onboarding form, say), so they're only told where to sign in. */
export type SiteUpdateLogin = { link: string | null; email: string; signInUrl: string }

/** Alex's words (2026-11-25), the site link on its own line: what the message box starts with. */
export function siteUpdateBody(o: { firstName: string; siteUrl: string }): string {
  return [
    `Hey ${o.firstName || 'there'}. We've got the first draft of your website ready for you to preview here:`,
    o.siteUrl,
    '',
    "The forms on the website won't work for a few days. It's still a work in progress, so let us know what changes you'd like to make!",
    '',
    'We are working on your SEO (which will drive leads to your site) and will keep you updated.',
    '',
    'If you want to send any images of your work to showcase on your site, please text them here, or email them to alex@leadgenisys.com.',
    '',
    'Please text us all changes, questions, and concerns. Thanks!',
  ].join('\n')
}

/** The login lines, always the Hub's: their link is made only when the text goes. */
export function siteUpdateLoginLines(login: SiteUpdateLogin): string {
  if (!login.link) return ['Your Genisys OS login (your leads, texts and calendar in one place): sign in any time with the password you chose:', `${login.signInUrl} with ${login.email}`].join('\n')
  return ['Your Genisys OS login (your leads, texts and calendar in one place): set your password here, the link works for 7 days:', login.link, `Then sign in any time at ${login.signInUrl} with ${login.email}`].join('\n')
}

/**
 * A message someone writes themselves, at most this long: the packet's link and their login go after
 * it (about 500 characters together), and a text tops out near 1,600.
 */
export const SITE_UPDATE_BODY_MAX = 1000
/** With the Google step after it (about 300 more), the message itself has to be shorter to fit one text. */
export const SITE_UPDATE_BODY_MAX_GOOGLE = 700
export const siteUpdateBodyMax = (google: boolean): number => (google ? SITE_UPDATE_BODY_MAX_GOOGLE : SITE_UPDATE_BODY_MAX)

// ---------------------------------------------------------------------------
// The Google step (Alex, 2026-12-29: "why don't we add to that site update text telling them what to do")
// ---------------------------------------------------------------------------

/**
 * What the owner still has to do on Google, which only they can:
 *   setup: no profile yet → their setup page (/gbp-setup/<token>: every answer written, and the video)
 *   claim: Google Maps already lists them → the same page, which has them claim it
 *   link:  they have a profile → put the new site on it
 */
export type GoogleStepKind = 'setup' | 'claim' | 'link'
export type GoogleStep = {
  kind: GoogleStepKind | null
  /** Whether it goes unless someone says otherwise. */
  on: boolean
  /** For the person sending it: why this one, or why there's none. */
  why: string
}

export type GoogleStepFacts = {
  siteUrl: string | null
  /** The onboarding form's "Do you have a Google Business Profile?". */
  says: 'yes' | 'no' | null
  /** Where they stand on the Google Profiles board (its effectiveStatus). */
  status: string | null
  /** They finished their setup page. */
  finished: boolean
  lookup: MapsLookup | null
  /** What must never go out whoever presses (sendCheck's `content`: "No" isn't a business name). */
  content: string | null
  /** An earlier site update already carried it. */
  sentBefore: boolean
}

export function googleStep(f: GoogleStepFacts): GoogleStep {
  const none = (why: string): GoogleStep => ({ kind: null, on: false, why })
  const verdict = listingVerdict(f.lookup)
  if (showsTheirSite(verdict.listings, f.siteUrl)) return none('Their Google profile already links to this site.')
  if (f.finished || f.status === 'verified' || f.status === 'created') return none('They’ve set up their Google profile.')
  const step = (kind: GoogleStepKind, why: string, on = true): GoogleStep => ({ kind, on: on && !f.sentBefore, why: f.sentBefore ? `${why} An earlier site update already told them.` : why })
  const theirs = verdict.listings.filter(theirListing)
  // A Facebook page isn't a website of theirs (ownHost leaves those out).
  const other = theirs.map((l) => ownHost(l.website)).find(Boolean) ?? null
  const has = f.says === 'yes' || f.status === 'has_profile'
  // A person's "needs one" on the board outranks the form's Yes, as it does for the setup page itself.
  const needs = f.status === 'needed' || f.status === 'existing' || f.status === 'verifying'
  if (!needs && (has || other)) {
    // Swapping a working site of their own for ours is their call and ours to raise, so never on by itself.
    if (other) return step('link', `Their Google profile links to ${other}. Tick this to have them change it to the new site.`, false)
    return step('link', theirs.length ? 'Their Google profile has no website on it.' : 'They told us they have a Google profile.')
  }
  if (f.content) return none(f.content)
  return verdict.kind === 'claim' ? step('claim', 'Google Maps already lists them, so they claim it.') : step('setup', 'They don’t have a Google profile yet.')
}

/** The step's lines in the text: plain SMS characters only, so the whole text stays cheap. `link`: their setup page. */
export function googleStepLines(kind: GoogleStepKind, o: { link: string; siteUrl: string }): string {
  if (kind === 'link') return `One more thing, and it's a big one: once you're happy with the site, put it on your Google Business Profile, so people who find you on Google Maps land on it. In the Google Maps app tap Business, then Edit profile, make ${o.siteUrl} your website, and tap Save.`
  const ask = kind === 'claim' ? 'claim your listing on Google Maps. Google already has you on there' : 'get your business on Google Maps with a Google Business Profile'
  return [`One more thing, and it's a big one: ${ask}. It's how people nearby find and call you. We wrote every answer for you and there's a short video to follow. It takes about 10 minutes:`, o.link].join('\n')
}

/**
 * The message as the person sending it wrote it (Alex, 2026-11-28: "let me edit that text message … that way I
 * can just modify the message to have it say what I need it to say"): line breaks tidied, never blank or too long.
 */
export function checkBody(raw: string, google = false): { body: string } | { error: string } {
  const max = siteUpdateBodyMax(google)
  const body = raw
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((l) => l.trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  if (!body) return { error: 'The message is empty. Write it, or put the usual one back.' }
  if (body.length > max) return { error: `Keep the message under ${max.toLocaleString('en-US')} characters (it’s ${body.length.toLocaleString('en-US')})${google ? ', or untick the Google step' : ''}: the ${google ? 'Google step, the ' : ''}packet’s link and their login go after it, and a text tops out near 1,600.` }
  return { body }
}

/**
 * The email copy (Alex, 2026-12-14: "Yes, add email"): the same words as the text, from Alex's own inbox
 * (the onboarding emails' sender), so a reply with photos of their work reaches him.
 */
export const SITE_UPDATE_EMAIL_FROM = 'alex@leadgenisys.com'
export const SITE_UPDATE_EMAIL_FROM_NAME = 'Alex at Lead Genisys'
export const siteUpdateEmailSubject = (business: string): string => `Your website update for ${business}`

/** Where the email copy goes: a real address, and never one of ours. */
export function checkEmailTo(raw: string | null | undefined): { email: string } | { error: string } {
  const email = (raw ?? '').trim().toLowerCase()
  if (!EMAIL_RE.test(email)) return { error: 'Add the owner’s email for the email copy, or untick it.' }
  if (OUR_EMAIL.test(email)) return { error: `${email} is a Genisys address, not the owner’s.` }
  return { email }
}

/**
 * The text: the message (Alex's words unless someone wrote their own), then the Google step's lines and the
 * Delivery Packet's link when they go, then their login when one goes with it.
 */
export function siteUpdateText(o: { firstName: string; siteUrl: string; login: SiteUpdateLogin | null; body?: string | null; google?: string | null; packet?: string | null }): string {
  const body = o.body ?? siteUpdateBody(o)
  return [body, o.google ?? null, o.packet ? packetLines(o.packet) : null, o.login ? siteUpdateLoginLines(o.login) : null].filter((part): part is string => !!part).join('\n\n')
}

/**
 * One send. `message` is the message as written when someone changed it (never the login link);
 * `packet`: the Delivery Packet went with it; `google`: which Google step did.
 */
export type SiteUpdateSent = { at: string; to: string; by: string; login: string | null; ok: boolean; detail: string | null; message?: string; packet?: boolean; google?: GoogleStepKind; email?: SiteUpdateEmailed }

/** The email copy of a send: where it went, and whether it did. */
export type SiteUpdateEmailed = { to: string; ok: boolean; detail: string | null }

export function readSentLog(raw: string | null | undefined): SiteUpdateSent[] {
  try {
    const v = JSON.parse(raw ?? '') as unknown
    return Array.isArray(v) ? v.filter((x): x is SiteUpdateSent => !!x && typeof x === 'object' && typeof (x as SiteUpdateSent).at === 'string' && typeof (x as SiteUpdateSent).to === 'string') : []
  } catch {
    return []
  }
}

/** GET /api/clients/:id/site-update. */
export type SiteUpdateView = {
  ready: boolean
  why: string | null
  business: string
  firstName: string
  siteUrl: string | null
  /** The owner's number (10 digits) and email as the Hub knows them; changed in the preview if wrong. */
  to: string | null
  email: string | null
  /** They have a Genisys OS sub-account, so a login can go in the text. */
  canLogin: boolean
  /** Emails that already have a login there. */
  logins: string[]
  /** The ones of those who've chosen a password: the text only says where to sign in. */
  passworded: string[]
  signInUrl: string
  /** What they still have to do on Google, and their setup page's link isn't made until it goes. */
  google: GoogleStep
  last: SiteUpdateSent | null
}

export const prettyPhone = (n: string): string => {
  const d = digits10(n)
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : n
}
