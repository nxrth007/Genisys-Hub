/**
 * Each client's Whop billing, stored on the Client (billingStatus and friends)
 * so the Hub can tell who is paying. Client.lifecycle is not kept in step with
 * billing, so this is the field to read.
 *
 * Read-only on Whop: the Vault key (src/lib/whop.ts) lists memberships, nothing
 * is written there. Runs hourly from the scheduler and on demand from
 * /crm/clients ("Sync billing"). The matching is in ./client-messages-plan.ts.
 */
import { prisma } from '@/lib/prisma'
import { getWhopCompanyId, listWhopMemberships, whopConfigured } from '@/lib/whop'
import { membershipIdFrom } from '@/lib/hl/billing-plan'
import { billingFor, normName, type BillingStatus, type ClientIdentity } from './client-messages-plan'

/** The clients on the roster (not archived), with every phone, email and Whop id the Hub holds for them. */
export async function loadClientIdentities(): Promise<
  Array<ClientIdentity & { name: string; state: string | null; color: string; billingStatus: string | null; billingSyncedAt: Date | null }>
> {
  const rows = await prisma.client.findMany({
    where: { active: true, archivedAt: null },
    select: {
      id: true,
      name: true,
      state: true,
      color: true,
      contactName: true,
      contactEmail: true,
      contactPhone: true,
      billingStatus: true,
      billingSyncedAt: true,
      intakes: { select: { leadEmail: true } },
      tracker: { select: { contactEmail: true } },
      journeyStages: { where: { stage: 'signup' }, select: { note: true } },
      renewalInvoices: { select: { email: true, phone: true, whopMembershipId: true } },
    },
    orderBy: { name: 'asc' },
  })
  const uniq = (xs: Array<string | null | undefined>) => [...new Set(xs.map((x) => x?.trim()).filter((x): x is string => !!x))]
  return rows.map((c) => ({
    id: c.id,
    name: c.name,
    state: c.state,
    color: c.color,
    billingStatus: c.billingStatus,
    billingSyncedAt: c.billingSyncedAt,
    contactName: c.contactName,
    phones: uniq([c.contactPhone, ...c.renewalInvoices.map((r) => r.phone)]),
    emails: uniq([c.contactEmail, c.tracker?.contactEmail, ...c.intakes.map((i) => i.leadEmail), ...c.renewalInvoices.map((r) => r.email)]).map((e) => e.toLowerCase()),
    membershipIds: uniq([...c.journeyStages.map((s) => membershipIdFrom(s.note)), ...c.renewalInvoices.map((r) => r.whopMembershipId)]),
  }))
}

export type BillingSyncResult = {
  ok: boolean
  error?: string
  clients: number
  memberships: number
  /** Memberships Whop had beyond what was read (more than 1,000). */
  truncated: boolean
  counts: Partial<Record<BillingStatus, number>>
  changed: number
}

let running: Promise<BillingSyncResult> | null = null

/** Read every Whop membership once and write each client's status. One run at a time. */
export function syncClientBilling(): Promise<BillingSyncResult> {
  running ??= run().finally(() => {
    running = null
  })
  return running
}

async function run(): Promise<BillingSyncResult> {
  const empty = { clients: 0, memberships: 0, truncated: false, counts: {}, changed: 0 }
  if (!(await whopConfigured())) return { ok: false, error: 'Whop isn’t set up: the Vault has no “Whop API Key”.', ...empty }
  const companyId = await getWhopCompanyId()
  if (!companyId) return { ok: false, error: 'The Hub couldn’t tell which Whop account to read (Payments → Whop → Run diagnostic).', ...empty }

  const [{ memberships, truncated }, clients] = await Promise.all([listWhopMemberships(companyId, 1000), loadClientIdentities()])
  const seen = new Map<string, number>()
  for (const c of clients) {
    const n = normName(c.contactName)
    if (n) seen.set(n, (seen.get(n) ?? 0) + 1)
  }
  const shared = new Set([...seen].filter(([, k]) => k > 1).map(([n]) => n))

  const counts: BillingSyncResult['counts'] = {}
  let changed = 0
  const now = new Date()
  for (const c of clients) {
    const pick = billingFor(c, memberships, shared)
    counts[pick.status] = (counts[pick.status] ?? 0) + 1
    if (pick.status !== c.billingStatus) changed++
    await prisma.client.update({
      where: { id: c.id },
      data: { billingStatus: pick.status, billingMembershipId: pick.membershipId, billingMatchedBy: pick.matchedBy, billingSyncedAt: now },
    })
  }
  return { ok: true, clients: clients.length, memberships: memberships.length, truncated, counts, changed }
}
