/**
 * The decisions behind a client's Genisys OS toll-free number, pure so they
 * are unit-tested: whether Echo asks in the Office, where the number's calls
 * ring, and whether its texting verification can be filed yet. The work
 * itself is in ./number-request.ts.
 */
import { identityFix } from '../ein'
import { firstPhone, toE164 } from './phone'

/** "+18556762067" → "(855) 676-2067"; anything else comes back as it was. */
export function prettyPhone(n: string | null | undefined): string {
  const d = (n ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (n ?? '')
}

export type AskCandidate = {
  archived: boolean
  /** The client's Genisys OS sub-account. */
  accountId: string | null
  accountCreatedAt: Date | null
  /** That sub-account already has an active toll-free number. */
  hasTollFree: boolean
  /** This client's request, if any. */
  request: { status: string } | null
  /** When asking started: sub-accounts made before it are only asked about by hand. */
  since: Date
  trigger: 'onboarding' | 'sweep' | 'manual'
  /**
   * What GHL shows on the client's linked sub-account (src/lib/ghl-number/census-plan.ts):
   * has a number already, none, no phone system, or not read yet; null without one.
   */
  ghlNumbers?: 'has' | 'none' | 'unavailable' | 'unchecked' | null
  /**
   * By hand only: ask even though their GHL sub-account has a number (a test,
   * or moving a client off GHL). Alex chose this for Panacea, 2026-11-13.
   */
  overrideGhl?: boolean
}

export type AskDecision = { ask: boolean; reason: string }

/**
 * Echo asks once per client, right after onboarding made their sub-account.
 * Older sub-accounts, and a client someone already answered No for, are only
 * asked again by hand.
 */
export const UNREAD_GHL = 'the Hub hasn’t read its GHL sub-account’s numbers (that daily check is paused), and it may have one already'

export function askDecision(c: AskCandidate): AskDecision {
  if (c.archived) return { ask: false, reason: 'the client is archived' }
  if (!c.accountId) return { ask: false, reason: 'no Genisys OS sub-account yet' }
  if (c.hasTollFree) return { ask: false, reason: 'its sub-account already has a toll-free number' }
  // Alex's rule (2026-11-13): a GHL sub-account that has a number is set up already.
  if (c.ghlNumbers === 'has' && !(c.trigger === 'manual' && c.overrideGhl)) return { ask: false, reason: 'its GHL sub-account already has a number' }
  const r = c.request?.status
  if (r === 'awaiting_approval' || r === 'buying') return { ask: false, reason: 'already asked' }
  if (r === 'bought') return { ask: false, reason: 'it already has its number' }
  if (c.trigger !== 'manual') {
    if (r === 'declined') return { ask: false, reason: 'someone answered No' }
    if (r) return { ask: false, reason: 'the last try failed; a person picks it up' }
  }
  // Onboarding just made the sub-account; the sweep only picks up ones made since asking began.
  if (c.trigger === 'sweep' && (!c.accountCreatedAt || c.accountCreatedAt.getTime() < c.since.getTime())) {
    return { ask: false, reason: 'its sub-account is older than the number question' }
  }
  // A new client has no GHL sub-account (null here). The sweep waits for GHL to be read: a linked GHL
  // sub-account may have its number there already. By hand (Sites → Ask in the Office) a person decides,
  // since the daily GHL read is paused and an older client moving to Genisys OS could never be asked.
  if (c.trigger === 'sweep' && c.ghlNumbers === 'unchecked') return { ask: false, reason: UNREAD_GHL }
  return { ask: true, reason: 'its sub-account is ready' }
}

/** The answers an Office number question takes: Genisys OS, GHL, Identification complete, or No. */
export type NumberChoice = 'hl' | 'ghl' | 'identified' | 'no'

/**
 * Where an answer leads, or null when it doesn't fit the question's state.
 * Asked: Genisys OS buys now, GHL waits for the ID check, No declines.
 * Waiting on the ID check: Identification complete hands it to the browser
 * worker; Genisys OS and No still work (a change of mind).
 */
export function nextNumberState(status: string, choice: NumberChoice): string | null {
  if (status === 'awaiting_approval') return choice === 'hl' ? 'buying' : choice === 'ghl' ? 'awaiting_identity' : choice === 'no' ? 'declined' : null
  if (status === 'awaiting_identity') return choice === 'identified' ? 'ghl_working' : choice === 'hl' ? 'buying' : choice === 'no' ? 'declined' : null
  return null
}

/**
 * Where the number's calls ring: the business phone leads are told to call,
 * else the owner's notification phone. Null leaves it a missed-call catcher
 * (every call to it counts as missed and gets the text-back). An answer with
 * two numbers ("571-… and 301-…") rings the first.
 */
export function ringTo(p: { businessPhone?: string | null; notifyPhone?: string | null }): string | null {
  return firstPhone(p.businessPhone) ?? firstPhone(p.notifyPhone) ?? null
}

/**
 * Where the number's texts are forwarded: the phone the owner gave on the
 * onboarding form (the notification phone, a cell), else the business phone.
 */
export function textsTo(p: { businessPhone?: string | null; notifyPhone?: string | null }): string | null {
  return firstPhone(p.notifyPhone) ?? firstPhone(p.businessPhone) ?? null
}

/** The owner's own phones for a number: texts from these are the owner, never a lead. */
export function ownerPhones(n: { forwardTo?: string | null; forwardTextsTo?: string | null }, p: { notifyPhone?: string | null; businessPhone?: string | null }): Set<string> {
  const out = new Set<string>()
  for (const raw of [n.forwardTo, n.forwardTextsTo, p.businessPhone, ...(p.notifyPhone ?? '').split(',')]) {
    const e = toE164(raw)
    if (e) out.add(e)
  }
  return out
}

/**
 * The forwarded copy of a lead's text, sent to the owner from the Hub's own
 * number. It says who wrote and how to answer: a reply here reaches them from
 * the business number once it can text (owner-text.ts); until then the owner
 * answers from their own phone.
 */
export function forwardTextBody(o: { business: string; from: string; name?: string | null; body: string; media: number; relay?: boolean }): string {
  const who = `${o.name?.trim() ? `${o.name.trim()} ` : ''}${prettyPhone(o.from)}`
  const flat = o.body.replace(/\s+/g, ' ').trim()
  const text = flat.length > 220 ? `${flat.slice(0, 219)}…` : flat
  const extra = o.media ? ` (+${o.media} photo${o.media === 1 ? '' : 's'})` : ''
  const said = text ? `"${text}"${extra}` : extra.trim() || '(empty text)'
  return `${o.business}: new text from ${who}: ${said} ${o.relay ? 'Reply here to answer them from your business number.' : `Reply to them at ${prettyPhone(o.from)}.`}`
}

export type FileCandidate = {
  siteUrl: string | null
  numberActive: boolean
  kind: string | null
  /** HlPhoneNumber.verificationStatus: none | pending | in_review | approved | rejected */
  verificationStatus: string | null
}

/**
 * Texting verification goes in once the client's site link is in: Twilio's
 * reviewers check the site's opt-in form and its privacy and terms pages.
 * A rejected one is left for a person to fix and re-file in Genisys OS.
 */
export function readyToFile(c: FileCandidate): { file: boolean; reason: string } {
  if (!c.numberActive) return { file: false, reason: 'no active number' }
  if (c.kind !== 'toll_free') return { file: false, reason: 'not a toll-free number' }
  if ((c.verificationStatus ?? 'none') !== 'none') return { file: false, reason: `its verification is ${c.verificationStatus}` }
  if (!c.siteUrl?.trim()) return { file: false, reason: 'waiting for the site link' }
  return { file: true, reason: 'the site is in' }
}

/**
 * Whether a toll-free filing can be withdrawn and filed again from the profile as it is now, for a
 * client who changed their name or site after it went in. Twilio edits only a rejected filing (that's
 * "Review and file again"); one it is still reviewing can only be deleted and filed anew, which puts the
 * new one at the back of its queue. An approved one stays.
 */
export function canWithdrawFiling(n: { verificationStatus: string | null; verificationSid: string | null }): { ok: boolean; reason: string } {
  if (!n.verificationSid) return { ok: false, reason: 'nothing has been filed for this number yet' }
  const status = n.verificationStatus ?? 'none'
  if (status === 'pending' || status === 'in_review') return { ok: true, reason: 'Twilio is still reviewing it' }
  if (status === 'rejected') return { ok: false, reason: 'Twilio rejected it, and “Review and file again” edits that one' }
  if (status === 'approved') return { ok: false, reason: 'Twilio already approved it' }
  return { ok: false, reason: `its verification is ${status}` }
}

/**
 * Twilio deletes a filing in the background and refuses a new one until that's done (Luxury Solutions,
 * 2026-12-04: "A verification delete is in progress and must complete before a new verification can be
 * created. Try again in a few seconds."): that answer means wait and file again.
 */
export function deleteStillRunning(message: string | null | undefined): boolean {
  return /delete is in progress/i.test(message ?? '')
}

/** A blocked filing is tried again at most this often (the site or profile may have been fixed meanwhile). */
export const FILE_RETRY_MS = 6 * 60 * 60_000

/** What a bought number's request should say once Twilio has answered its texting verification. */
export function rejectionNote(verificationNote: string | null | undefined): string {
  const why = (verificationNote ?? '').trim()
  // A rejection of who the business is says what to change (the EIN and the exact name the IRS has for it).
  const fix = identityFix(why)
  return `Twilio rejected the texting verification${why ? `: ${why}` : ''}. ${fix ? `${fix} Then file it again` : 'Fix it and file it again'} in Genisys OS → Settings → Phone Numbers.`
}

/**
 * Keep a bought request's note in step with its number's verification:
 * a rejection becomes the note (and a text); a re-filed or approved number
 * clears an old note. A note from a filing that couldn't go in yet (status
 * still none) stays until the filing works.
 */
export function reconcileVerify(c: { verificationStatus: string | null; verificationNote: string | null; currentNote: string | null }): { note: string | null; text: boolean } | null {
  const status = c.verificationStatus ?? 'none'
  if (status === 'rejected') {
    const note = rejectionNote(c.verificationNote)
    return c.currentNote === note ? null : { note, text: true }
  }
  if (c.currentNote && (status === 'pending' || status === 'in_review' || status === 'approved')) return { note: null, text: false }
  return null
}
