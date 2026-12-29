/**
 * Client Messages (/crm/clients) and client billing status: the pure part (tests load it).
 *
 * Two jobs, both "which of these belongs to which client":
 *  - billingFor: which Whop membership is a client's, and what it says
 *    (paying / trialing / past due / paused / canceling / canceled / none).
 *  - groupThreads: which GHL conversations are a client's. One row per
 *    client, so a client with two GHL contacts (Andre Malloy and the typo
 *    "Andre Mallpy") is one row with two threads, and every client with no
 *    thread is listed too, so nobody silently disappears.
 */
import type { WhopMembership } from './whop'

export const digitsOnly = (raw: string | null | undefined): string | null => {
  if (!raw) return null
  const d = String(raw).replace(/\D/g, '')
  if (d.length < 10) return null
  // Drop a leading "1" so the US country code matches both shapes.
  return d.length === 11 && d.startsWith('1') ? d.slice(1) : d
}

export const normEmail = (e: string | null | undefined): string | null => {
  const s = (e ?? '').trim().toLowerCase()
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) ? s : null
}

export const normName = (n: string | null | undefined): string | null => {
  const s = (n ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
  return s.length >= 3 ? s : null
}

/** Everything known about how to reach a client, from every place the Hub keeps it. */
export type ClientIdentity = {
  id: string
  /** The person's name (contactName). */
  contactName: string | null
  phones: string[]
  emails: string[]
  /** Whop memberships the Hub has recorded for them (sign-up note, renewal invoices). */
  membershipIds: string[]
}

// ---------------------------------------------------------------------------
// Billing
// ---------------------------------------------------------------------------

export type BillingStatus = 'paying' | 'trialing' | 'past_due' | 'paused' | 'canceling' | 'canceled' | 'none'

/** Still being served: the default view on /crm/clients. */
export const SERVICING: BillingStatus[] = ['paying', 'trialing', 'past_due', 'paused', 'canceling']

export const BILLING_LABEL: Record<BillingStatus, string> = {
  paying: 'Paying',
  trialing: 'Trial',
  past_due: 'Past due',
  paused: 'Paused',
  canceling: 'Canceling',
  canceled: 'Canceled',
  none: 'Not on Whop',
}

/** Whop's membership status in the Hub's words. */
export function statusOf(m: Pick<WhopMembership, 'status' | 'cancelAtPeriodEnd'>): BillingStatus {
  const s = m.status.toLowerCase()
  if (s === 'past_due' || s === 'unresolved') return 'past_due'
  if (s === 'paused') return 'paused'
  if (s === 'canceling' || ((s === 'active' || s === 'trialing') && m.cancelAtPeriodEnd)) return 'canceling'
  if (s === 'active') return 'paying'
  if (s === 'trialing') return 'trialing'
  // canceled, completed, expired, drafted and anything new: not being paid for.
  return 'canceled'
}

const LIVE = new Set<BillingStatus>(SERVICING)

export type BillingPick = { status: BillingStatus; membershipId: string | null; matchedBy: string | null }

/**
 * A client's membership: any Whop membership with an id the Hub recorded for
 * them or one of their emails, else (only when nobody else shares it) their
 * name. Of those, a live one beats an ended one, then the newest wins, so a
 * renewal membership outranks the trial it replaced.
 */
export function billingFor(
  client: ClientIdentity,
  memberships: WhopMembership[],
  /** Names held by more than one client: never matched by name. */
  sharedNames: Set<string> = new Set(),
): BillingPick {
  const ids = new Set(client.membershipIds)
  const emails = new Set(client.emails.map(normEmail).filter((e): e is string => !!e))
  const name = normName(client.contactName)
  const hits: Array<{ m: WhopMembership; by: string }> = []
  for (const m of memberships) {
    const e = normEmail(m.customerEmail)
    if (ids.has(m.id)) hits.push({ m, by: 'membership on file' })
    else if (e && emails.has(e)) hits.push({ m, by: `email (${e})` })
  }
  if (!hits.length && name && !sharedNames.has(name)) {
    const byName = memberships.filter((m) => normName(m.customerName) === name)
    // A name is only trusted when it points at one Whop customer.
    if (new Set(byName.map((m) => normEmail(m.customerEmail) ?? m.id)).size === 1) {
      for (const m of byName) hits.push({ m, by: `name (${client.contactName?.trim()})` })
    }
  }
  if (!hits.length) return { status: 'none', membershipId: null, matchedBy: null }
  const time = (m: WhopMembership) => Date.parse(m.joinedAt ?? '') || 0
  hits.sort((a, b) => Number(LIVE.has(statusOf(b.m))) - Number(LIVE.has(statusOf(a.m))) || time(b.m) - time(a.m))
  const best = hits[0]
  return { status: statusOf(best.m), membershipId: best.m.id, matchedBy: best.by }
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

export type Thread = {
  id: string
  contactId: string | null
  contactName: string | null
  phone: string | null
  email: string | null
  lastMessageBody: string | null
  /** Epoch ms. */
  lastMessageAt: number | null
  lastMessageType: string | null
  lastMessageDirection: string | null
  unreadCount: number
}

export type MatchedThread = Thread & { matchedOn: 'phone' | 'email' | 'name' | 'contact' }

/**
 * Each client's threads, newest first. A thread goes to one client only:
 * phone first, then email, then the person's name (only when no other client
 * has it), then a GHL contact id found by looking the client up directly.
 */
export function groupThreads(
  clients: ClientIdentity[],
  threads: Thread[],
  /** clientId → GHL contact ids found for them by a direct contact search. */
  contactIds: Map<string, string[]> = new Map(),
): Map<string, MatchedThread[]> {
  const byPhone = new Map<string, string>()
  const byEmail = new Map<string, string>()
  const byName = new Map<string, string | null>()
  const byContact = new Map<string, string>()
  for (const c of clients) {
    for (const p of c.phones) {
      const d = digitsOnly(p)
      if (d && !byPhone.has(d)) byPhone.set(d, c.id)
    }
    for (const e of c.emails) {
      const n = normEmail(e)
      if (n && !byEmail.has(n)) byEmail.set(n, c.id)
    }
    const n = normName(c.contactName)
    // Two clients with one name: the name proves nothing.
    if (n) byName.set(n, byName.has(n) ? null : c.id)
    for (const id of contactIds.get(c.id) ?? []) if (!byContact.has(id)) byContact.set(id, c.id)
  }

  const out = new Map<string, MatchedThread[]>()
  for (const t of threads) {
    let clientId: string | undefined
    let on: MatchedThread['matchedOn'] | undefined
    const d = digitsOnly(t.phone)
    const e = normEmail(t.email)
    const n = normName(t.contactName)
    if (d && byPhone.has(d)) [clientId, on] = [byPhone.get(d), 'phone']
    else if (e && byEmail.has(e)) [clientId, on] = [byEmail.get(e), 'email']
    else if (n && byName.get(n)) [clientId, on] = [byName.get(n)!, 'name']
    else if (t.contactId && byContact.has(t.contactId)) [clientId, on] = [byContact.get(t.contactId), 'contact']
    if (!clientId || !on) continue
    const list = out.get(clientId) ?? []
    list.push({ ...t, matchedOn: on })
    out.set(clientId, list)
  }
  for (const list of out.values()) list.sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0))
  return out
}

/** A GHL date (epoch ms number, numeric string or ISO) as epoch ms. */
export function toMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v === 'string' && v.trim()) {
    const n = /^\d+$/.test(v.trim()) ? Number(v) : Date.parse(v)
    return Number.isFinite(n) ? n : null
  }
  return null
}
