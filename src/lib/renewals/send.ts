/**
 * Sends the $297 invoices (rules: ./plan.ts). Every five minutes on the live Hub it keeps the list in step with
 * Stripe and Whop, reads what clients due soon have written lately, and, once switched on, sends each invoice that's
 * due: 11 AM to 8 PM Eastern, one email from alex@ and one text from the Lead Genisys line, once ever per invoice.
 *
 * Right before one goes: Whop and Tagada are asked again (no answer, no send), their Google numbers are made fresh,
 * and their site has to open. The row is claimed first, so a crash can lose one but never send one twice.
 */
import { writeLedger } from '@/lib/disputes/ledger'
import { findContactByPhone, getConversationMessages, getConversations } from '@/lib/ghl'
import { sendEmail } from '@/lib/gmail'
import { hubLink } from '@/lib/hub-alerts'
import { prisma } from '@/lib/prisma'
import { startSweep } from '@/lib/seo/portfolio'
import { nudgeHoursOk } from '@/lib/signup-nudge-plan'
import { textFromTeamLine } from '@/lib/stripe-signup-alerts'
import { textTeamThrottled } from '@/lib/team-sms'
import { digits10 } from '../gbp-plan'
import { dayOf, price } from '../keep/plan'
import { isOptOut } from '../winback/plan'
import { checkoutFor } from './checkout'
import { broken, invoiceEmail } from './email'
import { catchRenewalPayments } from './paid'
import { invoiceText, isAgain, isSpecial, ownWords, RENEWAL_CENTS, secondThoughts, type Invoice, type Report } from './plan'
import { buildReport } from './report'
import { addLapsed, payingElsewhere, renewalsEarly, renewalsOn, renewalsThrough, ROW, standing, syncRenewals, type Elsewhere, type Row } from './store'

const GHL = 'GHL Genisys Token'
export const FROM = { accountEmail: 'alex@leadgenisys.com', fromName: 'Alex at Lead Genisys' }
const HOUR = 3_600_000
const DAY = 24 * HOUR
const EVERY_MS = 5 * 60_000
const SYNC_EVERY_MS = 30 * 60_000
/** What they wrote this far back counts. */
const LOOK_BACK = 45 * DAY
/** Someone whose Whop payment failed may have asked to stop long before. */
const LOOK_BACK_LAPSED = 120 * DAY
/** Google's numbers are asked for again when older than this. */
const GOOGLE_FRESH = 30 * HOUR
const SENDS_PER_TICK = 3
const CHECKS_PER_TICK = 6
/** Building one reads their texts and their whole site, so a turn only tries this many. */
const TRIES_PER_TICK = 6
const CHECK_AHEAD_DAYS = 45

const say = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 200)

// --- What they've written -------------------------------------------------------------------

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const time = (v: unknown) => (typeof v === 'number' ? (v > 1e10 ? v : v * 1000) : typeof v === 'string' ? Date.parse(v) : NaN)

/** Their texts to us, newest first, and whether one was STOP. */
export async function theirTexts(phone: string, since: number): Promise<{ body: string; at: number }[]> {
  const contact = await findContactByPhone(GHL, phone, { orThrow: true })
  if (!contact) return []
  const res = (await getConversations(GHL, { contactId: contact.id })) as { conversations?: { id?: unknown }[] }
  const out: { body: string; at: number }[] = []
  for (const c of (res.conversations ?? []).slice(0, 4)) {
    if (typeof c.id !== 'string') continue
    const got = (await getConversationMessages(c.id, GHL, 100)) as unknown
    const nested = isObj(got) ? got.messages : null
    const list = Array.isArray(nested) ? nested : isObj(nested) && Array.isArray(nested.messages) ? nested.messages : []
    for (const m of list) if (isObj(m) && m.direction === 'inbound' && typeof m.body === 'string' && time(m.dateAdded) >= since) out.push({ body: ownWords(m.body), at: time(m.dateAdded) })
  }
  return out.sort((a, b) => b.at - a.at)
}

/** Reads their recent texts and emails for second thoughts, and keeps the answer on the row. Throws when they can't be read. */
async function readThem(r: Row, now: number): Promise<Row> {
  const since = now - (r.kind === 'lapsed' ? LOOK_BACK_LAPSED : LOOK_BACK)
  const ten = digits10(r.phone ?? r.client?.contactPhone)
  const day = (t: number) => new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'America/New_York' })
  const [texts, emails] = await Promise.all([
    ten ? theirTexts(`+1${ten}`, since) : [],
    r.email ? prisma.email.findMany({ where: { from: { contains: r.email, mode: 'insensitive' }, date: { gte: new Date(since) } }, orderBy: { date: 'desc' }, take: 20, select: { subject: true, bodyText: true, snippet: true, date: true } }) : [],
  ])
  const text = texts.find((t) => isOptOut(t.body) || secondThoughts(t.body))
  const mail = emails.find((e) => secondThoughts(ownWords(e.bodyText ?? e.snippet ?? '')))
  const flag = text ? `Texted ${day(text.at)}: “${secondThoughts(text.body) ?? text.body.slice(0, 100)}”` : mail ? `Emailed ${day(mail.date.getTime())}: “${secondThoughts(ownWords(mail.bodyText ?? mail.snippet ?? ''))}”` : null
  // Someone said "send it" before this came in: a person reads it again first.
  const wrote = text?.at ?? mail?.date.getTime() ?? 0
  const reopened = r.decision === 'send' && r.decidedAt && wrote > r.decidedAt.getTime() ? { decision: null, decidedAt: null } : {}
  return prisma.renewalInvoice.update({ where: { id: r.id }, data: { flag, checkedAt: new Date(now), ...reopened }, include: ROW })
}

// --- One invoice -------------------------------------------------------------------------------

/** Sites whose numbers were asked for lately, so a site Google won't answer for doesn't hold its invoice all day. */
const asked = new Map<string, number>()

export function invoiceOf(r: Pick<Row, 'dueOn' | 'kind' | 'token' | 'offerCents' | 'sendingAt'>, report: Report, now: number): Invoice {
  const pageUrl = hubLink(`/invoice/${r.token}`)
  return { report, dueOn: r.dueOn, kind: r.kind, today: dayOf(new Date(now)), special: isSpecial(r), again: isAgain(r), pageUrl, payUrl: `${pageUrl}/pay` }
}

export type SendResult = { ok: true; email: boolean; text: boolean } | { ok: false; wait: boolean; why: string }
const no = (why: string, wait = false): SendResult => ({ ok: false, wait, why })

/** Everything that has to be true, then the email and the text. `elsewhere`: asked in the last few minutes. */
export async function sendInvoice(id: string, elsewhere: Elsewhere, now: number = Date.now()): Promise<SendResult> {
  let r = await prisma.renewalInvoice.findUnique({ where: { id }, include: ROW })
  if (!r) return no('No such invoice.')
  if (!nudgeHoursOk(now)) return no('Invoices go out between 11 AM and 8 PM Eastern.', true)
  const siblings = await prisma.renewalInvoice.findMany({ where: { clientId: r.clientId ?? '' }, select: { id: true, clientId: true, sendingAt: true, paidAt: true } })
  const before = standing(r, siblings, elsewhere)
  if (before.state !== 'ready') return no(before.why ?? `Already ${before.state}.`)
  try {
    r = await readThem(r, now)
  } catch (err) {
    return no(`Couldn’t read their messages (${say(err)})`, true)
  }
  const after = standing(r, siblings, elsewhere)
  if (after.state !== 'ready') return no(after.why ?? 'Held.')

  const built = await buildReport(r.clientId!, now)
  if (!built.ok) return no(built.why, true)
  if (built.siteId && !(built.googleAt && now - Date.parse(built.googleAt) < GOOGLE_FRESH) && now - (asked.get(built.siteId) ?? 0) > 6 * HOUR) {
    // Another sweep may be running: the next turn finds these numbers, or starts them.
    await startSweep('search', { siteIds: [built.siteId] }).then(() => asked.set(built.siteId!, now)).catch(() => null)
    return no('Getting their latest Google numbers', true)
  }
  const invoice = invoiceOf(r, built.report, now)
  const mail = invoiceEmail(invoice)
  const text = invoiceText(invoice)
  if ([mail.subject, mail.body, text].some(broken)) return no('Something in the message didn’t fill in')
  // The button has to lead somewhere before anyone is sent to it.
  try {
    await checkoutFor(r, now)
  } catch (err) {
    return no(`Whop wouldn’t make their checkout (${say(err)})`, true)
  }

  const ten = digits10(r.phone ?? r.client?.contactPhone)
  const to = ten ? `+1${ten}` : null
  const optedOut = to ? !!(await prisma.appSetting.findUnique({ where: { key: `winback.optout:${to}` } })) || /^Texted .*“(?:stop|unsubscribe)/i.test(r.flag ?? '') : false
  const claimed = await prisma.renewalInvoice.updateMany({ where: { id, sendingAt: null, paidAt: null, OR: [{ decision: null }, { decision: 'send' }] }, data: { sendingAt: new Date(now), offerCents: RENEWAL_CENTS, report: built.report, emailError: null, smsError: null } })
  if (!claimed.count) return no('Already sent.')

  let email = false
  let emailError: string | null = r.email ? null : 'no email address'
  if (r.email) {
    try {
      await sendEmail({ ...FROM, to: r.email, subject: mail.subject, body: mail.body })
      email = true
    } catch (err) {
      emailError = say(err)
    }
  }
  const sms = !to ? { sent: false as const, why: 'no mobile number' } : optedOut ? { sent: false as const, why: 'they texted STOP' } : await textFromTeamLine({ to, message: text, firstName: built.report.firstName || null, lastName: null })
  const at = new Date()
  await prisma.renewalInvoice.update({ where: { id }, data: { emailSentAt: email ? at : null, emailTo: r.email, emailError, smsSentAt: sms.sent ? at : null, smsTo: to, smsError: sms.sent ? null : sms.why } })
  if (email || sms.sent) {
    await writeLedger([{ clientId: r.clientId!, kind: 'invoice', title: `Sent the ${price(RENEWAL_CENTS)} invoice (New Year’s special, 3 months) with a report of the work so far`, detail: [email && `Email to ${r.email}: ${mail.subject}`, sms.sent && `Text to ${to}`, invoice.pageUrl].filter(Boolean).join(' · '), occurredAt: at, source: 'renewal_invoice', sourceId: invoice.again ? `${id}:special` : id }]).catch((err) => console.error('[renewals] ledger:', err))
  }
  console.log(`[renewals] ${id}: email ${email ? 'sent' : `not sent (${emailError})`}; text ${sms.sent ? 'sent' : `not sent (${sms.why})`}`)
  if (!email || !sms.sent) {
    const what = !email && !sms.sent ? 'neither the email nor the text went out' : !email ? 'the email didn’t go out, the text did' : 'the text didn’t go out, the email did'
    await textTeamThrottled(`renewal-${id}`, DAY, `${built.report.business}’s ${price(RENEWAL_CENTS)} invoice: ${what}. ${hubLink('/payments?tab=renewals')}`, 'Renewal invoices').catch(() => null)
  }
  return { ok: true, email, text: sms.sent }
}

/** Lets one that failed both ways go again. */
export async function retryInvoice(id: string): Promise<string | null> {
  const saved = await prisma.renewalInvoice.updateMany({ where: { id, emailSentAt: null, smsSentAt: null, paidAt: null, sendingAt: { lt: new Date(Date.now() - 2 * 60_000) } }, data: { sendingAt: null, offerCents: null, emailError: null, smsError: null } })
  return saved.count ? null : 'Something already went out for that one, so it won’t be sent again.'
}

/** Sends an unpaid plain invoice again as the New Year's special, with the next ones due. Its link shows the special from now on. */
export async function offerSpecial(id: string): Promise<string | null> {
  const saved = await prisma.renewalInvoice.updateMany({ where: { id, offerCents: null, paidAt: null, cardSavedAt: null, sendingAt: { lt: new Date(Date.now() - 2 * 60_000) } }, data: { offerCents: RENEWAL_CENTS, sendingAt: null, emailSentAt: null, smsSentAt: null, emailError: null, smsError: null } })
  return saved.count ? null : 'Only an unpaid invoice sent at the regular price can become the special.'
}

/** What one would send if it went right now. Sends nothing. */
export async function previewInvoice(id: string, now: number = Date.now()): Promise<{ ok: true; subject: string; email: string; text: string; page: string } | { ok: false; why: string }> {
  const r = await prisma.renewalInvoice.findUnique({ where: { id }, include: ROW })
  if (!r?.clientId) return { ok: false, why: 'There’s no client in the Hub to report on.' }
  const built = r.sendingAt && r.report ? null : await buildReport(r.clientId, now)
  if (built && !built.ok) return { ok: false, why: built.why }
  const report = built?.ok ? built.report : (r.report as unknown as Report)
  if (built) await prisma.renewalInvoice.updateMany({ where: { id, sendingAt: null }, data: { report } })
  const invoice = invoiceOf(r, report, r.sendingAt?.getTime() ?? now)
  const mail = invoiceEmail(invoice)
  return { ok: true, subject: mail.subject, email: mail.body, text: invoiceText(invoice), page: invoice.pageUrl }
}

/** The Whop checkout a client's button opens, made if it isn't there yet. Contacts nobody. */
export async function checkoutPreview(id: string): Promise<string | null> {
  const r = await prisma.renewalInvoice.findUnique({ where: { id } })
  return r ? checkoutFor(r) : null
}

// --- The scheduler's turn -------------------------------------------------------------------------

let last = 0
let lastSync = 0
let running = false
/** When each was last tried, so ones that must wait don't stand in front of the rest. */
const tried = new Map<string, number>()

export async function maybeSendRenewalInvoices(now: number = Date.now()): Promise<{ sent: number; held: number } | null> {
  // The scheduler also runs under `next dev`; only the live Hub contacts anyone.
  if (process.env.NODE_ENV !== 'production') return null
  if (running || now - last < EVERY_MS) return null
  last = now
  running = true
  try {
    if (now - lastSync >= SYNC_EVERY_MS) {
      lastSync = now
      const why = await syncRenewals({ refresh: true })
      if (why) console.warn(`[renewals] Stripe: ${why}`)
      await addLapsed(now).catch((err) => console.warn(`[renewals] Whop's unpaid members: ${say(err)}`))
    }
    // Throws when Whop or Tagada can't be asked: nothing is checked or sent this turn.
    const elsewhere = await payingElsewhere()
    await catchRenewalPayments()
    const rows = await prisma.renewalInvoice.findMany({ where: { sendingAt: null, paidAt: null }, include: ROW, orderBy: [{ dueOn: 'asc' }, { createdAt: 'asc' }] })
    const today = dayOf(new Date(now))
    const soon = dayOf(new Date(now + CHECK_AHEAD_DAYS * DAY))
    const stale = rows.filter((r) => r.dueOn <= soon && (!r.checkedAt || now - r.checkedAt.getTime() > (r.flag ? HOUR : DAY)) && ['ready', 'check'].includes(standing(r, rows, elsewhere).state)).slice(0, CHECKS_PER_TICK)
    for (const r of stale) await readThem(r, now).catch((err) => console.warn(`[renewals] ${r.id}: couldn't read their messages: ${say(err)}`))

    const out = { sent: 0, held: 0 }
    if (!(await renewalsOn()) || !nudgeHoursOk(now)) return out
    const [early, through] = await Promise.all([renewalsEarly(), renewalsThrough()])
    const go = rows.filter((r) => (early || r.dueOn <= today) && (!through || r.dueOn <= through) && standing(r, rows, elsewhere).state === 'ready').sort((a, b) => (tried.get(a.id) ?? 0) - (tried.get(b.id) ?? 0))
    for (const r of go.slice(0, TRIES_PER_TICK)) {
      if (out.sent >= SENDS_PER_TICK) break
      tried.set(r.id, now)
      const res = await sendInvoice(r.id, elsewhere, now).catch((err) => no(say(err), true))
      if (res.ok) out.sent++
      else out.held++
    }
    return out
  } finally {
    running = false
  }
}
