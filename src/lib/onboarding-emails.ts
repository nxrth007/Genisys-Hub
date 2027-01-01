import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/gmail'
import { digits10 } from '@/lib/gbp-plan'
import { clientSubscriptionsView } from '@/lib/stripe-billing'
import { whopTrialMembers } from '@/lib/whop-signup'
import { paidDollar } from '@/lib/whop-signup-plan'
import { tagadaTrialMembers } from '@/lib/tagada-signup'
import {
  emailHoursOk,
  nextReminder,
  ONBOARDING_EMAIL_FROM,
  ONBOARDING_EMAIL_FROM_NAME,
  readEmailRecord,
  REMINDER_DAYS,
  reminderEmail,
  welcomeEmail,
  type EmailRecord,
} from '@/lib/onboarding-email-plan'

/**
 * The onboarding emails from alex@leadgenisys.com (rules and words: src/lib/onboarding-email-plan.ts).
 *
 *   sendWelcomeEmail        from announceSignup (src/lib/stripe-signup-alerts.ts) and announceWhopSignup
 *                           (src/lib/whop-signup-alerts.ts), next to the welcome text
 *   maybeSendOnboardingReminders  the scheduler, every 30 minutes, 9 AM to 6 PM Eastern
 *   onboardingReminders     both of the above's reminder pass, and the admin route's list / catch-up
 *                           (/api/admin/onboarding-emails)
 *
 * Who's waiting: Stripe trials the Hub has no client for (the tracker's "Stripe only" rows: no
 * onboarding form under their email) and Whop and Tagada members in their first 30 days, checked again against every onboarding form by email and
 * phone before anything goes. Each person's record is AppSetting onboardEmail:<cus_… or mem_…>, written
 * before an email goes, so a crash can lose an email but never send one twice. A reply from them
 * to any connected inbox stops the reminders: a person takes it from there.
 */

const RECORD_PREFIX = 'onboardEmail:'
const BACKLOG_KEY = 'onboardEmail.backlogBefore'

async function readRecord(customerId: string): Promise<EmailRecord | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: `${RECORD_PREFIX}${customerId}` } })
  return readEmailRecord(row?.value)
}

async function saveRecord(r: EmailRecord): Promise<void> {
  const key = `${RECORD_PREFIX}${r.customerId}`
  const value = JSON.stringify(r)
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

type Sent = { sent: true } | { sent: false; why: string }

async function send(to: string, mail: { subject: string; body: string }): Promise<Sent> {
  try {
    await sendEmail({ accountEmail: ONBOARDING_EMAIL_FROM, fromName: ONBOARDING_EMAIL_FROM_NAME, to, subject: mail.subject, body: mail.body })
    return { sent: true }
  } catch (err) {
    return { sent: false, why: (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 160) }
  }
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * The welcome email to someone whose trial just started. Once per Stripe customer or Whop membership
 * (`customerId`). `paidTrial`: they paid $1 for it. Never throws; says why when it didn't go.
 */
export async function sendWelcomeEmail(o: { customerId: string | null; email: string | null; name: string | null; sessionId: string | null; trialEnd: string | null; paidTrial?: boolean; now?: number }): Promise<Sent> {
  try {
    const email = o.email?.trim() ?? ''
    if (!EMAIL_RE.test(email)) return { sent: false, why: 'there is no email address on the sign-up' }
    if (!o.customerId) return { sent: false, why: 'Stripe gave no customer for the sign-up' }
    const had = await readRecord(o.customerId)
    if (had?.welcomeAt) return { sent: false, why: 'they already got it' }
    const at = new Date(o.now ?? Date.now()).toISOString()
    await saveRecord({ v: 1, customerId: o.customerId, email, welcomeAt: at, reminders: had?.reminders ?? [], done: had?.done ?? null })
    const out = await send(email, welcomeEmail({ name: o.name, email, sessionId: o.sessionId, trialEnd: o.trialEnd, paidTrial: o.paidTrial }))
    if (out.sent) console.log(`[onboarding-emails] ${o.customerId}: welcome email sent`)
    return out
  } catch (err) {
    return { sent: false, why: err instanceof Error ? err.message : String(err) }
  }
}

/** Whether an onboarding form has come in from them: a client with this email, or a form with this email (anywhere in it) or phone. */
async function hasOnboarded(email: string, phone: string | null): Promise<boolean> {
  const client = await prisma.client.findFirst({ where: { contactEmail: { equals: email, mode: 'insensitive' } }, select: { id: true } })
  if (client) return true
  const ten = digits10(phone)
  const like = `%${email.toLowerCase()}%`
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT id FROM "ClientIntake"
    WHERE lower(coalesce("leadEmail", '')) = ${email.toLowerCase()}
       OR lower(raw::text) LIKE ${like}
       OR (${ten} <> '' AND right(regexp_replace(coalesce("customerPhone", ''), '\\D', '', 'g'), 10) = ${ten})
    LIMIT 1`
  return rows.length > 0
}

/** Whether they've emailed us since `sinceIso` (any connected inbox, as the Gmail sync has it). */
async function wroteBack(email: string, sinceIso: string): Promise<boolean> {
  const found = await prisma.email.findFirst({
    where: { from: { contains: email, mode: 'insensitive' }, date: { gte: new Date(sinceIso) } },
    select: { id: true },
  })
  return !!found
}

export type ReminderRow = {
  customerId: string
  name: string | null
  email: string | null
  signedUpAt: string | null
  trialEnd: string | null
  /** sent / would send: the reminder number (1–3). */
  status: 'sent' | 'would send' | 'failed' | 'waiting' | 'held' | 'done'
  reminder: number | null
  /** Whether the email offers a longer trial. */
  offersExtension: boolean
  why: string | null
}

/** Someone on their trial with no client in the Hub yet. */
type Waiting = {
  id: string
  name: string | null
  email: string | null
  phone: string | null
  signedUpAt: string | null
  trialEnd: string | null
  /** They paid $1 for it (Tagada, or Whop in December 2026), so the email doesn't call it free. */
  paidTrial: boolean
  /** Why a person should look first, when one should. */
  hold: string | null
}

/** Everyone to consider, from Stripe, Whop and Tagada. `error`: what couldn't be asked. */
async function onTrial(): Promise<{ people: Waiting[]; error: string | null }> {
  const errors: string[] = []
  const view = await clientSubscriptionsView()
  if (view.error) errors.push(view.error)
  const people: Waiting[] = []
  for (const u of view.unmatched) {
    const s = u.subscription
    if (!s || !s.livemode) continue
    if (u.state === 'canceled' || u.state === 'none' || s.cancelAtPeriodEnd || s.status !== 'trialing') continue
    people.push({
      id: u.customer.id,
      name: u.customer.name ?? s.name ?? null,
      email: (u.customer.email ?? s.email)?.trim().toLowerCase() ?? null,
      phone: u.customer.phone ?? s.phone ?? null,
      signedUpAt: s.created ?? null,
      trialEnd: s.trialEnd ?? null,
      paidTrial: false,
      hold: u.suggestion ? `may already be onboarded as ${u.suggestion.name} (same name, another email): check before emailing` : null,
    })
  }
  const askTagada = async () => (await tagadaTrialMembers()).map((m) => ({ ...m, paid: !m.free }))
  const askWhop = async () => (await whopTrialMembers()).map((m) => ({ ...m, paid: paidDollar(m.planId) }))
  for (const [where, ask] of [['Whop', askWhop], ['Tagada', askTagada]] as const) {
    try {
      for (const m of await ask()) people.push({ id: m.id, name: m.name, email: m.email, phone: m.phone, signedUpAt: m.startedAt, trialEnd: m.periodEnd, paidTrial: m.paid, hold: null })
    } catch (err) {
      errors.push(`${where}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }
  return { people, error: errors.join('; ') || null }
}

/**
 * The reminder pass over everyone on a trial with no onboarding form. `send`: actually email
 * (otherwise it only says what it would do). `catchUp`: a person asked for the backlog's first
 * reminder (see nextReminder). Returns one row per person.
 */
export async function onboardingReminders(o: { now?: number; send: boolean; catchUp?: boolean }): Promise<{ rows: ReminderRow[]; error: string | null }> {
  const now = o.now ?? Date.now()
  const { people, error } = await onTrial()
  const backlogRow = await prisma.appSetting.findUnique({ where: { key: BACKLOG_KEY } })
  const backlogBefore = backlogRow ? Date.parse(backlogRow.value) : null
  const rows: ReminderRow[] = []
  for (const p of people) {
    const { email, name } = p
    const base = { customerId: p.id, name, email, signedUpAt: p.signedUpAt, trialEnd: p.trialEnd, reminder: null, offersExtension: false }
    if (!email || !EMAIL_RE.test(email)) {
      rows.push({ ...base, status: 'held', why: `no email address on the ${p.paidTrial ? '$1 sign-up' : 'trial'}` })
      continue
    }
    if (p.hold) {
      rows.push({ ...base, status: 'held', why: p.hold })
      continue
    }
    try {
      const record = await readRecord(p.id)
      const next = nextReminder({ signedUpAt: p.signedUpAt ?? '', record, now, backlogBefore: Number.isFinite(backlogBefore) ? backlogBefore : null, catchUp: o.catchUp })
      if (next.kind === 'done') {
        rows.push({ ...base, status: 'done', why: next.why })
        continue
      }
      if (next.kind === 'wait') {
        const sent = record?.reminders.length ?? 0
        rows.push({ ...base, status: 'waiting', why: !record && backlogBefore != null && Date.parse(p.signedUpAt ?? '') + REMINDER_DAYS[0] * 86_400_000 < backlogBefore ? 'signed up before the reminders started: send the catch-up' : !record ? `first reminder ${REMINDER_DAYS[0]} days after they signed up` : `${sent} of ${REMINDER_DAYS.length} reminders sent; the next isn't due yet` })
        continue
      }
      if (await hasOnboarded(email, p.phone)) {
        if (o.send) await saveRecord({ ...(record ?? { v: 1, customerId: p.id, email, welcomeAt: null, reminders: [] }), done: { at: new Date(now).toISOString(), why: 'their onboarding form is in' } })
        rows.push({ ...base, status: 'done', why: 'their onboarding form is in (found by email or phone)' })
        continue
      }
      const firstEmail = record?.welcomeAt ?? record?.reminders[0] ?? null
      if (firstEmail && (await wroteBack(email, firstEmail))) {
        if (o.send) await saveRecord({ ...record!, done: { at: new Date(now).toISOString(), why: 'they wrote back' } })
        rows.push({ ...base, status: 'done', why: 'they replied by email: a person has it' })
        continue
      }
      const mail = reminderEmail({ name, email, signedUpAt: p.signedUpAt!, trialEnd: p.trialEnd, step: next.step, paidTrial: p.paidTrial, now })
      const offersExtension = /extend your trial/.test(mail.body)
      const row = { ...base, reminder: next.step + 1, offersExtension }
      if (!o.send) {
        rows.push({ ...row, status: 'would send', why: null })
        continue
      }
      // Written down before it goes: a crash can lose one, never send one twice.
      const updated: EmailRecord = { ...(record ?? { v: 1, customerId: p.id, email, welcomeAt: null, reminders: [], done: null }), email, reminders: [...(record?.reminders ?? []), new Date(now).toISOString()] }
      await saveRecord(updated)
      const out = await send(email, mail)
      if (out.sent) {
        console.log(`[onboarding-emails] ${p.id}: reminder ${next.step + 1} sent${offersExtension ? ' (offers a longer trial)' : ''}`)
        rows.push({ ...row, status: 'sent', why: null })
      } else {
        // Gmail said no: stop here rather than retry into the same wall every half hour.
        await saveRecord({ ...updated, done: { at: new Date(now).toISOString(), why: `reminder ${next.step + 1} failed: ${out.why}` } })
        console.warn(`[onboarding-emails] ${p.id}: reminder ${next.step + 1} failed: ${out.why}`)
        rows.push({ ...row, status: 'failed', why: out.why })
      }
    } catch (err) {
      console.error(`[onboarding-emails] ${p.id}: reminder check failed:`, err)
      rows.push({ ...base, status: 'held', why: err instanceof Error ? err.message : String(err) })
    }
  }
  return { rows, error }
}

const EVERY_MS = 30 * 60_000
let last = 0
let running = false

/**
 * The scheduler's turn: reminders that are due, 9 AM to 6 PM Eastern, live Hub only. The first run
 * notes the time (AppSetting onboardEmail.backlogBefore) and emails nobody: everyone who signed up
 * before it waits for a person's catch-up.
 */
export async function maybeSendOnboardingReminders(now: number = Date.now()): Promise<number> {
  if (process.env.NODE_ENV !== 'production') return 0
  if (running || now - last < EVERY_MS) return 0
  last = now
  running = true
  try {
    const row = await prisma.appSetting.findUnique({ where: { key: BACKLOG_KEY } })
    if (!row || !Number.isFinite(Date.parse(row.value))) {
      const value = new Date(now).toISOString()
      await prisma.appSetting.upsert({ where: { key: BACKLOG_KEY }, create: { key: BACKLOG_KEY, value }, update: { value } })
      console.log('[onboarding-emails] reminders started: sign-ups from now on are reminded by email')
      return 0
    }
    if (!emailHoursOk(now)) return 0
    const { rows, error } = await onboardingReminders({ now, send: true })
    if (error) console.warn(`[onboarding-emails] couldn't ask everyone: ${error}`)
    return rows.filter((r) => r.status === 'sent').length
  } finally {
    running = false
  }
}
