/**
 * Win-back campaigns: enrolling a failed trial-end conversion, applying the
 * $150/month offer in Stripe, stopping a sequence when they pay, cancel,
 * reply or opt out, and the backfill that scans Stripe for failures that
 * happened before this shipped. The rules and the words are in ./plan.ts;
 * ./dispatch.ts sends.
 *
 * Reading Stripe uses the Payments page's key. The writes the offer needs (a
 * coupon on the subscription, a credit note on the open invoice) use the
 * Hub's own Stripe key, "Stripe Official Restricted" (rk_live_…vmym), which
 * Alex gave Coupons, Credit notes and Subscriptions: Write — checked live
 * with a no-op probe (canWriteOffer), never assumed. Alex widens the key he
 * has; there is no separate win-back key (2026-12-21).
 */
import { prisma } from '@/lib/prisma'
import { hubLink } from '@/lib/hub-alerts'
import { createHash } from 'node:crypto'
import { firstSecret, stripeCustomer, STRIPE_KEY_ENTRIES } from '@/lib/stripe-onboarding'
import { invoicePeriodStart } from '@/lib/stripe-onboarding-plan'
import { billingSnapshot, paymentsStripeKey, stripeRead } from '@/lib/stripe-billing'
import { MESSAGE_DELAY_MS, nextSendTime, OFFER_AMOUNT_OFF_CENTS, OFFER_MONTHS, qualifyTrialConversionFailure, winbackChannel, winbackMessage, workTier, type WinbackWork } from './plan'
import { getWinbackWork } from './proof'

/** The Hub's own Stripe key writes the offer ("Stripe Official Restricted", rk_live_…vmym). */
export const WINBACK_WRITE_KEY_ENTRIES = STRIPE_KEY_ENTRIES

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
const ms = (secs: unknown): number | null => {
  const n = num(secs)
  return n ? n * 1000 : null
}
const idOf = (v: unknown): string | null => (typeof v === 'string' ? str(v) : isObj(v) ? str(v.id) : null)

export async function log(campaignId: string | null, action: string, detail: Record<string, unknown> = {}, messageId?: string | null): Promise<void> {
  await prisma.winbackLog.create({ data: { campaignId, messageId: messageId ?? null, action, detail: detail as object } }).catch((err) => console.error('[winback] log:', err))
}

// --- Stripe ----------------------------------------------------------------------

const STRIPE = 'https://api.stripe.com/v1'

export type StripeWriteAnswer = { ok: boolean; status: number; data: unknown; error: string | null }

/**
 * One POST to Stripe with the win-back write key and an idempotency key, so a
 * retried enrollment can never coupon or credit twice. Never throws.
 */
export async function stripeWrite(path: string, params: Record<string, string>, idempotencyKey: string): Promise<StripeWriteAnswer> {
  const key = await firstSecret(WINBACK_WRITE_KEY_ENTRIES)
  if (!key) return { ok: false, status: 0, data: null, error: `the Vault has no "${WINBACK_WRITE_KEY_ENTRIES[0]}"` }
  try {
    const res = await fetch(`${STRIPE}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key.value}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Idempotency-Key': idempotencyKey },
      body: new URLSearchParams(params).toString(),
      cache: 'no-store',
      signal: AbortSignal.timeout(15_000),
    })
    const data: unknown = await res.json().catch(() => ({}))
    const err = isObj(data) && isObj(data.error) && typeof data.error.message === 'string' ? data.error.message.slice(0, 300) : null
    return { ok: res.ok, status: res.status, data, error: res.ok ? null : (err ?? `Stripe answered ${res.status}`) }
  } catch (err) {
    return { ok: false, status: 0, data: null, error: `Stripe couldn't be reached: ${err instanceof Error ? err.message : String(err)}` }
  }
}

let writeProbe: { at: number; fingerprint: string; ok: boolean } | null = null

/**
 * Can the key apply the offer? Asks Stripe to make a coupon with no amount: a
 * key without Coupons: Write is refused (401/403) before the check, a key with
 * it gets "must provide amount_off" (400). Nothing is created. Kept 10
 * minutes; a Stripe hiccup isn't kept and reads as "not yet".
 */
export async function canWriteOffer(): Promise<boolean> {
  const key = await firstSecret(WINBACK_WRITE_KEY_ENTRIES)
  if (!key) return false
  const fingerprint = createHash('sha256').update(key.value).digest('hex')
  if (writeProbe && writeProbe.fingerprint === fingerprint && Date.now() - writeProbe.at < 10 * 60_000) return writeProbe.ok
  try {
    const res = await fetch(`${STRIPE}/coupons`, { method: 'POST', headers: { Authorization: `Bearer ${key.value}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: '', cache: 'no-store', signal: AbortSignal.timeout(10_000) })
    await res.arrayBuffer().catch(() => null)
    if (res.status === 400) writeProbe = { at: Date.now(), fingerprint, ok: true }
    else if (res.status === 401 || res.status === 403) writeProbe = { at: Date.now(), fingerprint, ok: false }
    else return false
    return writeProbe.ok
  } catch {
    return false
  }
}

/** Stripe's own payment page for an open invoice (invoice.stripe.com/…), or null when it isn't open or can't be read. */
export async function payUrlFor(invoiceId: string): Promise<{ url: string | null; status: string | null }> {
  const invoice = await readStripe(`/invoices/${encodeURIComponent(invoiceId)}`)
  if (!invoice) return { url: null, status: null }
  const status = str(invoice.status)
  return { url: status === 'open' ? str(invoice.hosted_invoice_url) : null, status }
}

async function readStripe(path: string): Promise<Obj | null> {
  const key = await paymentsStripeKey()
  if (!key) return null
  const r = await stripeRead(key.value, path)
  return r.ok && isObj(r.data) ? r.data : null
}

/** The subscription an invoice bills, old shape (invoice.subscription) or new (invoice.parent.subscription_details). */
export function invoiceSubscriptionId(invoice: Obj): string | null {
  const direct = idOf(invoice.subscription)
  if (direct) return direct
  const parent = isObj(invoice.parent) ? invoice.parent : null
  const details = parent && isObj(parent.subscription_details) ? parent.subscription_details : null
  return details ? idOf(details.subscription) : null
}

// --- Who the customer is in the Hub ------------------------------------------------

/** The client a Stripe customer is: by email first (contact, onboarding form, logins), then exact name. */
export async function resolveClient(email: string | null, name: string | null): Promise<{ id: string; name: string; contactName: string | null; contactEmail: string | null; contactPhone: string | null } | null> {
  const select = { id: true, name: true, contactName: true, contactEmail: true, contactPhone: true }
  const clean = email?.trim().toLowerCase() ?? ''
  if (clean) {
    const byContact = await prisma.client.findFirst({ where: { contactEmail: { equals: clean, mode: 'insensitive' } }, select })
    if (byContact) return byContact
    const intake = await prisma.clientIntake.findFirst({ where: { leadEmail: { equals: clean, mode: 'insensitive' }, clientId: { not: null } }, orderBy: { receivedAt: 'desc' }, select: { clientId: true } }).catch(() => null)
    if (intake?.clientId) {
      const c = await prisma.client.findUnique({ where: { id: intake.clientId }, select })
      if (c) return c
    }
    const user = await prisma.user.findFirst({ where: { email: { equals: clean, mode: 'insensitive' }, clientId: { not: null } }, select: { clientId: true } }).catch(() => null)
    if (user?.clientId) {
      const c = await prisma.client.findUnique({ where: { id: user.clientId }, select })
      if (c) return c
    }
  }
  const n = name?.trim() ?? ''
  if (n) {
    const matches = await prisma.client.findMany({ where: { OR: [{ name: { equals: n, mode: 'insensitive' } }, { contactName: { equals: n, mode: 'insensitive' } }] }, select, take: 2 })
    if (matches.length === 1) return matches[0]
  }
  return null
}

// --- Enrollment ---------------------------------------------------------------------

export type EnrollInput = {
  invoiceId: string
  subscriptionId: string | null
  customerId: string | null
  amountDueCents: number | null
  billingReason: string | null
  /** The invoice's period start (ms) when the caller has it. */
  periodStartMs: number | null
  attempt: number | null
  failedAtMs: number
  livemode: boolean
  source: 'webhook' | 'backfill'
}

export type EnrollOutcome =
  | { outcome: 'created'; campaignId: string; clientName: string | null; tier: number | null }
  | { outcome: 'needs_review'; campaignId: string; why: string }
  | { outcome: 'already'; campaignId: string }
  | { outcome: 'skipped'; why: string }

/**
 * One campaign per failed trial-end conversion invoice, however many times
 * Stripe retries it. Qualifies the failure, freezes the SEO proof, renders all
 * three messages, and queues message 1 for 20 minutes out (inside the send
 * window). Nothing here sends; the dispatcher and its gates do.
 */
export async function enrollWinback(o: EnrollInput): Promise<EnrollOutcome> {
  const existing = await prisma.winbackCampaign.findUnique({ where: { stripeInvoiceId: o.invoiceId }, select: { id: true, attemptCount: true } })
  if (existing) {
    if (o.attempt && o.attempt > existing.attemptCount) await prisma.winbackCampaign.update({ where: { id: existing.id }, data: { attemptCount: o.attempt } }).catch(() => null)
    return { outcome: 'already', campaignId: existing.id }
  }
  if (!o.livemode) return { outcome: 'skipped', why: 'test mode' }

  // Fill what the event didn't carry from the invoice itself.
  let subscriptionId = o.subscriptionId
  let customerId = o.customerId
  let billingReason = o.billingReason
  let periodStartMs = o.periodStartMs
  let amountDueCents = o.amountDueCents
  if (!subscriptionId || !customerId || !billingReason) {
    const invoice = await readStripe(`/invoices/${encodeURIComponent(o.invoiceId)}`)
    if (invoice) {
      subscriptionId = subscriptionId ?? invoiceSubscriptionId(invoice)
      customerId = customerId ?? idOf(invoice.customer)
      billingReason = billingReason ?? str(invoice.billing_reason)
      const lineStart = invoicePeriodStart(invoice)
      periodStartMs = periodStartMs ?? (lineStart ? Date.parse(lineStart) : null)
      amountDueCents = amountDueCents ?? num(invoice.amount_due)
    }
  }
  if (!subscriptionId || !customerId) return { outcome: 'skipped', why: 'no subscription or customer on the invoice' }

  const sub = await readStripe(`/subscriptions/${encodeURIComponent(subscriptionId)}`)
  const trialEndMs = sub ? ms(sub.trial_end) : null
  const qualified = qualifyTrialConversionFailure({ livemode: o.livemode, billingReason, trialEndMs, periodStartMs, failedAtMs: o.failedAtMs })
  if (!qualified.ok) return { outcome: 'skipped', why: qualified.reason }

  const customer = await stripeCustomer(customerId)
  const client = await resolveClient(customer?.email ?? null, customer?.name ?? null)
  const work = await getWinbackWork(client?.id ?? null)
  const tier = workTier(work)

  const campaign = await prisma.winbackCampaign.create({
    data: {
      clientId: client?.id ?? null,
      stripeInvoiceId: o.invoiceId,
      stripeSubscriptionId: subscriptionId,
      stripeCustomerId: customerId,
      customerEmail: client?.contactEmail ?? customer?.email ?? null,
      customerName: customer?.name ?? client?.contactName ?? client?.name ?? null,
      customerPhone: client?.contactPhone ?? customer?.phone ?? null,
      failedAt: new Date(o.failedAtMs),
      amountDueCents,
      attemptCount: o.attempt ?? 1,
      billingReason,
      status: tier && client ? 'active' : 'needs_review',
      stoppedReason: tier ? (client ? null : 'no Hub client matches this Stripe customer: check the match, then re-enroll') : 'no live site to point at: a person takes it from here',
      seoSnapshot: work as unknown as object,
      seoTier: tier,
      source: o.source,
      livemode: o.livemode,
    },
  })
  await log(campaign.id, 'created', { source: o.source, qualified: true, clientId: client?.id ?? null, tier })

  if (!tier || !client) {
    return { outcome: 'needs_review', campaignId: campaign.id, why: campaign.stoppedReason ?? 'needs review' }
  }

  // A backfilled failure happened days ago: the message goes 20 minutes from now instead.
  const base = o.source === 'backfill' ? Date.now() : o.failedAtMs
  await renderAndQueueMessage(campaign.id, { name: campaign.customerName, business: client.name, work, dueAtMs: nextSendTime(base + MESSAGE_DELAY_MS), hasPhone: !!campaign.customerPhone, hasEmail: !!campaign.customerEmail, invoiceId: o.invoiceId, amountDueCents })
  return { outcome: 'created', campaignId: campaign.id, clientName: client.name, tier }
}

/** The public link the messages carry: a Hub redirect that outlives any Stripe session. */
export const offerUrlFor = (offerToken: string) => hubLink(`/api/public/winback-offer/${offerToken}`)

async function renderAndQueueMessage(campaignId: string, o: { name: string | null; business: string | null; work: WinbackWork; dueAtMs: number; hasPhone: boolean; hasEmail: boolean; invoiceId: string; amountDueCents: number | null }): Promise<void> {
  const channel = winbackChannel(o.hasEmail, o.hasPhone)
  if (!channel) {
    await prisma.winbackCampaign.update({ where: { id: campaignId }, data: { status: 'needs_review', stoppedReason: 'no phone and no email to reach them at' } })
    await log(campaignId, 'blocked', { reason: 'no_contact_details' })
    return
  }
  const smsOptOut = (await setting('winback.smsOptOut')) === 'true'
  const pay = await payUrlFor(o.invoiceId)
  // No pay link renders "[pay link]", which brokenRender holds: the page shows it, nothing sends.
  const copy = winbackMessage(channel, { name: o.name, business: o.business, work: o.work, payUrl: pay.url, amountDueCents: o.amountDueCents, smsOptOut })
  await prisma.winbackMessage.create({ data: { campaignId, step: 1, channel, dueAt: new Date(o.dueAtMs), renderedSubject: copy.subject, renderedBody: copy.body } })
  await log(campaignId, 'rendered', { channel, payLink: !!pay.url, invoiceStatus: pay.status })
}

/**
 * Re-read the work done and re-render a campaign's message, replacing every
 * message that hasn't gone (the 3-message drafts before 2026-12-21, or a
 * message rendered before more SEO work landed). Never touches a sent one:
 * a campaign that has sent anything is left alone.
 */
export async function rerenderWinback(campaignId: string): Promise<{ ok: boolean; why: string }> {
  const c = await prisma.winbackCampaign.findUnique({ where: { id: campaignId }, include: { client: { select: { name: true } }, messages: { select: { status: true } } } })
  if (!c) return { ok: false, why: 'no such campaign' }
  if (!['active', 'needs_review'].includes(c.status)) return { ok: false, why: `campaign ${c.status}` }
  if (c.messages.some((m) => m.status === 'sent' || m.status === 'sending')) return { ok: false, why: 'a message already went' }
  if (!c.clientId) return { ok: false, why: 'no Hub client matched' }
  const work = await getWinbackWork(c.clientId)
  const tier = workTier(work)
  await prisma.winbackMessage.deleteMany({ where: { campaignId: c.id, status: { in: ['queued', 'skipped', 'canceled', 'failed'] } } })
  await prisma.winbackCampaign.update({
    where: { id: c.id },
    data: { seoSnapshot: work as unknown as object, seoTier: tier, ...(tier ? {} : { status: 'needs_review', stoppedReason: 'no live site to point at: a person takes it from here' }) },
  })
  if (!tier) return { ok: false, why: 'no live site' }
  if (c.status === 'needs_review' && c.stoppedReason?.startsWith('no live site')) {
    await prisma.winbackCampaign.update({ where: { id: c.id }, data: { status: 'active', stoppedReason: null } })
  }
  await renderAndQueueMessage(c.id, { name: c.customerName, business: c.client?.name ?? null, work, dueAtMs: nextSendTime(Date.now() + MESSAGE_DELAY_MS), hasPhone: !!c.customerPhone, hasEmail: !!c.customerEmail, invoiceId: c.stripeInvoiceId, amountDueCents: c.amountDueCents })
  await log(c.id, 'rerendered', { tier })
  return { ok: true, why: 'rendered' }
}

export async function rerenderAllWinback(): Promise<Array<{ campaignId: string; who: string | null; ok: boolean; why: string }>> {
  const open = await prisma.winbackCampaign.findMany({ where: { status: { in: ['active', 'needs_review'] }, clientId: { not: null } }, select: { id: true, customerName: true } })
  const out: Array<{ campaignId: string; who: string | null; ok: boolean; why: string }> = []
  for (const c of open) out.push({ campaignId: c.id, who: c.customerName, ...(await rerenderWinback(c.id)) })
  return out
}

// --- The offer in Stripe ---------------------------------------------------------------

/**
 * Make the $150/month offer real in Stripe, idempotently: a once coupon
 * (−$147) on the subscription covers the next cycle, and a credit note on the
 * open trial-end invoice brings the amount Stripe is retrying down to $150 —
 * two discounted months in all. Runs when Alex approves a campaign; the
 * message holds until it has worked (decideSend's offer_not_applied).
 */
export async function applyWinbackOffer(campaignId: string): Promise<{ ok: boolean; error: string | null }> {
  const c = await prisma.winbackCampaign.findUnique({ where: { id: campaignId } })
  if (!c) return { ok: false, error: 'no such campaign' }
  if (c.offerAppliedAt) return { ok: true, error: null }

  let couponId = c.offerCouponId
  if (!couponId) {
    const coupon = await stripeWrite('/coupons', {
      amount_off: String(OFFER_AMOUNT_OFF_CENTS),
      currency: 'usd',
      duration: 'once',
      name: `Win-back case study ($150 x ${OFFER_MONTHS} months)`,
      'metadata[winback_campaign_id]': c.id,
      'metadata[winback_invoice_id]': c.stripeInvoiceId,
    }, `winback-coupon-${c.id}`)
    if (!coupon.ok) return fail(c.id, `coupon: ${coupon.error}`)
    couponId = isObj(coupon.data) ? str(coupon.data.id) : null
    if (!couponId) return fail(c.id, 'coupon: Stripe answered without an id')
    await prisma.winbackCampaign.update({ where: { id: c.id }, data: { offerCouponId: couponId } })
  }

  // The open invoice down to $150: a credit note reduces an open invoice's amount due, so Stripe's own retries collect the offer price.
  const credit = await stripeWrite('/credit_notes', {
    invoice: c.stripeInvoiceId,
    'lines[0][type]': 'custom_line_item',
    'lines[0][description]': `Case-study rate: $150/month for ${OFFER_MONTHS} months (month 1)`,
    'lines[0][quantity]': '1',
    'lines[0][unit_amount]': String(OFFER_AMOUNT_OFF_CENTS),
    memo: 'Case-study partner rate',
  }, `winback-credit-${c.id}`)
  if (!credit.ok) return fail(c.id, `credit note: ${credit.error}`)

  // The coupon on the subscription covers the cycle after it (duration "once": exactly one more invoice).
  const discount = await stripeWrite(`/subscriptions/${encodeURIComponent(c.stripeSubscriptionId)}`, { 'discounts[0][coupon]': couponId }, `winback-discount-${c.id}`)
  if (!discount.ok) return fail(c.id, `subscription discount: ${discount.error}`)

  await prisma.winbackCampaign.update({ where: { id: c.id }, data: { offerAppliedAt: new Date(), offerError: null } })
  await log(c.id, 'offer_applied', { couponId, invoice: c.stripeInvoiceId })
  return { ok: true, error: null }
}

async function fail(campaignId: string, error: string): Promise<{ ok: false; error: string }> {
  await prisma.winbackCampaign.update({ where: { id: campaignId }, data: { offerError: error } }).catch(() => null)
  await log(campaignId, 'offer_failed', { error })
  return { ok: false, error }
}

// --- Stopping --------------------------------------------------------------------------

export type StopMatch = { invoiceId?: string; subscriptionId?: string; customerId?: string }

/**
 * Stop every active campaign the signal touches: queued messages are canceled
 * and nothing more goes, ever. Idempotent; returns how many campaigns stopped.
 */
export async function stopWinback(match: StopMatch, status: 'stopped_paid' | 'stopped_canceled' | 'stopped_replied' | 'stopped_optout' | 'stopped_manual', reason: string): Promise<number> {
  const or: Array<Record<string, string>> = []
  if (match.invoiceId) or.push({ stripeInvoiceId: match.invoiceId })
  if (match.subscriptionId) or.push({ stripeSubscriptionId: match.subscriptionId })
  if (match.customerId) or.push({ stripeCustomerId: match.customerId })
  if (!or.length) return 0
  const campaigns = await prisma.winbackCampaign.findMany({ where: { status: { in: ['active', 'needs_review'] }, OR: or }, select: { id: true } })
  for (const c of campaigns) {
    await prisma.winbackCampaign.update({ where: { id: c.id }, data: { status, stoppedReason: reason } })
    const canceled = await prisma.winbackMessage.updateMany({ where: { campaignId: c.id, status: { in: ['queued', 'sending'] } }, data: { status: 'canceled' } })
    await log(c.id, 'stopped', { status, reason, canceledMessages: canceled.count })
  }
  return campaigns.length
}

// --- Settings ----------------------------------------------------------------------------

export async function setting(key: string): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { key } }).catch(() => null)
  return row?.value ?? null
}

export async function setSetting(key: string, value: string): Promise<void> {
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

/** Every switch the dispatcher reads, for the gate and the /winback page. */
export async function winbackSwitches(): Promise<{ enabled: boolean; dryRun: boolean; killEnv: boolean; killDb: boolean; smsOptOut: boolean; writeKey: boolean }> {
  const [killDb, smsOptOut, writeKey] = await Promise.all([setting('winback.killSwitch'), setting('winback.smsOptOut'), canWriteOffer()])
  return {
    enabled: process.env.WINBACK_ENABLED === 'true',
    dryRun: process.env.WINBACK_DRY_RUN !== 'false',
    killEnv: process.env.WINBACK_KILL_SWITCH === 'true',
    killDb: killDb === 'true',
    smsOptOut: smsOptOut === 'true',
    writeKey,
  }
}

// --- Backfill -------------------------------------------------------------------------------

export type BackfillRow = { subscriptionId: string; customer: string | null; invoiceId: string | null; outcome: string }

/**
 * The failures that happened before this shipped (the first 8): every live
 * past-due or unpaid subscription that had a trial, checked against its
 * latest invoice and enrolled the same way the webhook enrolls. Message 1 of
 * a backfilled campaign is due 20 minutes from the scan, not from the old
 * failure. Safe to run twice: one campaign per invoice, ever.
 */
export async function backfillWinback(): Promise<{ rows: BackfillRow[]; error: string | null }> {
  const snapshot = await billingSnapshot({ refresh: true })
  if (snapshot.error) return { rows: [], error: snapshot.error }
  const rows: BackfillRow[] = []
  const candidates = snapshot.subscriptions.filter((s) => s.livemode && s.trialEnd && ['past_due', 'unpaid'].includes(s.status))
  for (const s of candidates) {
    const who = s.name ?? s.email ?? s.customerId
    if (!s.latestInvoiceId) {
      rows.push({ subscriptionId: s.id, customer: who, invoiceId: null, outcome: 'skipped: no latest invoice on the subscription' })
      continue
    }
    const invoice = await readStripe(`/invoices/${encodeURIComponent(s.latestInvoiceId)}`)
    if (!invoice) {
      rows.push({ subscriptionId: s.id, customer: who, invoiceId: s.latestInvoiceId, outcome: 'skipped: the invoice could not be read (does the key have Invoices: Read?)' })
      continue
    }
    if (str(invoice.status) !== 'open') {
      rows.push({ subscriptionId: s.id, customer: who, invoiceId: s.latestInvoiceId, outcome: `skipped: invoice ${str(invoice.status) ?? 'unknown'}` })
      continue
    }
    const failedAtMs = ms(isObj(invoice.status_transitions) ? invoice.status_transitions.finalized_at : null) ?? ms(invoice.created) ?? Date.now()
    const lineStart = invoicePeriodStart(invoice)
    const out = await enrollWinback({
      invoiceId: s.latestInvoiceId,
      subscriptionId: s.id,
      customerId: s.customerId,
      amountDueCents: num(invoice.amount_due),
      billingReason: str(invoice.billing_reason),
      periodStartMs: lineStart ? Date.parse(lineStart) : null,
      attempt: num(invoice.attempt_count),
      failedAtMs,
      livemode: true,
      source: 'backfill',
    })
    rows.push({ subscriptionId: s.id, customer: who, invoiceId: s.latestInvoiceId, outcome: out.outcome === 'skipped' ? `skipped: ${out.why}` : out.outcome === 'needs_review' ? `needs review: ${out.why}` : out.outcome })
  }
  return { rows, error: null }
}
