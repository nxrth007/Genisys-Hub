/**
 * Whether an EIN can be real, before it goes to a registry. The IRS never
 * issues EINs starting with these two digits (its own list of invalid
 * prefixes), so one that does is a typo. Twilio rejects such a filing as
 * "Business Registration Number Is Missing or Invalid" (30527) only after it
 * has waited in review (a client in Nov 2026 whose onboarding answer started
 * with 09). Pure, for the filings and the tests.
 */
export const INVALID_EIN_PREFIXES: ReadonlySet<string> = new Set(['00', '07', '08', '09', '17', '18', '19', '28', '29', '49', '69', '70', '78', '79', '89', '96', '97'])

/**
 * What's wrong with an EIN as typed, as a clause ("the EIN on file (…) has 8
 * digits; an EIN has 9"), or null when it may be real. A blank one is fine:
 * a sole proprietor files without one.
 */
export function einProblem(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '')
  if (!digits) return null
  if (digits.length !== 9) return `the EIN on file (${(raw ?? '').trim()}) has ${digits.length} digit${digits.length === 1 ? '' : 's'}; an EIN has 9`
  const prefix = digits.slice(0, 2)
  if (INVALID_EIN_PREFIXES.has(prefix)) return `the EIN on file (${prefix}-${digits.slice(2)}) can’t be real: the IRS never issues EINs starting with ${prefix}`
  return null
}

const ENTITY_WORD = /(?:^|[\s,])((?:p\.?\s?)?l\.?\s?l\.?\s?c\.?|l\.?\s?c\.?|l\.?\s?l\.?\s?l\.?\s?p\.?|l\.?\s?l\.?\s?p\.?|l\.?\s?p\.?|inc\.?|incorporated|corp\.?|corporation|ltd\.?|limited(?: liability (?:company|co\.?))?)\s*$/i

/**
 * The word at the end of a business name that makes it a registered
 * business's ("LLC" in "Clinton Cook Services LLC", "Inc." in "Acme Roofing,
 * Inc."), or null. A registered business files with its EIN: Twilio rejects
 * one filed as a sole proprietor, toll-free or A2P alike ("Invalid Sole
 * Proprietorship Classification", error 30915; Clinton Cook Services LLC,
 * 2026-12-02). Only the end of the name counts, so "Limited Edition Painting"
 * isn't one.
 */
export function entityWord(name: string | null | undefined): string | null {
  return ENTITY_WORD.exec((name ?? '').trim())?.[1] ?? null
}

/**
 * The EIN's nine digits when a filing can carry it, else null: a blank, a
 * non-answer ("Don't know"), the wrong number of digits or a prefix the IRS
 * never issues. A filing with none goes in as a sole proprietor.
 */
export function usableEin(raw: string | null | undefined): string | null {
  const digits = (raw ?? '').replace(/\D/g, '')
  return digits.length === 9 && !einProblem(raw) ? digits : null
}

/** A business name without the entity word at its end ("Clinton Cook Services LLC" → "Clinton Cook Services", "Acme Roofing, Inc." → "Acme Roofing"). */
export function withoutEntityWord(name: string | null | undefined): string {
  const n = (name ?? '').trim()
  const m = ENTITY_WORD.exec(n)
  if (!m) return n
  return n.slice(0, m.index).replace(/[\s,]+$/, '').trim() || n
}

/**
 * The owner's own name for a sole proprietor's filing, or null when the
 * answer isn't a person's first and last name: a first name alone, the
 * business typed as the owner ("Sampson Development Group, LLC"), or an
 * email or number. All-lowercase words get a capital ("Juan novella" →
 * "Juan Novella").
 */
export function soleProprietorName(owner: string | null | undefined, business?: string | null): string | null {
  const name = (owner ?? '').replace(/\s+/g, ' ').trim()
  if (!name || /[\d@]/.test(name) || entityWord(name)) return null
  if (business && name.toLowerCase() === business.replace(/\s+/g, ' ').trim().toLowerCase()) return null
  const words = name.split(' ')
  if (words.filter((w) => /\p{L}{2,}/u.test(w)).length < 2) return null
  return words.map((w) => (w === w.toLowerCase() ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join(' ')
}

/**
 * Who a toll-free filing names. With an EIN it can carry: the registered
 * business, its legal name trading as its business name. Without one: a sole
 * proprietor, under the owner's own name, trading as the business without its
 * "LLC" or "Inc." (Alex's rule, 2026-12-02: no chasing a client for an EIN),
 * else under the business's own name when the owner answer isn't a person's.
 */
export function filingNames(p: { ein?: string | null; legalName?: string | null; businessName: string; owner?: string | null }): {
  ein: string | null
  legalName: string
  trade: string
  dba: string | null
} {
  const ein = usableEin(p.ein)
  const trade = ein ? p.businessName : withoutEntityWord(p.businessName)
  const legalName = ein ? p.legalName || p.businessName : (soleProprietorName(p.owner, p.businessName) ?? withoutEntityWord(p.legalName || p.businessName))
  return { ein, legalName, trade, dba: trade && trade !== legalName ? trade : null }
}

/**
 * Whether Twilio's rejection is about the business registration number: 30527
 * ("Business Registration Number Is Missing or Invalid") or another "BRN
 * Validation Failure", where Twilio's own fix is filing again without it.
 * Not the sole-proprietor one (30915: no EIN, and a name that says LLC),
 * which dropping an EIN can't fix.
 */
export function einRefused(note: string | null | undefined, errorCode?: number | null): boolean {
  if (errorCode === 30527) return true
  const n = note ?? ''
  if (/sole\s*proprietor/i.test(n)) return false
  return /business registration number|\bBRN\b|\b30527\b/i.test(n)
}
