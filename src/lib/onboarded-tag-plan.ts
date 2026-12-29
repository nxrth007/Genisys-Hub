/**
 * The "onboarded" tag in Lead Genisys's GHL sub-account (Alex, 2026-12-29: "is there some way on GHL we can
 * put our clients who have filled out onboarding in like another section"): a Conversations view filtered on
 * it is that section. The decisions, pure (tests load it); ./onboarded-tag.ts does it.
 */
import { EMAIL_RE, digits10 } from './gbp-plan'

export const ONBOARDED_TAG = 'onboarded'

const OUR_EMAIL = /@(?:leadgenisys|peakfinitylabs)\.com$/i
const TOLL_FREE = /^8(?:00|33|44|55|66|77|88)/

/** The exact numbers and emails a client's GHL contacts are looked up by. */
export type Wanted = { phones: string[]; emails: string[] }

/** Theirs only: never a team phone or email, a toll-free line, or the business's own Genisys OS number. */
export function wantedContacts(f: { phones: (string | null | undefined)[]; emails: (string | null | undefined)[]; notTheirs: string[] }): Wanted {
  const skip = new Set(f.notTheirs.map(digits10).filter(Boolean))
  return {
    phones: [...new Set(f.phones.map(digits10).filter((d) => d && !skip.has(d) && !TOLL_FREE.test(d)))],
    emails: [...new Set(f.emails.map((e) => (e ?? '').trim().toLowerCase()).filter((e) => EMAIL_RE.test(e) && !OUR_EMAIL.test(e)))],
  }
}

export type FoundContact = { id: string; name: string; phone: string | null; email: string | null; tags: string[] }

/**
 * Which of GHL's answers are theirs. Its search matches parts of any field, so only the exact number or
 * email counts. One owner can have two contacts (one from a text, one from an email): both are theirs, and
 * either may hold the conversation.
 */
export function theirContacts(found: FoundContact[], w: Wanted): FoundContact[] {
  const byId = new Map<string, FoundContact>()
  for (const c of found) {
    const phone = digits10(c.phone)
    const email = (c.email ?? '').trim().toLowerCase()
    if ((phone && w.phones.includes(phone)) || (email && w.emails.includes(email))) byId.set(c.id, c)
  }
  return [...byId.values()]
}

export const isTagged = (c: Pick<FoundContact, 'tags'>) => c.tags.some((t) => t.trim().toLowerCase() === ONBOARDED_TAG)

/** Kept per client (AppSetting): the contacts tagged, or how often none was found. */
export type TagRecord = { at: string; contacts: string[]; tries: number }

export function readTagRecord(raw: string | null | undefined): TagRecord | null {
  try {
    const v = JSON.parse(raw ?? '') as Partial<TagRecord>
    if (!v || typeof v.at !== 'string') return null
    return { at: v.at, contacts: Array.isArray(v.contacts) ? v.contacts.filter((x): x is string => typeof x === 'string') : [], tries: typeof v.tries === 'number' ? v.tries : 0 }
  } catch {
    return null
  }
}

const HOUR = 3_600_000

/** Done once tagged. With no contact in GHL yet: hourly for the first day, then daily for a month. */
export function tagDue(r: TagRecord | null, now: number): boolean {
  if (!r) return true
  if (r.contacts.length || r.tries >= 24 + 30) return false
  return now - Date.parse(r.at) >= (r.tries < 24 ? HOUR : 24 * HOUR)
}
