/**
 * The Whop checkout behind each invoice. The New Year's special takes $297 at checkout and starts the $297 a month
 * after the days that covers (./plan.ts coverDays). Whop has no "paid for 3 months": it's a first price with a trial
 * behind it, on one hidden plan per number of days, made the first time it's needed.
 */
import { prisma } from '@/lib/prisma'
import { createWhopPrepaidPlan } from '@/lib/whop'
import { dayOf, price } from '../keep/plan'
import { coverDays, isSpecial, RENEWAL_CENTS, RENEWAL_PLAN, whopCheckout } from './plan'

const PREFIX = 'renewals.plan:'

/** The special's plan for someone covered this many days. Throws when Whop won't make it. */
export async function specialPlan(days: number): Promise<string> {
  const key = `${PREFIX}special:${days}`
  const had = await prisma.appSetting.findUnique({ where: { key } })
  if (had?.value) return had.value
  const id = await createWhopPrepaidPlan({ likePlanId: RENEWAL_PLAN, cents: RENEWAL_CENTS, days, note: `Hub New Year's special: ${price(RENEWAL_CENTS)} at checkout covers ${days} days, then ${price(RENEWAL_CENTS)} a month`, idempotencyKey: `${key}:v1` })
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: id }, update: { value: id } })
  return id
}

/** Every plan our invoices sell. */
export async function renewalPlanIds(): Promise<Set<string>> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { value: true } })
  return new Set([RENEWAL_PLAN, ...rows.map((r) => r.value)])
}

export async function checkoutFor(r: { dueOn: string; kind: string; offerCents: number | null; sendingAt: Date | null; email: string | null }, now: number = Date.now()): Promise<string> {
  return whopCheckout(isSpecial(r) ? await specialPlan(coverDays(r, dayOf(new Date(now)))) : RENEWAL_PLAN, r.email)
}
