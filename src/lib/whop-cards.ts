/**
 * What kind of card a free trial was started with: credit, debit or prepaid. Whop's own "Block prepaid
 * cards" rule works on payments, and a $0 trial makes none, so this is how the Hub can tell.
 *
 * Read-only on Whop. Needs `member:payment_methods:read` on the Hub's key.
 */
import { getWhopChargeRaw, getWhopCompanyId, listWhopMembershipsRaw, listWhopPaymentMethodsRaw, listWhopPaymentsRaw, WhopError } from '@/lib/whop'
import { fromSignupPage, readMembership, readPayment } from '@/lib/whop-signup-plan'

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)

export type SavedCard = {
  /** card, us_bank_account, apple_pay… */
  type: string | null
  /** Null when Whop doesn't know. */
  funding: string | null
  brand: string | null
  /** Whether 3D Secure verified the card; null when Whop didn't say. */
  bankChecked: boolean | null
  savedAt: string | null
}

export function readSavedCard(raw: unknown): SavedCard {
  const m = obj(raw)
  const card = obj(m.card)
  return {
    type: str(m.payment_method_type),
    funding: str(card.funding_type)?.toLowerCase() ?? null,
    brand: str(card.brand)?.toLowerCase() ?? null,
    bankChecked: typeof card.three_ds_verified === 'boolean' ? card.three_ds_verified : null,
    savedAt: str(m.created_at),
  }
}

/** The member (mber_…) a membership belongs to, whichever shape Whop sent. */
export const memberIdOf = (raw: unknown): string | null => str(obj(raw).member_id) ?? str(obj(obj(raw).member).id)

export type TrialCards = { membershipId: string; status: string; planId: string | null; startedAt: string | null; cards: SavedCard[]; problem: string | null }

export type TrialCharge = { membershipId: string; status: string; amount: number | null; at: string | null; declined: string | null; prepaid: boolean | null; cardKind: string | null }

export function readCharge(raw: unknown): Omit<TrialCharge, 'membershipId'> {
  const p = obj(raw)
  const details = obj(p.payment_method_details)
  const amount = Number(p.total ?? NaN)
  return {
    status: str(p.status)?.toLowerCase() ?? 'unknown',
    amount: Number.isFinite(amount) ? amount : null,
    at: str(p.created_at),
    declined: str(p.decline_code),
    prepaid: typeof details.card_prepaid === 'boolean' ? details.card_prepaid : null,
    cardKind: str(details.card_segment),
  }
}

/** The newest charge tried on each sign-up from the page, as the bank answered it: a second opinion on the card. */
export async function trialCharges(max = 120): Promise<TrialCharge[]> {
  const companyId = await getWhopCompanyId()
  if (!companyId) throw new Error('the Vault has no "Whop API Key"')
  const newest = new Map<string, string>()
  for (const raw of await listWhopPaymentsRaw(companyId, 1000)) {
    const p = readPayment(raw)
    if (p?.membershipId && fromSignupPage(p) && !newest.has(p.membershipId)) newest.set(p.membershipId, p.id)
  }
  const rows = [...newest].slice(0, max)
  const out: TrialCharge[] = []
  for (let i = 0; i < rows.length; i += 5) {
    out.push(...(await Promise.all(rows.slice(i, i + 5).map(async ([membershipId, id]) => ({ membershipId, ...readCharge(await getWhopChargeRaw(id)) })))))
  }
  return out
}

/** Every sign-up from the page, with the cards saved on it. */
export async function trialCards(max = 200): Promise<TrialCards[]> {
  const companyId = await getWhopCompanyId()
  if (!companyId) throw new Error('the Vault has no "Whop API Key"')
  const rows = (await listWhopMembershipsRaw(companyId, 400)).flatMap((raw) => {
    const m = readMembership(raw)
    return m && fromSignupPage(m) ? [{ m, memberId: memberIdOf(raw) }] : []
  })
  const out: TrialCards[] = []
  // A few at a time, so this can't crowd out the sign-up checks on the same key.
  for (let i = 0; i < Math.min(rows.length, max); i += 5) {
    out.push(
      ...(await Promise.all(
        rows.slice(i, Math.min(i + 5, max)).map(async ({ m, memberId }) => {
          const base = { membershipId: m.id, status: m.status, planId: m.planId, startedAt: m.startedAt }
          if (!memberId) return { ...base, cards: [], problem: 'Whop named no member' }
          try {
            return { ...base, cards: (await listWhopPaymentMethodsRaw(memberId)).map(readSavedCard), problem: null }
          } catch (err) {
            // A key without the permission fails the same way for everyone: say so once instead of 60 times.
            if (err instanceof WhopError && err.isPermission) throw err
            return { ...base, cards: [], problem: err instanceof Error ? err.message : String(err) }
          }
        }),
      )),
    )
  }
  return out
}
