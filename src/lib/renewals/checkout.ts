/**
 * The Whop checkout behind each invoice. Someone still in their 30 days saves their card today and Whop charges it
 * for the first time on the day those end; everyone else pays now. Whop keeps the start date on the plan itself
 * (`subscription_starts_at`), so there is one hidden plan per price and day, made the first time it's needed.
 */
import { prisma } from '@/lib/prisma'
import { createWhopMonthlyPlan } from '@/lib/whop'
import { dayOf, longDay, price } from '../keep/plan'
import { chargeCents, RENEWAL_CENTS, RENEWAL_PLAN, startsOn, whopCheckout } from './plan'

const PREFIX = 'renewals.plan:'

/** The plan for a price that starts on a day ("2027-01-14"), or now. Throws when Whop won't make it. */
export async function planFor(cents: number, start: string | null): Promise<string> {
  if (cents === RENEWAL_CENTS && !start) return RENEWAL_PLAN
  const key = `${PREFIX}${cents}:${start ?? 'now'}`
  const had = await prisma.appSetting.findUnique({ where: { key } })
  if (had?.value) return had.value
  const id = await createWhopMonthlyPlan({
    likePlanId: RENEWAL_PLAN,
    cents,
    // Noon Eastern in winter: well inside the day we told them.
    startsAt: start ? `${start}T17:00:00.000Z` : null,
    note: `Hub renewal offer: ${price(cents)} a month${start ? `, first charge ${longDay(start)}` : ', first charge at checkout'}`,
    idempotencyKey: `${key}:v1`,
  })
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: id }, update: { value: id } })
  return id
}

/** Every plan our invoices sell. */
export async function renewalPlanIds(): Promise<Set<string>> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { value: true } })
  return new Set([RENEWAL_PLAN, ...rows.map((r) => r.value)])
}

export async function checkoutFor(r: { dueOn: string; kind: string; offerCents: number | null; sendingAt: Date | null; email: string | null }, now: number = Date.now()): Promise<string> {
  return whopCheckout(await planFor(chargeCents(r), startsOn(r, dayOf(new Date(now)))), r.email)
}
