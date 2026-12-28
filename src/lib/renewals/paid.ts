/**
 * Someone paid their $297 invoice on Whop (./plan.ts RENEWAL_PLAN). Heard from Whop's webhook, the five-minute look at
 * new members, and the sender's own check; whichever is first marks the row and tells the team, once.
 */
import { writeLedger } from '@/lib/disputes/ledger'
import { hubLink } from '@/lib/hub-alerts'
import { prisma } from '@/lib/prisma'
import { textTeam } from '@/lib/team-sms'
import { whopMemberships } from '@/lib/whop-signup'
import { RENEWAL_PLAN } from './plan'

export type Payer = { membershipId: string; email: string | null; name: string | null }

/** The unpaid invoice this payment is for: the email on it, or any email of its client. One that went out comes first. */
async function rowFor(email: string | null): Promise<{ id: string; clientId: string | null; name: string | null; client: { name: string } | null } | null> {
  if (!email) return null
  const same = { equals: email, mode: 'insensitive' as const }
  return prisma.renewalInvoice.findFirst({
    where: { paidAt: null, OR: [{ email: same }, { client: { OR: [{ contactEmail: same }, { intakes: { some: { leadEmail: same } } }, { users: { some: { email: same } } }] } }] },
    orderBy: [{ sendingAt: { sort: 'desc', nulls: 'last' } }, { dueOn: 'asc' }],
    select: { id: true, clientId: true, name: true, client: { select: { name: true } } },
  })
}

/** Marks it paid. False when this payment was already recorded. */
export async function renewalPaid(p: Payer, rowId?: string): Promise<boolean> {
  if (await prisma.renewalInvoice.findFirst({ where: { whopMembershipId: p.membershipId }, select: { id: true } })) return false
  const row = rowId ? await prisma.renewalInvoice.findUnique({ where: { id: rowId }, select: { id: true, clientId: true, name: true, client: { select: { name: true } } } }) : await rowFor(p.email)
  const now = new Date()
  if (!row) {
    await textTeam(`Someone paid the $297 invoice on Whop, but the Hub can't tell who: ${p.name ?? 'no name'}, ${p.email ?? 'no email'}. Mark their invoice paid here: ${hubLink('/payments?tab=renewals')}`, 'Invoice paid')
    return true
  }
  const saved = await prisma.renewalInvoice.updateMany({ where: { id: row.id, paidAt: null }, data: { paidAt: now, whopMembershipId: p.membershipId } })
  if (!saved.count) return false
  const who = row.client?.name ?? row.name ?? p.name ?? p.email
  if (row.clientId) await writeLedger([{ clientId: row.clientId, kind: 'payment', title: 'Paid the $297 invoice on Whop', detail: `Whop membership ${p.membershipId}. Renews every month on Whop until cancelled.`, occurredAt: now, source: 'renewal_paid', sourceId: row.id }]).catch((err) => console.error('[renewals] ledger:', err))
  await textTeam(`${who} paid their $297 invoice on Whop. It renews there every month now. Their old Stripe plan can be cancelled so they're never billed twice. ${hubLink('/payments?tab=renewals')}`, 'Invoice paid')
  return true
}

/** The net under the webhook: anyone paying on the invoice's plan whose invoice isn't marked yet. */
export async function catchRenewalPayments(): Promise<number> {
  const paying = (await whopMemberships({ fresh: true })).filter((m) => m.planId === RENEWAL_PLAN && ['active', 'completed'].includes(m.status))
  let marked = 0
  for (const m of paying) {
    if (await prisma.renewalInvoice.findFirst({ where: { whopMembershipId: m.id }, select: { id: true } })) continue
    const row = await rowFor(m.email)
    if (row && (await renewalPaid({ membershipId: m.id, email: m.email, name: m.name }, row.id))) marked++
  }
  return marked
}
