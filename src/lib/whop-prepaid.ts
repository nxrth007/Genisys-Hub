/**
 * No free trials on prepaid cards (Alex, 2026-12-30). A prepaid card starts a $0 trial, gets a website
 * built, and then fails the $297: Whop's own "Block prepaid cards" rule works on payments, and a free
 * trial makes none on day one.
 *
 * So the Hub looks at the card itself. The onboarding form asks "may this person onboard?"
 * (/api/public/checkout-verify), and someone on a prepaid card is asked for a different one instead of
 * the form. Alex and Ethan get one text about it. The form asks again when they come back with
 * another card, and once more when they submit.
 *
 * When Whop can't say what kind of card it is, or doesn't answer in time, the person is let in: a
 * real client is never shut out by a slow answer. Read-only on Whop: nothing is charged, held or cancelled.
 */
import { prisma } from '@/lib/prisma'
import { hubAlertThrottled, hubLink } from '@/lib/hub-alerts'
import { textTeam } from '@/lib/team-sms'
import { getWhopMembershipRaw, listWhopPaymentMethodsRaw, WhopError } from '@/lib/whop'
import { memberIdOf, readSavedCard, type SavedCard } from '@/lib/whop-cards'
import { isUniqueViolation } from '@/lib/whop-signup-claim'
import { fromSignupPage, readMembership, type WhopTrialMembership } from '@/lib/whop-signup-plan'

const DAY = 24 * 60 * 60_000
/** Where someone signed in to Whop finds their memberships, when Whop doesn't name their own page. */
const WHOP_ORDERS_URL = 'https://whop.com/@me/settings/orders/'

export type TrialCardCheck =
  | { card: 'ok' }
  /** `manageUrl`: where they change the card (Whop asks them to sign in). */
  | { card: 'prepaid'; manageUrl: string }
  | { card: 'unknown'; why: string }

/** Whether they're still in the free 30 days from the page: after that, a paid $297 speaks for the card. */
export function inFreeDays(m: WhopTrialMembership, now: number): boolean {
  if (!fromSignupPage(m)) return false
  if (m.status === 'trialing') return true
  const age = m.startedAt ? now - Date.parse(m.startedAt) : NaN
  return m.status === 'active' && Number.isFinite(age) && age <= 31 * DAY
}

/** The card saved last: the one from this sign-up, or the one they changed to. */
export function newestCard(cards: SavedCard[]): SavedCard | null {
  return [...cards].sort((a, b) => (b.savedAt ?? '').localeCompare(a.savedAt ?? ''))[0] ?? null
}

export function judgeCard(card: SavedCard | null): 'ok' | 'prepaid' | 'unknown' {
  if (!card) return 'unknown'
  if (card.funding) return card.funding === 'prepaid' ? 'prepaid' : 'ok'
  // Whop names the funding of cards only; a bank account can't be prepaid.
  return card.type && !/card|pay/.test(card.type) ? 'ok' : 'unknown'
}

/** Only ever a page on whop.com. */
function manageUrlOf(raw: unknown): string {
  const url = (raw as { manage_url?: unknown } | null)?.manage_url
  return typeof url === 'string' && /^https:\/\/whop\.com\/[^\s"'<>]*$/.test(url) ? url : WHOP_ORDERS_URL
}

/**
 * What kind of card a sign-up is on. Whop saves the card a few seconds after the membership starts, so
 * a card older than the sign-up is asked about again until `budgetMs` is up. Never throws.
 * `anyAge`: also for people past their free days (the admin check).
 */
export async function trialCardCheck(membershipId: string, o: { budgetMs?: number; everyMs?: number; now?: number; anyAge?: boolean } = {}): Promise<TrialCardCheck> {
  const budgetMs = o.budgetMs ?? 4500
  let timer: ReturnType<typeof setTimeout> | undefined
  const tooSlow = new Promise<TrialCardCheck>((resolve) => {
    timer = setTimeout(() => resolve({ card: 'unknown', why: 'Whop took too long to say' }), budgetMs + 1000)
  })
  try {
    return await Promise.race([lookUp(membershipId, budgetMs, o), tooSlow])
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    console.error(`[whop-prepaid] ${membershipId}: the card couldn't be checked: ${why}`)
    if (err instanceof WhopError && err.isPermission) {
      await hubAlertThrottled('whop-prepaid:permission', 6 * 60 * 60_000, ':warning: *Prepaid cards aren’t being stopped*: the Hub’s Whop key can’t read saved cards. It needs `member:payment_methods:read`.').catch(() => {})
    }
    return { card: 'unknown', why }
  } finally {
    clearTimeout(timer)
  }
}

async function lookUp(membershipId: string, budgetMs: number, o: { everyMs?: number; now?: number; anyAge?: boolean }): Promise<TrialCardCheck> {
  const until = Date.now() + budgetMs
  const raw = await getWhopMembershipRaw(membershipId)
  const m = readMembership(raw)
  if (!m) return { card: 'unknown', why: 'Whop has no such membership' }
  if (!o.anyAge && !inFreeDays(m, o.now ?? Date.now())) return { card: 'ok' }
  const memberId = memberIdOf(raw)
  if (!memberId) return { card: 'unknown', why: 'Whop named no member' }
  // A minute's grace: the card can be stamped just before the membership is.
  const since = m.startedAt ? Date.parse(m.startedAt) - 60_000 : 0
  const everyMs = o.everyMs ?? 1200
  for (;;) {
    const newest = newestCard((await listWhopPaymentMethodsRaw(memberId)).map(readSavedCard))
    const fromThisSignup = !!newest?.savedAt && Date.parse(newest.savedAt) >= since
    if (fromThisSignup || Date.now() + everyMs > until) {
      const card = judgeCard(newest)
      if (card === 'prepaid') return { card, manageUrl: manageUrlOf(raw) }
      return card === 'ok' ? { card } : { card, why: newest ? 'Whop doesn’t say what kind of card it is' : 'Whop shows no saved card yet' }
    }
    await new Promise((resolve) => setTimeout(resolve, everyMs))
  }
}

/** The text to Alex and Ethan. Plain characters only, so it stays the cheap SMS encoding. */
export function prepaidStopText(o: { name: string | null; email: string | null; link: string }): string {
  const who = o.name ?? o.email ?? 'Someone'
  return `Genisys: Prepaid card stopped. ${who}${o.name && o.email ? ` (${o.email})` : ''} started the free trial on Whop with a prepaid card, so they can't onboard until they add a regular credit or debit card. Nothing to build yet. ${o.link}`
}

/** Tell the team, once per sign-up, whichever of the form and the sign-up alert sees it first. True when this call told them. */
export async function tellPrepaidStop(o: { membershipId: string; name: string | null; email: string | null }): Promise<boolean> {
  try {
    await prisma.appSetting.create({ data: { key: `whop.prepaid:${o.membershipId}`, value: new Date().toISOString() } })
  } catch (err) {
    if (isUniqueViolation(err)) return false
    throw err
  }
  const sent = await textTeam(prepaidStopText({ name: o.name, email: o.email, link: hubLink('/payments') }), 'Prepaid card stopped')
  console.log(`[whop-prepaid] ${o.membershipId}: prepaid card stopped; texted ${sent.filter((s) => s.ok).map((s) => s.name).join(', ') || 'nobody'}`)
  return true
}
