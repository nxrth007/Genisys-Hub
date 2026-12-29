/**
 * The list behind the $297 invoices (rules: ./plan.ts): one row per Stripe subscription with its date, kept in step
 * with Stripe for as long as Stripe answers, and where each one stands right now. Reads Stripe, Whop and Tagada;
 * writes only the Hub's own rows.
 */
import { randomBytes } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import { hubLink } from '@/lib/hub-alerts'
import { prisma } from '@/lib/prisma'
import { clientsForBilling, clientSubscriptionsView } from '@/lib/stripe-billing'
import { tagadaMembers } from '@/lib/tagada-signup'
import { textTeamThrottled } from '@/lib/team-sms'
import { whopMemberships } from '@/lib/whop-signup'
import { dayOf } from '../keep/plan'
import { dueOf, isSpecial, judge, PAYING, RENEWAL_CENTS, type Judged } from './plan'

const SWITCH_KEY = 'renewals.on'
const EARLY_KEY = 'renewals.early'
const THROUGH_KEY = 'renewals.through'
const SYNCED_KEY = 'renewals.syncedAt'
const CHASE_KEY = 'renewals.chase'

/** When the invoices were switched on, or null while they're off. */
export async function renewalsOn(): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: SWITCH_KEY } })
  return row && Number.isFinite(Date.parse(row.value)) ? row.value : null
}

export async function switchRenewals(on: boolean): Promise<void> {
  const value = on ? new Date().toISOString() : 'off'
  await prisma.appSetting.upsert({ where: { key: SWITCH_KEY }, create: { key: SWITCH_KEY, value }, update: { value } })
}

/** Whether unpaid ones are followed up (./chase.ts). Its own switch, off until someone turns it on. */
export const chaseOn = async (): Promise<boolean> => (await prisma.appSetting.findUnique({ where: { key: CHASE_KEY } }))?.value === 'on'

export async function switchChase(on: boolean): Promise<void> {
  const value = on ? 'on' : 'off'
  await prisma.appSetting.upsert({ where: { key: CHASE_KEY }, create: { key: CHASE_KEY, value }, update: { value } })
}

/** Whether they also go to people whose 30 days haven't ended: a saved card now, the first charge that day. */
export const renewalsEarly = async (): Promise<boolean> => (await prisma.appSetting.findUnique({ where: { key: EARLY_KEY } }))?.value === 'on'

export async function switchEarly(on: boolean): Promise<void> {
  const value = on ? 'on' : 'off'
  await prisma.appSetting.upsert({ where: { key: EARLY_KEY }, create: { key: EARLY_KEY, value }, update: { value } })
}

/** The last date that goes out by itself ("2026-12-28"): everyone due after it waits. Null: no limit. */
export const renewalsThrough = async (): Promise<string | null> => (await prisma.appSetting.findUnique({ where: { key: THROUGH_KEY } }))?.value || null

export async function limitRenewals(through: string | null): Promise<void> {
  const value = through ?? ''
  await prisma.appSetting.upsert({ where: { key: THROUGH_KEY }, create: { key: THROUGH_KEY, value }, update: { value } })
}

/**
 * Clients whose last payment on Whop failed and who pay nowhere now get a row of their own, once, unless an invoice
 * already has them. Ones who left stay out. Returns how many were added.
 */
export async function addLapsed(now: number = Date.now()): Promise<number> {
  const [members, clients, rows] = await Promise.all([whopMemberships({ fresh: true }), clientsForBilling(), prisma.renewalInvoice.findMany({ select: { clientId: true, subscriptionId: true } })])
  const taken = new Set(rows.map((r) => r.clientId))
  let added = 0
  for (const c of clients) {
    if (c.archived || ['churned', 'denied'].includes(c.lifecycle) || taken.has(c.id)) continue
    const emails = new Set(c.emails.map((e) => e?.trim().toLowerCase()).filter(Boolean))
    const theirs = members.filter((m) => m.email && emails.has(m.email.toLowerCase()))
    const owed = theirs.find((m) => ['past_due', 'unresolved'].includes(m.status))
    if (!owed || theirs.some((m) => PAYING.has(m.status))) continue
    await prisma.renewalInvoice.create({
      data: { subscriptionId: `whop:${owed.id}`, clientId: c.id, name: owed.name ?? c.people?.find((p) => p?.trim()) ?? null, email: owed.email!.toLowerCase(), phone: owed.phone, amountCents: RENEWAL_CENTS, dueOn: dayOf(new Date(now)), kind: 'lapsed', stripeStatus: 'whop_past_due', token: randomBytes(18).toString('base64url') },
    })
    added++
  }
  return added
}

/**
 * Copies every live subscription's date and state into the Hub. A row that has gone out keeps its date. One Stripe
 * no longer lists stays as it was. Returns why it couldn't, or null.
 */
export async function syncRenewals(o: { refresh?: boolean } = {}): Promise<string | null> {
  const view = await clientSubscriptionsView(o)
  if (view.error || !view.rows.length) {
    const why = view.error ?? 'Stripe listed no subscriptions'
    await textTeamThrottled('renewals-stripe', 24 * 3_600_000, `Stripe isn't answering the Hub any more (${why.slice(0, 120)}). The $297 invoices keep going from the dates already saved. ${hubLink('/payments?tab=renewals')}`, 'Renewal invoices').catch(() => null)
    return why
  }
  const had = new Map((await prisma.renewalInvoice.findMany()).map((r) => [r.subscriptionId, r]))
  const now = new Date()
  for (const s of view.rows) {
    if (!s.livemode) continue
    const old = had.get(s.id)
    const over = ['canceled', 'incomplete', 'incomplete_expired'].includes(s.status)
    if (!old && over) continue
    const due = dueOf(s)
    if (!old && !due) continue
    const monthly = s.currency.toLowerCase() === 'usd' && s.interval === 'month' && s.intervalCount === 1
    const data = {
      customerId: s.customerId,
      // A client someone matched by hand stays matched.
      clientId: s.client?.id ?? old?.clientId ?? null,
      name: s.name ?? old?.name ?? null,
      email: s.email?.trim().toLowerCase() || old?.email || null,
      phone: s.phone ?? old?.phone ?? null,
      amountCents: monthly ? s.amountCents : null,
      stripeStatus: s.status,
      stripePaused: s.collectionPaused,
      stripeEnding: s.cancelAtPeriodEnd,
      ...(due && !over && !old?.sendingAt && !old?.paidAt ? due : {}),
    }
    if (!old) await prisma.renewalInvoice.create({ data: { ...data, ...due!, subscriptionId: s.id, token: randomBytes(18).toString('base64url') } })
    else if (Object.entries(data).some(([k, v]) => old[k as keyof typeof old] !== v)) await prisma.renewalInvoice.update({ where: { id: old.id }, data: { ...data, syncedAt: now } })
  }
  const value = now.toISOString()
  await prisma.appSetting.upsert({ where: { key: SYNCED_KEY }, create: { key: SYNCED_KEY, value }, update: { value } })
  return null
}

export const ROW = { client: { select: { id: true, name: true, siteUrl: true, lifecycle: true, archivedAt: true, contactPhone: true, contactName: true } } } as const satisfies Prisma.RenewalInvoiceInclude
export type Row = Prisma.RenewalInvoiceGetPayload<{ include: typeof ROW }>

export type Elsewhere = { whop: Map<string, string[]>; tagada: Map<string, string[]>; emails: Map<string, string[]> }

const byEmail = (members: { email: string | null; status: string }[]) => {
  const out = new Map<string, string[]>()
  for (const m of members) if (m.email) out.set(m.email.toLowerCase(), [...(out.get(m.email.toLowerCase()) ?? []), m.status])
  return out
}

/** Who pays on Whop and Tagada right now, and every email we have for each client. Throws when either can't be asked. */
export async function payingElsewhere(): Promise<Elsewhere> {
  const [whop, tagada, clients] = await Promise.all([whopMemberships({ fresh: true }), tagadaMembers({ fresh: true }), clientsForBilling()])
  return { whop: byEmail(whop), tagada: byEmail(tagada), emails: new Map(clients.map((c) => [c.id, c.emails.map((e) => e?.trim().toLowerCase() ?? '').filter(Boolean)])) }
}

export const emailsOf = (r: Pick<Row, 'email' | 'clientId'>, e: Elsewhere): string[] => [...new Set([r.email ?? '', ...(r.clientId ? (e.emails.get(r.clientId) ?? []) : [])].filter(Boolean))]

export function standing(r: Row, all: readonly Pick<Row, 'id' | 'clientId' | 'sendingAt' | 'paidAt'>[], e: Elsewhere): Judged {
  const emails = emailsOf(r, e)
  return judge({
    kind: r.kind,
    decision: r.decision,
    paid: !!r.paidAt,
    saved: !!r.cardSavedAt,
    sent: !!r.sendingAt,
    stripeStatus: r.stripeStatus,
    stripePaused: r.stripePaused,
    stripeEnding: r.stripeEnding,
    amountCents: r.amountCents,
    email: r.email,
    phone: r.phone ?? r.client?.contactPhone ?? null,
    client: r.client ? { left: !!r.client.archivedAt || ['churned', 'denied'].includes(r.client.lifecycle), siteUrl: r.client.siteUrl } : null,
    whop: emails.flatMap((x) => e.whop.get(x) ?? []),
    tagada: emails.flatMap((x) => e.tagada.get(x) ?? []),
    invoicedTwice: !!r.clientId && all.some((x) => x.id !== r.id && x.clientId === r.clientId && (x.sendingAt || x.paidAt)),
    flag: r.flag,
  })
}

// --- For the page staff see ------------------------------------------------------------

export type RenewalRow = {
  id: string
  name: string
  clientId: string | null
  email: string | null
  dueOn: string
  kind: string
  /** What theirs charges a month. */
  cents: number
  /** The New Year's special: the first payment covers 3 months. */
  special: boolean
  state: Judged['state']
  why: string | null
  note: string | null
  /** Sent but something didn't go: which, and why. */
  problem: string | null
  sentAt: string | null
  opens: number
  /** Where their follow-ups stand, once the invoice is out. */
  chase: string | null
  chaseHeld: boolean
  paidAt: string | null
  cardSavedAt: string | null
  link: string
}
export type RenewalList = { on: string | null; early: boolean; through: string | null; chase: boolean; today: string; syncedAt: string | null; stripeError: string | null; elsewhereError: string | null; rows: RenewalRow[] }

/** `line`: ./chase.ts's words for a row, handed in so the two files don't load each other. */
export async function renewalList(line?: (r: Row, on: boolean) => string | null): Promise<RenewalList> {
  const stripeError = await syncRenewals().catch((err) => (err instanceof Error ? err.message : String(err)))
  let elsewhereError: string | null = null
  const [on, early, through, chase, synced, rows, elsewhere] = await Promise.all([
    renewalsOn(),
    renewalsEarly(),
    renewalsThrough(),
    chaseOn(),
    prisma.appSetting.findUnique({ where: { key: SYNCED_KEY } }),
    prisma.renewalInvoice.findMany({ include: ROW, orderBy: [{ dueOn: 'asc' }, { name: 'asc' }] }),
    payingElsewhere().catch((err): Elsewhere => {
      elsewhereError = err instanceof Error ? err.message : String(err)
      return { whop: new Map(), tagada: new Map(), emails: new Map() }
    }),
  ])
  return {
    on,
    early,
    through,
    chase,
    today: dayOf(new Date()),
    syncedAt: synced?.value ?? null,
    stripeError,
    elsewhereError,
    rows: rows.map((r) => ({
      id: r.id,
      name: r.client?.name ?? r.name ?? r.email ?? 'Unknown',
      clientId: r.clientId,
      email: r.email,
      dueOn: r.dueOn,
      kind: r.kind,
      cents: RENEWAL_CENTS,
      special: isSpecial(r),
      ...standing(r, rows, elsewhere),
      note: r.decisionNote,
      problem: r.sendingAt && !r.paidAt ? [r.emailError && `Email: ${r.emailError}`, r.smsError && `Text: ${r.smsError}`].filter(Boolean).join('. ') || null : null,
      sentAt: (r.emailSentAt ?? r.smsSentAt ?? r.sendingAt)?.toISOString() ?? null,
      opens: r.opens,
      chase: line?.(r, chase) ?? null,
      chaseHeld: !!r.chaseHold,
      paidAt: r.paidAt?.toISOString() ?? null,
      cardSavedAt: r.cardSavedAt?.toISOString() ?? null,
      link: hubLink(`/invoice/${r.token}`),
    })),
  }
}

/** A person's word on one: send it, skip it, or back to the rules. Not once it has gone out. */
export async function decide(id: string, decision: 'send' | 'skip' | null, note: string | null, by: string | null): Promise<string | null> {
  const saved = await prisma.renewalInvoice.updateMany({ where: { id, sendingAt: null, paidAt: null }, data: { decision, decisionNote: note, decidedBy: by, decidedAt: decision ? new Date() : null } })
  return saved.count ? null : 'That one has already gone out.'
}

/** Which client a Stripe customer is, when their emails don't match. */
export async function matchClient(id: string, clientId: string): Promise<string | null> {
  if (!(await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } }))) return 'No such client.'
  const saved = await prisma.renewalInvoice.updateMany({ where: { id, sendingAt: null }, data: { clientId, flag: null, checkedAt: null } })
  return saved.count ? null : 'That one has already gone out.'
}
