/**
 * The "didn't finish signing up" texts to people who started at free.leadgenisys.com while it sells
 * on Whop or Tagada, from the starts the page tells the Hub about (whop-signup.ts). The words, hours and days
 * are signup-nudge-plan.ts's, the same as the Stripe page's, and so is the record (one run per person
 * ever, as whop:<email>). The scheduler's five-minute look at Whop runs both (whop-signup-alerts.ts).
 */
import { prisma } from '@/lib/prisma'
import { claimStripeNudge } from '@/lib/stripe-onboarding'
import { SIGNUP_OFFER } from '@/lib/signup-offer'
import { followUpUnfinishedSignups, onSignedUpRecord, saveSequence, textFromTeamLine, WHOP_RUN } from '@/lib/stripe-signup-alerts'
import { NUDGE_AFTER_MS, NUDGE_MAX_AGE_MS, nudgeHoursOk, planSignupNudge } from '@/lib/signup-nudge-plan'
import { everyMember, listStarts } from '@/lib/whop-signup'
import { hasJoined, unfinishedStarts } from '@/lib/whop-signup-plan'

/**
 * The "didn't finish signing up" text (src/lib/signup-nudge-plan.ts) to people who pressed the
 * button half an hour to a day ago and haven't finished: between 11 AM and 8 PM Eastern, once per
 * person ever (claimed by email and by phone, together with the Stripe page's texts), and the start
 * of their day-2 and day-5 follow-ups. Returns how many it texted. Throws WhopUnavailable or
 * TagadaUnavailable when either can't say who paid.
 */
export async function nudgeUnfinishedStarts(now: number = Date.now()): Promise<number> {
  if (!nudgeHoursOk(now)) return 0
  const window = { now, afterMs: NUDGE_AFTER_MS, maxAgeMs: NUDGE_MAX_AGE_MS }
  const due = unfinishedStarts(await listStarts(), [], window)
  if (!due.length) return 0
  const done = new Set((await prisma.appSetting.findMany({ where: { key: { in: due.map((s) => `stripe.nudge:${WHOP_RUN}${s.email}`) } }, select: { key: true } })).map((r) => r.key))
  const waiting = due.filter((s) => !done.has(`stripe.nudge:${WHOP_RUN}${s.email}`))
  if (!waiting.length) return 0
  let texted = 0
  for (const s of unfinishedStarts(waiting, await everyMember(), window)) {
    const id = `${WHOP_RUN}${s.email}`
    const plan = planSignupNudge({ phone: s.phone, name: s.name, offer: SIGNUP_OFFER })
    if (!plan.send) {
      if (await claimStripeNudge(id)) console.warn(`[whop-signups] ${id}: no unfinished sign-up text: ${plan.why}`)
      continue
    }
    // Finished under another email, with this phone.
    if (await onSignedUpRecord({ customerId: id, to: plan.to })) {
      await claimStripeNudge(id)
      continue
    }
    if (!(await claimStripeNudge(id)) || !(await claimStripeNudge(plan.to))) continue
    const sent = await textFromTeamLine(plan)
    if (!sent.sent) {
      console.warn(`[whop-signups] ${id}: unfinished sign-up text failed: ${sent.why}`)
      continue
    }
    texted++
    console.log(`[whop-signups] ${id}: sent the unfinished sign-up text`)
    await saveSequence({ v: 1, customerId: id, sessionId: s.signupId, to: plan.to, name: s.name, firstName: plan.firstName, lastName: plan.lastName, contactId: sent.contactId, sent: [new Date(now).toISOString()], skipped: [] }).catch((err) => console.error(`[whop-signups] ${id}: the follow-ups couldn't be set up:`, err))
  }
  return texted
}

/** The day-2 and day-5 follow-ups for runs that started here. A run Whop or Tagada can't answer for waits for the next look. */
export async function followUpStarts(now: number = Date.now()): Promise<number> {
  // Asked once per look, and only when a text is due.
  let members: ReturnType<typeof everyMember> | null = null
  return followUpUnfinishedSignups(now, {
    signedUp: async (seq) => {
      if (await onSignedUpRecord(seq)) return true
      return hasJoined(await (members ??= everyMember()), { email: seq.customerId.slice(WHOP_RUN.length), signupId: seq.sessionId })
    },
  })
}
