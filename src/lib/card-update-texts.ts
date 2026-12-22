/**
 * Sends the card-update text (src/lib/card-update-plan.ts). Every five minutes, 11 AM to 8 PM
 * Eastern, it asks Stripe for open invoices and texts each client whose subscription payment
 * failed, once per invoice, from the Lead Genisys GHL line.
 *
 * It reads Stripe instead of waiting on the webhook because most trials end in the evening or at
 * night: the text has to wait for the morning anyway, and a missed delivery can't lose one.
 *
 * Before a text goes, the subscription is told to keep the card its next payment succeeds with.
 * Checkout leaves that off, so without it the client pays with a new card and next month Stripe
 * charges the old, failing one again.
 *
 * OFF until switched on: AppSetting stripe.cardTexts holds the time it was turned on (POST
 * /api/admin/card-update-texts). Only invoices made after that are texted, so turning it on
 * never texts the failures already sitting there; those are the win-back's (src/lib/winback).
 */
import { prisma } from '@/lib/prisma'
import { paymentsStripeKey, stripeList, stripeRead } from '@/lib/stripe-billing'
import { nudgeHoursOk } from '@/lib/signup-nudge-plan'
import { textFromTeamLine } from '@/lib/stripe-signup-alerts'
import { resolveClient, stripeWrite } from '@/lib/winback/engine'
import { canChangeSubscriptions } from '@/lib/stripe-subscription-actions'
import { planCardUpdate, readFailedInvoice, type CardUpdatePlan, type FailedInvoice } from '@/lib/card-update-plan'

const SWITCH_KEY = 'stripe.cardTexts'
const CLAIM_PREFIX = 'stripe.cardText:'
const EVERY_MS = 5 * 60_000
let last = 0
let running = false

/** When the texts were turned on, or null while they're off. */
export async function cardTextsSince(): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: SWITCH_KEY } })
  return row && Number.isFinite(Date.parse(row.value)) ? row.value : null
}

export async function switchCardTexts(on: boolean, now: number = Date.now()): Promise<string | null> {
  // Pressing On twice keeps the first time, so nothing in between is skipped.
  if (on && (await cardTextsSince())) return cardTextsSince()
  const value = on ? new Date(now).toISOString() : 'off'
  await prisma.appSetting.upsert({ where: { key: SWITCH_KEY }, create: { key: SWITCH_KEY, value }, update: { value } })
  return on ? value : null
}

/** Open invoices whose subscription payment failed, newest first. Throws when Stripe can't be read. */
async function failedInvoices(key: string): Promise<FailedInvoice[]> {
  const list = await stripeList(key, '/invoices?status=open&collection_method=charge_automatically')
  if (list.error) throw new Error(list.error)
  return list.items.map(readFailedInvoice).filter((i): i is FailedInvoice => !!i)
}

async function planFor(key: string, inv: FailedInvoice): Promise<CardUpdatePlan> {
  const sub = await stripeRead(key, `/subscriptions/${encodeURIComponent(inv.subscriptionId ?? '')}`)
  const s = sub.ok && sub.data && typeof sub.data === 'object' ? (sub.data as { status?: unknown; cancel_at_period_end?: unknown }) : null
  const client = await resolveClient(inv.email, inv.name)
  const [row, campaign] = await Promise.all([
    client ? prisma.client.findUnique({ where: { id: client.id }, select: { lifecycle: true } }) : null,
    prisma.winbackCampaign.findFirst({ where: { stripeInvoiceId: inv.id, messages: { some: { status: 'sent' } } }, select: { id: true } }),
  ])
  const facts = { subscriptionStatus: s && typeof s.status === 'string' ? s.status : null, cancelAtPeriodEnd: s?.cancel_at_period_end === true, churned: row?.lifecycle === 'churned', winbackSent: !!campaign }
  const plan = planCardUpdate({ ...inv, phone: inv.phone ?? client?.contactPhone ?? null }, { ...facts, optedOut: false })
  if (!plan.send) return plan
  const optout = await prisma.appSetting.findUnique({ where: { key: `winback.optout:${plan.to}` } })
  return optout ? { send: false, why: 'they texted STOP' } : plan
}

/** Makes the subscription charge the card its next payment succeeds with from then on. Charges nothing itself. */
async function keepNextCard(subscriptionId: string): Promise<{ ok: true } | { ok: false; why: string }> {
  const res = await stripeWrite(`/subscriptions/${encodeURIComponent(subscriptionId)}`, { 'payment_settings[save_default_payment_method]': 'on_subscription' }, `card-text-keep-${crypto.randomUUID()}`)
  return res.ok ? { ok: true } : { ok: false, why: res.error ?? 'Stripe gave no reason' }
}

/** One text per invoice, ever: true for the first caller only. */
async function claim(invoiceId: string, value: string): Promise<boolean> {
  try {
    await prisma.appSetting.create({ data: { key: `${CLAIM_PREFIX}${invoiceId}`, value } })
    return true
  } catch (err) {
    if (!!err && typeof err === 'object' && (err as { code?: unknown }).code === 'P2002') return false
    throw err
  }
}

/** The scheduler's turn. Returns how many texts went out. Nothing happens while the switch is off. */
export async function maybeSendCardUpdateTexts(now: number = Date.now()): Promise<number> {
  if (process.env.NODE_ENV !== 'production') return 0
  if (running || now - last < EVERY_MS) return 0
  if (!nudgeHoursOk(now)) return 0
  last = now
  running = true
  try {
    const since = await cardTextsSince()
    if (!since) return 0
    const key = await paymentsStripeKey()
    if (!key) return 0
    let sent = 0
    for (const inv of await failedInvoices(key.value)) {
      if (inv.createdMs < Date.parse(since)) continue
      if (await prisma.appSetting.findUnique({ where: { key: `${CLAIM_PREFIX}${inv.id}` } })) continue
      const plan = await planFor(key.value, inv)
      // Not claimed: a phone number added later, or Stripe answering next time, still gets it out.
      if (!plan.send) continue
      // The text promises the new card is used from then on, so no text until Stripe agrees. Tried again next time.
      const kept = await keepNextCard(inv.subscriptionId ?? '')
      if (!kept.ok) {
        console.warn(`[card-texts] ${inv.id}: not sent, Stripe wouldn't keep the new card: ${kept.why}`)
        continue
      }
      const who = inv.name ?? inv.email ?? inv.customerId
      // Claimed before it goes: a crash in between loses one text, never sends two.
      if (!(await claim(inv.id, JSON.stringify({ at: new Date(now).toISOString(), who, to: plan.to })))) continue
      const out = await textFromTeamLine(plan)
      if (out.sent) sent++
      else console.warn(`[card-texts] ${inv.id}: not sent: ${out.why}`)
      await prisma.appSetting.update({ where: { key: `${CLAIM_PREFIX}${inv.id}` }, data: { value: JSON.stringify({ at: new Date(now).toISOString(), who, to: plan.to, sent: out.sent, why: out.sent ? null : out.why }) } })
    }
    return sent
  } finally {
    running = false
  }
}

/** Every failed payment open right now and what the text would do with it (sends nothing), plus the ones already texted. */
export async function cardTextsPreview() {
  const since = await cardTextsSince()
  const texted = (await prisma.appSetting.findMany({ where: { key: { startsWith: CLAIM_PREFIX } } })).map((r) => ({ invoice: r.key.slice(CLAIM_PREFIX.length), ...(JSON.parse(r.value) as object) }))
  const key = await paymentsStripeKey()
  if (!key) return { on: !!since, since, open: [], texted }
  const open = []
  for (const inv of await failedInvoices(key.value)) {
    const plan = await planFor(key.value, inv)
    open.push({ invoice: inv.id, who: inv.name ?? inv.email, amount: inv.amount, attempts: inv.attempts, madeAt: new Date(inv.createdMs).toISOString(), beforeSwitchOn: !since || inv.createdMs < Date.parse(since), ...(plan.send ? { wouldText: plan.to, message: plan.message } : { skipped: plan.why }) })
  }
  // False means the Stripe key can't change subscriptions, and no text would go.
  return { on: !!since, since, canKeepCard: await canChangeSubscriptions(), open, texted }
}
