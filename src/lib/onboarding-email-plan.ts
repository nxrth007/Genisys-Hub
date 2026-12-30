/**
 * The onboarding emails (Alex, 2026-12-11): many people start the free trial at free.leadgenisys.com
 * and never fill in the onboarding form, and the texts alone aren't reaching them. So, from
 * alex@leadgenisys.com:
 *
 *   welcome    the moment the checkout completes, next to the welcome text: thanks, what the form
 *              asks for, and their own onboarding link (the checkout's link signs them straight in)
 *   reminders  while they're on the trial with no onboarding form in, up to three more emails,
 *              3, 6 and 10 days after they signed up (never two within 3 days of each other). Once
 *              they signed up a week or more ago, the reminder says we can extend their free trial.
 *
 * Anyone who signed up before this went live is a backlog: the automation leaves them alone until
 * a person sends them their first reminder from the Hub (POST /api/admin/onboarding-emails), and
 * from then on they're on the same schedule.
 *
 * src/lib/onboarding-emails.ts sends them and keeps the record; this file decides what they say and
 * when they go. Pure: tests/onboarding-email-plan.test.mjs loads it.
 */
import { firstName } from './gbp-plan'
import { ONBOARDING_FORM_URL } from './signup-welcome-plan'

/** The mailbox they come from (connected under Settings → Gmail). */
export const ONBOARDING_EMAIL_FROM = 'alex@leadgenisys.com'
export const ONBOARDING_EMAIL_FROM_NAME = 'Alex at Lead Genisys'

/** Days after sign-up each reminder is due. */
export const REMINDER_DAYS = [3, 6, 10] as const
/** Never two emails closer than this. */
export const MIN_GAP_DAYS = 3
/** Signed up at least this long ago: the reminder offers a longer trial. */
export const EXTEND_AFTER_DAYS = 7

const DAY = 24 * 60 * 60_000

/** Reminders go out between 9 AM and 6 PM Eastern; the welcome goes whenever they sign up. */
export function emailHoursOk(now: number = Date.now()): boolean {
  const hour = Number(new Date(now).toLocaleString('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: 'America/New_York' }))
  return hour >= 9 && hour < 18
}

/** The form, signed straight in when we have their checkout: Stripe's (cs_…), their Whop sign-up (signup_…) or payment (pay_…), or their Tagada order (order_…). The signup page sends them the same link. */
export function onboardingLink(sessionId: string | null | undefined): string {
  return sessionId && /^(cs_(live|test)_[A-Za-z0-9]+|(pay|order)_[A-Za-z0-9]{6,64}|signup_[A-Za-z0-9-]{8,64})$/.test(sessionId) ? `${ONBOARDING_FORM_URL}?session_id=${sessionId}` : ONBOARDING_FORM_URL
}

/** "December 18": a date as people say it, Eastern. */
export function longDate(iso: string | null | undefined): string | null {
  const t = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(t)) return null
  return new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'America/New_York' })
}

export type Email = { subject: string; body: string }

const WHAT_TO_HAVE = [
  '- Your business name, phone and address (or the towns you serve)',
  '- The services you offer and what sets you apart',
  '- Your logo and a few photos of your work, if you have them',
  '- Your Google Business Profile link and any license info, if you have them',
].join('\n')

const SIGN_OFF = 'Alex\nLead Genisys'

/**
 * The welcome email. Plain words, like a person wrote it. `sessionId` signs them in from the link;
 * `trialEnd` is when the first month ends; `paidTrial`: they paid $1 for it, so it isn't free.
 */
export function welcomeEmail(o: { name: string | null | undefined; email: string; sessionId?: string | null; trialEnd?: string | null; paidTrial?: boolean }): Email {
  const first = firstName(o.name)
  const ends = longDate(o.trialEnd)
  const link = onboardingLink(o.sessionId)
  return {
    subject: 'Welcome to Lead Genisys: your next step',
    body: [
      `Hi ${first || 'there'},`,
      `Thanks for signing up with Lead Genisys! ${o.paidTrial ? `Your first 30 days have started${ends ? ` and run through ${ends}` : ''}` : `Your free trial has started${ends ? ` and runs through ${ends}` : ''}`}.`,
      `The one thing we need from you now is your onboarding form. It's how we build your website and set up your system, and we can't start until it's in. It takes about 10 minutes:`,
      `**[Fill out your onboarding form](${link})**`,
      `If that link doesn't open the form for you, go to ${ONBOARDING_FORM_URL} and enter the email you signed up with (${o.email}).`,
      `Helpful to have handy:`, WHAT_TO_HAVE,
      `Don't have something? Skip it and send what you have. We'll fill in the rest with you.`,
      `Questions? Just reply to this email.`,
      SIGN_OFF,
    ].join('\n\n'),
  }
}

/**
 * Reminder `step` (0, 1 or 2). `signedUpAt` is when their trial started. A week or more in, it says
 * we can extend their trial: the build hasn't started, and their free month is running.
 */
export function reminderEmail(o: { name: string | null | undefined; email: string; signedUpAt: string; trialEnd?: string | null; step: number; now?: number; paidTrial?: boolean }): Email {
  const first = firstName(o.name)
  const days = Math.floor(((o.now ?? Date.now()) - Date.parse(o.signedUpAt)) / DAY)
  const started = longDate(o.signedUpAt)
  const extend = days >= EXTEND_AFTER_DAYS
  const subjects = ['Quick reminder: your Lead Genisys onboarding form', 'We still need your onboarding form', 'Your website is waiting on one thing']
  const opener =
    o.step === 0
      ? `Just a reminder: we still need your onboarding form before we can start building your website and setting up your system.`
      : o.step === 1
        ? `Following up: your onboarding form still hasn't come in, and it's the only thing holding up your website and system.`
        : `I wanted to reach out one more time. We haven't received your onboarding form yet, so we haven't been able to start on your website.`
  const parts = [
    `Hi ${first || 'there'},`,
    opener,
    `It takes about 10 minutes. Go to the link below and enter the email you signed up with (${o.email}):`,
    `**[Fill out your onboarding form](${ONBOARDING_FORM_URL})**`,
    `Helpful to have handy:`, WHAT_TO_HAVE,
    `Don't have something? Skip it and send what you have.`,
  ]
  if (extend) {
    parts.push(
      `Since you signed up${started ? ` on ${started}` : ' a while ago'}, your ${o.paidTrial ? 'first 30 days have' : 'free trial has'} been running while we wait on your form. Don't worry about that: we can extend your trial so you still get the full ${o.paidTrial ? '30 days' : 'free time'} once your system is up and running. Just reply to this email and we'll take care of it.`,
    )
  }
  parts.push(extend ? `Any questions, or if something isn't working on the form, just reply here.` : `Questions, or something not working on the form? Just reply to this email.`, SIGN_OFF)
  return { subject: subjects[Math.min(o.step, subjects.length - 1)], body: parts.join('\n\n') }
}

/** What's been sent to one person (AppSetting onboardEmail:<cus_…>). */
export type EmailRecord = {
  v: 1
  customerId: string
  email: string
  welcomeAt: string | null
  reminders: string[]
  /** Set once it's over (they onboarded, canceled, wrote back, or every reminder went): nothing more goes. */
  done?: { at: string; why: string } | null
}

export function readEmailRecord(raw: string | null | undefined): EmailRecord | null {
  if (!raw) return null
  try {
    const r = JSON.parse(raw) as Partial<EmailRecord>
    if (!r || r.v !== 1 || typeof r.customerId !== 'string' || typeof r.email !== 'string') return null
    return {
      v: 1,
      customerId: r.customerId,
      email: r.email,
      welcomeAt: typeof r.welcomeAt === 'string' ? r.welcomeAt : null,
      reminders: Array.isArray(r.reminders) ? r.reminders.filter((x): x is string => typeof x === 'string') : [],
      done: r.done && typeof r.done.at === 'string' ? { at: r.done.at, why: String(r.done.why ?? '') } : null,
    }
  } catch {
    return null
  }
}

/** The last email of any kind they got from us, as ms; NaN when none. */
function lastEmailAt(r: EmailRecord | null): number {
  const times = [r?.welcomeAt, ...(r?.reminders ?? [])].map((s) => (s ? Date.parse(s) : NaN)).filter(Number.isFinite)
  return times.length ? Math.max(...times) : NaN
}

export type NextReminder = { kind: 'send'; step: number } | { kind: 'wait' } | { kind: 'done'; why: string }

/**
 * Whether a reminder is due for someone on the trial with no onboarding form in. `backlogBefore`:
 * people who signed up before then and have no record yet are a person's to start (the Hub's
 * catch-up), so the automation never emails the whole backlog on its own; anyone who signed up
 * under three days before then is the automation's anyway. `catchUp`: a person asking, which sends
 * the first reminder to anyone three days or more in with none yet.
 */
export function nextReminder(o: { signedUpAt: string; record: EmailRecord | null; now: number; backlogBefore?: number | null; catchUp?: boolean }): NextReminder {
  const r = o.record
  if (r?.done) return { kind: 'done', why: r.done.why }
  const sent = r?.reminders.length ?? 0
  if (sent >= REMINDER_DAYS.length) return { kind: 'done', why: 'every reminder has been sent' }
  const signed = Date.parse(o.signedUpAt)
  if (!Number.isFinite(signed)) return { kind: 'wait' }
  const last = lastEmailAt(r)
  if (Number.isFinite(last) && o.now - last < MIN_GAP_DAYS * DAY) return { kind: 'wait' }
  // Under three days in, nobody is behind yet: the normal schedule has them, backlog or not.
  const firstDue = REMINDER_DAYS[0] * DAY
  if (o.catchUp) return sent === 0 && o.now - signed >= firstDue ? { kind: 'send', step: 0 } : { kind: 'wait' }
  if (!r && o.backlogBefore != null && signed + firstDue < o.backlogBefore) return { kind: 'wait' }
  if (o.now - signed < REMINDER_DAYS[sent] * DAY) return { kind: 'wait' }
  return { kind: 'send', step: sent }
}
