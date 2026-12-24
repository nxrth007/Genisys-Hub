/**
 * Who counts as a lead (Alex, 2026-12-23: "an honest lead count"). Every number that says "leads" in
 * Genisys OS and on a client's own page reads this, so they agree.
 *
 * A lead is a customer who reached out through the client's website, booking page or business number and
 * said who they are or what they want. On 2026-12-23 client sub-accounts held 55 contacts: 13 were leads,
 * 23 were callers who left no name, and the rest were owners trying their own form, our tests, pitches and
 * one added by hand. Counting contacts said 48.
 *
 * Pure (tests load it); ./real-leads.ts reads the database.
 */
import { digits10 } from '../gbp-plan'

export type LeadKind =
  /** A customer: they filled in the form or chat, booked, texted, or called and we know their name. */
  | 'lead'
  /** Called, and that's all anyone knows. Could be a customer; nobody can say. */
  | 'caller'
  /** The owner, their staff or us trying it out. */
  | 'test'
  /** A sales pitch the spam screen or a person tagged. */
  | 'spam'
  /** Typed in or imported: not somebody the system brought in. */
  | 'added'
  /** Tagged "not a lead", or wrote nothing that says they're a customer. */
  | 'other'

export type LeadContact = {
  firstName: string | null
  lastName: string | null
  phone: string | null
  email: string | null
  source: string | null
  tags: string[]
  /** What they wrote on the form or in the chat, when they did. */
  about: string | null
  /** They sent a form or chat, or a text that says more than STOP or START. */
  said: boolean
}

/** Everyone who isn't a customer of this business: the owner, their staff and us. */
export type Insiders = { phones: ReadonlySet<string>; emails: ReadonlySet<string>; names: ReadonlySet<string> }

const OUR_EMAIL = /@(?:leadgenisys|peakfinitylabs)\.com$/i
/** The tag a person puts on a contact to take it out of the count. */
export const NOT_A_LEAD_TAG = 'not a lead'
/** "test", "Testing 123", "this is a test": a message somebody sends to see if it works. */
const TEST_WORDS = /^(?:this is (?:just )?a )?test(?:ing)?(?:\s+(?:test(?:ing)?|message|form|\d+))*[\s.!]*$/i
/** A text that only opts in or out. */
const KEYWORD = /^(?:stop|stopall|unsubscribe|cancel|end|quit|revoke|optout|opt out|start|unstop|subscribe|help|info)[\s.!]*$/i

const email = (s: string | null | undefined) => (s ?? '').trim().toLowerCase()

/** "John  Q. Morris" and "john morris" are the same person; one word alone names nobody. */
export function fullNameKey(name: string | null | undefined): string | null {
  const words = (name ?? '').toLowerCase().normalize('NFKD').replace(/[^\p{L}\s'-]/gu, ' ').split(/\s+/).filter(Boolean)
  return words.length > 1 ? `${words[0]} ${words[words.length - 1]}` : null
}

/** Whether a text says anything beyond opting in or out. Photos alone do. */
export const saysSomething = (body: string | null | undefined, hasMedia = false): boolean => hasMedia || (!!body?.trim() && !KEYWORD.test(body.trim()))

export function insidersFrom(o: { phones: (string | null | undefined)[]; emails: (string | null | undefined)[]; names: (string | null | undefined)[] }): Insiders {
  return {
    phones: new Set(o.phones.map(digits10).filter(Boolean)),
    emails: new Set(o.emails.map(email).filter(Boolean)),
    // "Fadi Kahlil and Chris Cepeda" is two people.
    names: new Set(o.names.flatMap((n) => (n ?? '').split(/\s*(?:,|&|\/|\band\b)\s*/i)).map(fullNameKey).filter((n): n is string => !!n)),
  }
}

export function leadKind(c: LeadContact, us: Insiders): LeadKind {
  const tags = c.tags.map((t) => t.trim().toLowerCase())
  if (tags.includes('spam')) return 'spam'
  if (tags.includes('test')) return 'test'
  if (tags.includes(NOT_A_LEAD_TAG)) return 'other'
  if (c.source === 'manual' || c.source === 'ghl') return 'added'
  const phone = digits10(c.phone)
  const mail = email(c.email)
  const name = [c.firstName, c.lastName].filter(Boolean).join(' ').trim()
  const key = fullNameKey(name)
  if ((phone && us.phones.has(phone)) || (mail && (us.emails.has(mail) || OUR_EMAIL.test(mail))) || (key && us.names.has(key))) return 'test'
  if (/^test\b/i.test(name) || (c.about && TEST_WORDS.test(c.about.trim()))) return 'test'
  if (c.source === 'form' || c.source === 'chat' || c.source === 'booking' || c.said) return 'lead'
  // Somebody put a name to the caller: they know who it was.
  if (c.source === 'call') return name ? 'lead' : 'caller'
  return 'other'
}

/** "Sarah" for a page that shows a client their leads: the first name only, never a number or an email. */
export function leadFirstName(c: Pick<LeadContact, 'firstName' | 'lastName'>): string {
  const w = (c.firstName ?? c.lastName ?? '').trim().split(/\s+/)[0]?.replace(/[^\p{L}'’-]/gu, '') ?? ''
  if (w.length < 2) return 'A customer'
  return w === w.toLowerCase() || w === w.toUpperCase() ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w
}
