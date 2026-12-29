/**
 * Someone paid their invoice on Whop, or saved a card for the day their 30 days end (./checkout.ts has the plans).
 * Heard from Whop's webhook, the five-minute look at new members, and the sender's own check; whichever is first marks
 * the row and tells the team, once.
 */
import { writeLedger } from '@/lib/disputes/ledger'
import { hubLink } from '@/lib/hub-alerts'
import { prisma } from '@/lib/prisma'
import { textTeam, textTeamThrottled } from '@/lib/team-sms'
import { whopMemberships } from '@/lib/whop-signup'
import { price } from '../keep/plan'
import { renewalPlanIds } from './checkout'
import { chargeCents, shortDay } from './plan'

/** What's left to end by hand so nobody is billed in two places. */
const OLD_PLAN = (kind: string) => (kind === 'lapsed' ? "Cancel their old $297 plan on Whop so they're never billed twice." : "Their old Stripe plan can be cancelled so they're never billed twice.")

export type Payer = { membershipId: string; email: string | null; name: string | null }

/** The unpaid invoice this payment is for: the email on it, or any email of its client. One that went out comes first. */
const WHO = { id: true, clientId: true, name: true, dueOn: true, kind: true, offerCents: true, sendingAt: true, client: { select: { name: true } } } as const

async function rowFor(email: string | null) {
  if (!email) return null
  const same = { equals: email, mode: 'insensitive' as const }
  return prisma.renewalInvoice.findFirst({
    where: { paidAt: null, OR: [{ email: same }, { client: { OR: [{ contactEmail: same }, { intakes: { some: { leadEmail: same } } }, { users: { some: { email: same } } }] } }] },
    orderBy: [{ sendingAt: { sort: 'desc', nulls: 'last' } }, { dueOn: 'asc' }],
    select: WHO,
  })
}

/** Marks it paid. False when this payment was already recorded. */
export async function renewalPaid(p: Payer, rowId?: string): Promise<boolean> {
  if (await prisma.renewalInvoice.findFirst({ where: { whopMembershipId: p.membershipId, paidAt: { not: null } }, select: { id: true } })) return false
  const row = rowId ? await prisma.renewalInvoice.findUnique({ where: { id: rowId }, select: WHO }) : await rowFor(p.email)
  const now = new Date()
  if (!row) {
    await textTeam(`Someone paid their invoice on Whop, but the Hub can't tell who: ${p.name ?? 'no name'}, ${p.email ?? 'no email'}. Mark their invoice paid here: ${hubLink('/payments?tab=renewals')}`, 'Invoice paid')
    return true
  }
  const saved = await prisma.renewalInvoice.updateMany({ where: { id: row.id, paidAt: null }, data: { paidAt: now, whopMembershipId: p.membershipId } })
  if (!saved.count) return false
  const who = row.client?.name ?? row.name ?? p.name ?? p.email
  const cost = price(chargeCents(row))
  if (row.clientId) await writeLedger([{ clientId: row.clientId, kind: 'payment', title: `Paid the ${cost} invoice on Whop`, detail: `Whop membership ${p.membershipId}. Renews every month on Whop until cancelled.`, occurredAt: now, source: 'renewal_paid', sourceId: row.id }]).catch((err) => console.error('[renewals] ledger:', err))
  await textTeam(`${who} paid their ${cost} invoice on Whop. It renews there every month now. ${OLD_PLAN(row.kind)} ${hubLink('/payments?tab=renewals')}`, 'Invoice paid')
  return true
}

/** They saved a card before their 30 days ended. False when it was already recorded. */
async function cardSaved(p: Payer): Promise<boolean> {
  if (await prisma.renewalInvoice.findFirst({ where: { whopMembershipId: p.membershipId }, select: { id: true } })) return false
  const row = await rowFor(p.email)
  if (!row) {
    await textTeamThrottled(`renewal-unknown-${p.membershipId}`, 365 * 24 * 3_600_000, `Someone saved a card on Whop for their monthly plan, but the Hub can't tell who: ${p.name ?? 'no name'}, ${p.email ?? 'no email'}. ${hubLink('/payments?tab=renewals')}`, 'Card saved')
    return true
  }
  const now = new Date()
  const saved = await prisma.renewalInvoice.updateMany({ where: { id: row.id, paidAt: null, cardSavedAt: null }, data: { cardSavedAt: now, whopMembershipId: p.membershipId } })
  if (!saved.count) return false
  const who = row.client?.name ?? row.name ?? p.name ?? p.email
  const cost = price(chargeCents(row))
  if (row.clientId) await writeLedger([{ clientId: row.clientId, kind: 'payment', title: `Saved a card on Whop for ${cost} a month`, detail: `Whop membership ${p.membershipId}. First charge ${shortDay(row.dueOn)}.`, occurredAt: now, source: 'renewal_card', sourceId: row.id }]).catch((err) => console.error('[renewals] ledger:', err))
  await textTeam(`${who} is staying: they saved a card on Whop. ${cost} a month, first charge ${shortDay(row.dueOn)}. ${OLD_PLAN(row.kind)} ${hubLink('/payments?tab=renewals')}`, 'Card saved')
  return true
}

/** One membership on an invoice's plan, by where Whop has it. True when that was news. */
export async function renewalMember(m: Payer & { status: string }, rowId?: string): Promise<boolean> {
  if (m.status === 'active' || m.status === 'completed') return renewalPaid(m, rowId)
  if (m.status === 'scheduled' || m.status === 'trialing') return cardSaved(m)
  if (['past_due', 'unresolved'].includes(m.status)) await textTeamThrottled(`renewal-declined-${m.membershipId}`, 7 * 24 * 3_600_000, `${m.name ?? m.email ?? 'A client'}'s card was declined on Whop for their monthly plan. ${hubLink('/payments?tab=renewals')}`, 'Card declined')
  return false
}

/** The net under the webhook: anyone on an invoice's plan the Hub hasn't marked yet. */
export async function catchRenewalPayments(): Promise<number> {
  const plans = await renewalPlanIds()
  let marked = 0
  for (const m of await whopMemberships({ fresh: true })) {
    if (!m.planId || !plans.has(m.planId)) continue
    const payer = { membershipId: m.id, email: m.email, name: m.name, status: m.status }
    const theirs = await prisma.renewalInvoice.findFirst({ where: { whopMembershipId: m.id }, select: { id: true, paidAt: true } })
    if (theirs?.paidAt) continue
    // Nobody it can be matched to is told once, by the webhook; this net only marks the ones it knows.
    if (!theirs && ['active', 'completed'].includes(m.status) && !(await rowFor(m.email))) continue
    if (await renewalMember(payer, theirs?.id)) marked++
  }
  return marked
}
