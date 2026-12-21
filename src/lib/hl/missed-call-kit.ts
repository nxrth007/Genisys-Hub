/**
 * The kit's "Auto Missed Call Text-Back", in the order GHL's agency snapshot has it, texted the caller
 * before it alerted the owner. A text to a customer that isn't an instant reply waits for daytime (quiet
 * hours in ./automation.ts), and the workflow's 12-second "slight delay" makes this one count as that. So
 * from 9 PM to 8 AM the whole run waited for 9 AM at the customer's text, with the owner's email and text
 * behind it: one owner heard about an 11:38 PM call 9 hours later (found 2026-12-20; Alex: "Fix missed-call
 * alerts"). Now the owner is told first, at any hour, as for website forms and chats. The caller's own text
 * is unchanged and still waits for the morning.
 *
 * Pure (tests load it); the kit (./client-kit.ts) and the one-time update of existing sub-accounts
 * (./missed-call-fixes.ts) share it.
 */
import type { HlStep } from './types'
import type { Patch } from './review-kit'

export const MISSED_CALL_TEXT = 'missed_text'
export const MISSED_CALL_OWNER_EMAIL = 'missed_email'
export const MISSED_CALL_OWNER_TEXT = 'missed_owner_text'

const FORKS = new Set(['if_else', 'goto', 'split'])

/**
 * An existing missed-call workflow with the owner's alerts moved ahead of the caller's text. Only the links
 * between steps change, never their place in the list: a run under way remembers its place by position.
 * Wording and waits a person changed stay theirs; a workflow someone rebuilt is left alone.
 */
export function patchMissedCall(steps: HlStep[]): Patch<HlStep[]> {
  const byId = new Map(steps.map((s) => [s.id, s]))
  const text = byId.get(MISSED_CALL_TEXT)
  const email = byId.get(MISSED_CALL_OWNER_EMAIL)
  const ownerText = byId.get(MISSED_CALL_OWNER_TEXT)
  const same = (note: string) => ({ changed: false, value: steps, note })
  if (!text || !email || !ownerText || steps.some((s) => FORKS.has(s.type))) return same('rebuilt by hand: left as it is')
  if (email.next === MISSED_CALL_OWNER_TEXT && ownerText.next === MISSED_CALL_TEXT) return same('already up to date')
  // Only the path the kit made: something, the caller's text, the owner's email, the owner's text, whatever follows.
  if (text.next !== MISSED_CALL_OWNER_EMAIL || email.next !== MISSED_CALL_OWNER_TEXT || !steps.some((s) => s.next === MISSED_CALL_TEXT)) return same('its steps were reordered by hand: left as it is')
  const then = ownerText.next ?? null
  const value = steps.map((s) => {
    if (s.next === MISSED_CALL_TEXT) return { ...s, next: MISSED_CALL_OWNER_EMAIL }
    if (s.id === MISSED_CALL_OWNER_TEXT) return { ...s, next: MISSED_CALL_TEXT }
    if (s.id === MISSED_CALL_TEXT) return { ...s, next: then }
    return s
  })
  return { changed: true, value, note: 'the owner is told first' }
}

/**
 * Has this run told the owner yet? One parked overnight at the caller's text in the old order hasn't, and in
 * the new order nothing after that text would, so the update sends it back to the owner's email first.
 */
export function ownerTold(log: unknown): boolean {
  return Array.isArray(log) && log.some((l) => l?.type === 'internal_sms' || l?.type === 'internal_email')
}
