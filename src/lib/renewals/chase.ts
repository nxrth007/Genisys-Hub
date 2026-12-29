/**
 * Sends the follow-ups on unpaid $297 invoices (rules and words: ./chase-plan.ts). Every five minutes on the live
 * Hub, 11 AM to 8 PM Eastern, and only while its own switch is on. Before each one: nobody who has paid, pays
 * elsewhere, left, or wrote back since the invoice gets it. The step is claimed first, so none goes twice.
 */
import { writeLedger } from '@/lib/disputes/ledger'
import { sendEmail } from '@/lib/gmail'
import { hubLink } from '@/lib/hub-alerts'
import { prisma } from '@/lib/prisma'
import { nudgeHoursOk } from '@/lib/signup-nudge-plan'
import { textFromTeamLine } from '@/lib/stripe-signup-alerts'
import { textTeam } from '@/lib/team-sms'
import { digits10 } from '../gbp-plan'
import { dayOf } from '../keep/plan'
import { chaseDue, chaseMessage, LAST_STEP, nextChase, payByFrom, TOLD, type ChaseMessage } from './chase-plan'
import { broken } from './email'
import { catchRenewalPayments } from './paid'
import { ownWords, PAYING, shortDay, type Report } from './plan'
import { FROM, theirTexts } from './send'
import { chaseOn, emailsOf, payingElsewhere, ROW, type Elsewhere, type Row } from './store'

const EVERY_MS = 5 * 60_000
const LOOK_EVERY_MS = 30 * 60_000
const SENDS_PER_TICK = 4
const LOOKS_PER_TICK = 8
const say = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 200)

/** When their invoice reached them, or null when it's not one to follow up on. The four plain ones and early ones aren't. */
export function invoicedAt(r: Pick<Row, 'sendingAt' | 'emailSentAt' | 'smsSentAt' | 'paidAt' | 'cardSavedAt' | 'offerCents' | 'dueOn' | 'report'>): Date | null {
  const at = r.emailSentAt ?? r.smsSentAt
  if (!at || !r.sendingAt || r.paidAt || r.cardSavedAt || r.offerCents === null || !r.report) return null
  return r.dueOn <= dayOf(at) ? at : null
}

const gone = (r: Row, e: Elsewhere): boolean =>
  !r.client || !!r.client.archivedAt || ['churned', 'denied'].includes(r.client.lifecycle) || emailsOf(r, e).some((x) => [...(e.whop.get(x) ?? []), ...(e.tagada.get(x) ?? [])].some((s) => PAYING.has(s)))

const messageFor = (r: Row, step: number, now: number): ChaseMessage =>
  chaseMessage(step, { report: r.report as unknown as Report, dueOn: r.dueOn, kind: r.kind, today: dayOf(new Date(now)), payBy: payByFrom(now), pageUrl: hubLink(`/invoice/${r.token}`) })

/** What they wrote since the invoice (or since a person last said carry on), newest first. Throws when it can't be read. */
async function reply(r: Row, sentAt: Date, e: Elsewhere): Promise<string | null> {
  const since = Math.max(sentAt.getTime(), r.chaseClearedAt?.getTime() ?? 0)
  const ten = digits10(r.phone ?? r.client?.contactPhone)
  const emails = emailsOf(r, e)
  const [texts, mails] = await Promise.all([
    ten ? theirTexts(`+1${ten}`, since) : [],
    emails.length ? prisma.email.findMany({ where: { OR: emails.map((x) => ({ from: { contains: x, mode: 'insensitive' as const } })), date: { gte: new Date(since) } }, orderBy: { date: 'desc' }, take: 3, select: { bodyText: true, snippet: true } }) : [],
  ])
  const words = texts[0] ? `Texted: “${texts[0].body.replace(/\s+/g, ' ').trim().slice(0, 140)}”` : mails[0] ? `Emailed: “${ownWords(mails[0].bodyText ?? mails[0].snippet ?? '').replace(/\s+/g, ' ').trim().slice(0, 140)}”` : null
  return words
}

/** Holds the rest and tells the team, once. */
async function holdFor(r: Row, words: string): Promise<void> {
  const saved = await prisma.renewalInvoice.updateMany({ where: { id: r.id, chaseHold: null, paidAt: null }, data: { chaseHold: words } })
  if (saved.count) await textTeam(`${r.client?.name ?? r.name} wrote back about their $297 invoice. ${words} No more follow-ups go to them until someone answers and presses Carry on. ${hubLink('/payments?tab=renewals')}`, 'Invoice reply')
}

async function sendStep(r: Row, step: number, now: number): Promise<boolean> {
  const m = messageFor(r, step, now)
  if ([m.text, m.email, m.subject].some((x) => x !== null && broken(x))) throw new Error('something in the message didn’t fill in')
  const payBy = step === LAST_STEP ? payByFrom(now) : null
  const claimed = await prisma.renewalInvoice.updateMany({ where: { id: r.id, chaseStep: step - 1, paidAt: null, cardSavedAt: null, chaseHold: null }, data: { chaseStep: step, chaseAt: new Date(now), chaseError: null, ...(payBy ? { payBy } : {}) } })
  if (!claimed.count) return false
  const ten = digits10(r.phone ?? r.client?.contactPhone)
  const to = ten ? `+1${ten}` : null
  const stopped = to ? !!(await prisma.appSetting.findUnique({ where: { key: `winback.optout:${to}` } })) : false
  const went: string[] = []
  const errors: string[] = []
  if (m.text) {
    const sms = !to ? { sent: false as const, why: 'no mobile number' } : stopped ? { sent: false as const, why: 'they texted STOP' } : await textFromTeamLine({ to, message: m.text, firstName: (r.report as unknown as Report).firstName || null, lastName: null })
    if (sms.sent) went.push(`Text to ${to}`)
    else errors.push(`Text: ${sms.why}`)
  }
  if (m.email && m.subject) {
    if (!r.email) errors.push('Email: no email address')
    else
      await sendEmail({ ...FROM, to: r.email, subject: m.subject, body: m.email })
        .then(() => went.push(`Email to ${r.email}: ${m.subject}`))
        .catch((err) => errors.push(`Email: ${say(err)}`))
  }
  if (errors.length) await prisma.renewalInvoice.update({ where: { id: r.id }, data: { chaseError: errors.join('. ') } })
  if (went.length) await writeLedger([{ clientId: r.clientId!, kind: 'invoice', title: payBy ? `Sent the last notice on the $297 invoice: pay by ${shortDay(payBy)}` : `Sent follow-up ${step} on the $297 invoice`, detail: went.join(' · '), occurredAt: new Date(now), source: 'renewal_chase', sourceId: `${r.id}:${step}` }]).catch((err) => console.error('[renewals] ledger:', err))
  else await textTeam(`${r.client?.name ?? r.name}'s invoice follow-up didn't go out. ${errors.join('. ')}. ${hubLink('/payments?tab=renewals')}`, 'Invoice follow-up')
  return went.length > 0
}

/** The three messages one client would get, if each went right now. Sends nothing. */
export async function previewChase(id: string, now: number = Date.now()): Promise<ChaseMessage[] | null> {
  const r = await prisma.renewalInvoice.findUnique({ where: { id }, include: ROW })
  return r?.report ? [1, 2, 3].map((step) => messageFor(r, step, now)) : null
}

/** Stops the follow-ups for one client, or carries on after a person has answered them. */
export async function holdChase(id: string, hold: boolean, by: string | null): Promise<string | null> {
  const saved = await prisma.renewalInvoice.updateMany({ where: { id, paidAt: null }, data: hold ? { chaseHold: `Held by ${by ?? 'staff'}` } : { chaseHold: null, chaseClearedAt: new Date() } })
  return saved.count ? null : 'That one is already paid.'
}

/** Where one client's follow-ups stand, for the Renewals list. */
export function chaseLine(r: Row, on: boolean): string | null {
  const at = invoicedAt(r)
  if (!at) return null
  if (r.chaseHold) return `Follow-ups on hold. ${r.chaseHold}`
  const sent = r.chaseStep ? `${Math.min(r.chaseStep, LAST_STEP)} of ${LAST_STEP} follow-ups sent${r.payBy ? `, pay by ${shortDay(r.payBy)}` : ''}` : null
  const next = on ? nextChase({ sentAt: at, step: r.chaseStep, lastAt: r.chaseAt }) : null
  return [sent, next && `next ${next.step === LAST_STEP ? 'is the last notice, ' : ''}${shortDay(next.day)}`, r.chaseError].filter(Boolean).join('. ') || null
}

let last = 0
let running = false
const looked = new Map<string, number>()

export async function maybeChaseInvoices(now: number = Date.now()): Promise<number | null> {
  // The scheduler also runs under `next dev`; only the live Hub contacts anyone.
  if (process.env.NODE_ENV !== 'production') return null
  if (running || now - last < EVERY_MS) return null
  last = now
  running = true
  try {
    if (!(await chaseOn()) || !nudgeHoursOk(now)) return 0
    // Both throw when Whop or Tagada can't be asked: nobody is chased on a guess.
    const elsewhere = await payingElsewhere()
    await catchRenewalPayments()
    const rows = await prisma.renewalInvoice.findMany({ where: { sendingAt: { not: null }, paidAt: null, cardSavedAt: null, chaseHold: null }, include: ROW, orderBy: [{ sendingAt: 'asc' }] })
    const today = dayOf(new Date(now))
    const late: string[] = []
    let sent = 0
    let looks = 0
    for (const r of rows) {
      const sentAt = invoicedAt(r)
      if (!sentAt || r.chaseStep >= TOLD || gone(r, elsewhere)) continue
      const step = sent < SENDS_PER_TICK ? chaseDue({ sentAt, step: r.chaseStep, lastAt: r.chaseAt }, now) : null
      const passed = r.chaseStep === LAST_STEP && !!r.payBy && today > r.payBy
      if (!step && !passed && (now - (looked.get(r.id) ?? 0) < LOOK_EVERY_MS || looks >= LOOKS_PER_TICK)) continue
      try {
        looks++
        looked.set(r.id, now)
        const words = await reply(r, sentAt, elsewhere)
        if (words) await holdFor(r, words)
        else if (step) sent += (await sendStep(r, step, now)) ? 1 : 0
        else if (passed && (await prisma.renewalInvoice.updateMany({ where: { id: r.id, chaseStep: LAST_STEP, paidAt: null }, data: { chaseStep: TOLD } })).count) late.push(r.client?.name ?? r.name ?? 'Unknown')
      } catch (err) {
        console.warn(`[renewals] follow-up ${r.id}: ${say(err)}`)
      }
    }
    if (late.length) await textTeam(`The date to pay has passed for: ${late.join(', ')}. We told them we'd cancel. Nothing is cancelled yet: do it in Clients, or hold them. ${hubLink('/payments?tab=renewals')}`, 'Invoices unpaid')
    return sent
  } finally {
    running = false
  }
}
