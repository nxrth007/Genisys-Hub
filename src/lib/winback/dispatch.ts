/**
 * The win-back dispatcher: every minute the scheduler asks, and anything due
 * goes through the full gate (src/lib/winback/plan.ts decideSend) right before
 * it sends — kill switches, the master switch, dry run, fresh stop signals, a
 * churned client, Alex's approval, the offer applied in Stripe, the 9 AM–7 PM
 * Eastern window, one SMS per client per day, and at most SENDS_PER_TICK real
 * sends a tick. Right before a real send the Stripe pay link is read fresh
 * (Stripe's hosted invoice page), and an invoice that's no longer open stops
 * the campaign instead.
 *
 * Stop signals checked here, right before a send (the webhook stops campaigns
 * on invoice.paid and cancellations the moment Stripe says so):
 *   - an inbound SMS on the campaign's GHL conversation (STOP words opt them
 *     out for good; any reply hands the thread to a person),
 *   - an email from them in any connected inbox since the sequence started.
 *
 * Dry run (WINBACK_DRY_RUN anything but "false") walks the same path and logs
 * the exact payload once per message, calls neither GHL nor Gmail, and leaves
 * the message queued so flipping dry run off later actually sends it.
 */
import { prisma } from '@/lib/prisma'
import { getConversationMessages, sendSmsToPhone } from '@/lib/ghl'
import { sendEmail } from '@/lib/gmail'
import { decideSend, isOptOut, nextSendTime, SENDS_PER_TICK, type SendGate } from './plan'
import { log, payUrlFor, setting, stopWinback, winbackSwitches } from './engine'

const SMS_VAULT_ENTRY = 'GHL Genisys Token'
const DEFAULT_FROM_EMAIL = 'alex@leadgenisys.com'
const DEFAULT_FROM_NAME = 'Alex at Lead Genisys'

const EVERY_MS = 60_000
let last = 0
let running = false

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

type DueMessage = NonNullable<Awaited<ReturnType<typeof dueMessages>>>[number]

function dueMessages(now: Date) {
  return prisma.winbackMessage.findMany({
    where: { status: 'queued', dueAt: { not: null, lte: now }, campaign: { status: 'active' } },
    include: { campaign: { include: { client: { select: { lifecycle: true } } } } },
    orderBy: { dueAt: 'asc' },
    take: 25,
  })
}

/** GHL's time on a message: epoch ms, or an ISO string. */
function ghlTime(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v > 10_000_000_000 ? v : v * 1000
  if (typeof v === 'string') {
    const t = Date.parse(v)
    return Number.isFinite(t) ? t : null
  }
  return null
}

/** An inbound text on the campaign's conversation since the sequence started: "replied", or "optout" when it's a STOP word. */
async function inboundSms(campaign: { ghlConversationId: string | null; failedAt: Date }): Promise<'replied' | 'optout' | null> {
  if (!campaign.ghlConversationId) return null
  const payload = (await getConversationMessages(campaign.ghlConversationId, SMS_VAULT_ENTRY, 50)) as unknown
  const nested = isObj(payload) ? payload.messages : null
  const list: unknown[] = Array.isArray(nested) ? nested : isObj(nested) && Array.isArray(nested.messages) ? nested.messages : []
  let found: 'replied' | 'optout' | null = null
  for (const raw of list) {
    if (!isObj(raw) || raw.direction !== 'inbound') continue
    const at = ghlTime(raw.dateAdded)
    if (at !== null && at < campaign.failedAt.getTime()) continue
    found = isOptOut(typeof raw.body === 'string' ? raw.body : null) ? 'optout' : (found ?? 'replied')
    if (found === 'optout') break
  }
  return found
}

/** They emailed any connected inbox since the sequence started (the Gmail sync's view). */
async function inboundEmail(campaign: { customerEmail: string | null; failedAt: Date }): Promise<boolean> {
  const email = campaign.customerEmail?.trim()
  if (!email) return false
  const found = await prisma.email.findFirst({ where: { from: { contains: email, mode: 'insensitive' }, date: { gte: campaign.failedAt } }, select: { id: true } }).catch(() => null)
  return !!found
}

/** A fresh stop signal for this campaign, or null. Stops the campaign as a side effect. */
async function stopSignal(c: DueMessage['campaign']): Promise<string | null> {
  try {
    const sms = await inboundSms(c)
    if (sms === 'optout') {
      await stopWinback({ invoiceId: c.stripeInvoiceId }, 'stopped_optout', 'they texted STOP: never contact them again')
      if (c.customerPhone) await prisma.appSetting.upsert({ where: { key: `winback.optout:${c.customerPhone}` }, create: { key: `winback.optout:${c.customerPhone}`, value: new Date().toISOString() }, update: {} }).catch(() => null)
      return 'optout'
    }
    if (sms === 'replied') {
      await stopWinback({ invoiceId: c.stripeInvoiceId }, 'stopped_replied', 'they texted back: a person takes it from here')
      return 'replied'
    }
    if (await inboundEmail(c)) {
      await stopWinback({ invoiceId: c.stripeInvoiceId }, 'stopped_replied', 'they emailed back: a person takes it from here')
      return 'replied'
    }
  } catch (err) {
    // GHL or the DB not answering never sends a message anyway; the gate treats an unknown as no signal.
    console.error(`[winback] stop-signal check failed for ${c.id}:`, err instanceof Error ? err.message : String(err))
  }
  return null
}

/** This number opted out of win-back texts once; nothing wins them back by SMS again. */
async function optedOut(phone: string | null): Promise<boolean> {
  if (!phone) return false
  const row = await prisma.appSetting.findUnique({ where: { key: `winback.optout:${phone}` } }).catch(() => null)
  return !!row
}

/** An SMS already went to this campaign's client in the last 24 hours. */
async function smsSentToday(c: DueMessage['campaign'], now: number): Promise<boolean> {
  const since = new Date(now - 24 * 3600_000)
  const where = c.clientId
    ? { channel: 'sms', status: 'sent', sentAt: { gte: since }, campaign: { OR: [{ clientId: c.clientId }, { stripeCustomerId: c.stripeCustomerId }] } }
    : { channel: 'sms', status: 'sent', sentAt: { gte: since }, campaign: { stripeCustomerId: c.stripeCustomerId } }
  const row = await prisma.winbackMessage.findFirst({ where, select: { id: true } })
  return !!row
}

const STRIPE_PAY_LINK = /https:\/\/invoice\.stripe\.com\/\S+/

/**
 * The body with Stripe's pay link read fresh, or null when the invoice is no
 * longer open (paid, voided): the campaign stops instead of sending. A Stripe
 * hiccup keeps the link the message was rendered with.
 */
async function freshBody(m: DueMessage): Promise<string | null> {
  const body = m.renderedBody ?? ''
  const pay = await payUrlFor(m.campaign.stripeInvoiceId)
  if (pay.status && pay.status !== 'open') {
    await stopWinback({ invoiceId: m.campaign.stripeInvoiceId }, pay.status === 'paid' ? 'stopped_paid' : 'stopped_manual', `the invoice is ${pay.status}: nothing to win back`)
    return null
  }
  return pay.url ? body.replace(STRIPE_PAY_LINK, pay.url) : body
}

async function sendOne(m: DueMessage, now: number): Promise<'sent' | 'failed'> {
  const c = m.campaign
  try {
    const body = await freshBody(m)
    if (body === null) {
      await prisma.winbackMessage.update({ where: { id: m.id }, data: { status: 'canceled' } }).catch(() => null)
      return 'failed'
    }
    if (m.channel === 'sms') {
      if (!c.customerPhone) throw new Error('no phone on the campaign')
      const config = await prisma.remindersConfig.findUnique({ where: { id: 'singleton' }, select: { senderPhone: true } }).catch(() => null)
      const res = await sendSmsToPhone(SMS_VAULT_ENTRY, {
        phone: c.customerPhone,
        message: body,
        firstName: c.customerName?.split(/\s+/)[0],
        companyName: c.customerName ?? undefined,
        fromNumber: config?.senderPhone?.trim() || undefined,
      })
      await prisma.winbackMessage.update({ where: { id: m.id }, data: { status: 'sent', sentAt: new Date(now), providerId: res.messageId ?? null, ghlConversationId: res.conversationId ?? null, error: null } })
      if (!c.ghlConversationId && res.conversationId) {
        await prisma.winbackCampaign.update({ where: { id: c.id }, data: { ghlContactId: res.contactId, ghlConversationId: res.conversationId } }).catch(() => null)
      }
      await log(c.id, 'sent', { step: m.step, channel: 'sms', to: res.normalizedPhone, messageId: res.messageId ?? null }, m.id)
    } else {
      if (!c.customerEmail) throw new Error('no email on the campaign')
      const from = (await setting('winback.fromEmail'))?.trim() || DEFAULT_FROM_EMAIL
      const result = await sendEmail({ accountEmail: from, fromName: DEFAULT_FROM_NAME, to: c.customerEmail, subject: m.renderedSubject ?? 'Your website with Lead Genisys', body })
      await prisma.winbackMessage.update({ where: { id: m.id }, data: { status: 'sent', sentAt: new Date(now), providerId: result.id ?? null, error: null } })
      await log(c.id, 'sent', { step: m.step, channel: 'email', to: c.customerEmail, from, gmailId: result.id ?? null }, m.id)
    }
    return 'sent'
  } catch (err) {
    const why = (err instanceof Error ? err.message : String(err)).slice(0, 300)
    await prisma.winbackMessage.update({ where: { id: m.id }, data: { status: 'failed', error: why } }).catch(() => null)
    await log(c.id, 'failed', { step: m.step, channel: m.channel, error: why }, m.id)
    return 'failed'
  }
}

/** Campaigns with nothing left queued are completed (every message sent, skipped, canceled or failed). */
async function completeFinished(): Promise<void> {
  const open = await prisma.winbackCampaign.findMany({ where: { status: 'active' }, select: { id: true, messages: { select: { status: true } } } })
  for (const c of open) {
    if (c.messages.length && c.messages.every((m) => ['sent', 'skipped', 'canceled', 'failed'].includes(m.status))) {
      await prisma.winbackCampaign.update({ where: { id: c.id }, data: { status: 'completed' } })
      await log(c.id, 'stopped', { status: 'completed', reason: 'every message has gone' })
    }
  }
}

/**
 * The scheduler's turn, once a minute on the live Hub. WINBACK_ENABLED unset
 * or not "true" means this does nothing at all — the steady state until Alex
 * turns it on.
 */
export async function maybeRunWinback(now: number = Date.now()): Promise<{ sent: number; dryRun: number; deferred: number; held: number } | null> {
  if (process.env.NODE_ENV !== 'production') return null
  if (process.env.WINBACK_ENABLED !== 'true') return null
  if (running || now - last < EVERY_MS) return null
  last = now
  running = true
  try {
    // A deploy mid-send leaves a row "sending": give it back to the queue after 15 minutes.
    await prisma.winbackMessage.updateMany({ where: { status: 'sending', updatedAt: { lt: new Date(now - 15 * 60_000) } }, data: { status: 'queued' } }).catch(() => null)

    const switches = await winbackSwitches()
    const due = await dueMessages(new Date(now))
    const out = { sent: 0, dryRun: 0, deferred: 0, held: 0 }
    const signals = new Map<string, string | null>()
    for (const m of due) {
      if (out.sent >= SENDS_PER_TICK) break
      const c = m.campaign
      if (!signals.has(c.id)) signals.set(c.id, (await optedOut(c.customerPhone)) ? 'optout' : await stopSignal(c))
      const gate: SendGate = {
        killEnv: switches.killEnv,
        killDb: switches.killDb,
        enabled: switches.enabled,
        dryRun: switches.dryRun,
        campaignStatus: signals.get(c.id) ? 'stopped' : c.status,
        campaignApproved: c.approved,
        messageApproved: m.approved,
        stopSignal: signals.get(c.id) ?? null,
        clientChurned: c.client?.lifecycle === 'churned',
        channel: m.channel as 'sms' | 'email',
        offerApplied: !!c.offerAppliedAt,
        renderedBody: m.renderedBody,
        smsSentToday: m.channel === 'sms' ? await smsSentToday(c, now) : false,
        now,
      }
      const decision = decideSend(gate)
      if (decision.action === 'send') {
        const claimed = await prisma.winbackMessage.updateMany({ where: { id: m.id, status: 'queued' }, data: { status: 'sending' } })
        if (claimed.count === 0) continue
        if ((await sendOne(m, now)) === 'sent') out.sent++
      } else if (decision.action === 'dry_run') {
        if (!m.dryRunAt) {
          await prisma.winbackMessage.update({ where: { id: m.id }, data: { dryRunAt: new Date(now) } })
          await log(c.id, 'dry_run', { step: m.step, channel: m.channel, to: m.channel === 'sms' ? c.customerPhone : c.customerEmail, subject: m.renderedSubject, body: m.renderedBody }, m.id)
        }
        out.dryRun++
      } else if (decision.action === 'defer') {
        if (decision.reason === 'outside_window') {
          const dueAt = new Date(nextSendTime(now))
          await prisma.winbackMessage.update({ where: { id: m.id }, data: { dueAt } })
          await log(c.id, 'deferred_window', { step: m.step, channel: m.channel, dueAt: dueAt.toISOString() }, m.id)
        }
        out.deferred++
      } else {
        // hold (approval, offer, broken render) and block (kill, stopped): the row waits; the page says why.
        out.held++
      }
    }
    await completeFinished()
    return out
  } finally {
    running = false
  }
}
