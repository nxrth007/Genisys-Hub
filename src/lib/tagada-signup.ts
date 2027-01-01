/**
 * Who pays on Tagada, for the sign-up code: the onboarding form's "may this person onboard?", the
 * "already has an account" check, who never finished, and the onboarding reminders. The rules are in
 * tagada-signup-plan.ts; telling the team is tagada-signup-alerts.ts. Read-only on Tagada.
 */
import { prisma } from '@/lib/prisma'
import { getTagadaOrderRaw, listTagadaSubscriptionsRaw, tagadaConfigured } from '@/lib/tagada'
import { isTagadaSignup, judgeTagadaOrder, readTagadaSubscription, TAGADA_ORDER_ID, type TagadaMember } from '@/lib/tagada-signup-plan'
import { judgeEmail, type NotWhopMember, type WhopMember } from '@/lib/whop-signup-plan'

const CACHE_MS = 60_000
let cache: { at: number; list: Promise<TagadaMember[]> } | null = null

/**
 * The free trials among them, from our own record of their card check: what they typed on the page, and
 * that nothing was paid, whatever Tagada leaves out of its list. Made-up ones from a test run are dropped.
 */
async function withCardChecks(list: TagadaMember[]): Promise<TagadaMember[]> {
  if (!list.length) return list
  const holds = await prisma.cardHold.findMany({ where: { subscriptionId: { in: list.map((m) => m.id) } }, select: { subscriptionId: true, mode: true, signupId: true, email: true, name: true, phone: true, cardFunding: true } })
  const by = new Map(holds.map((h) => [h.subscriptionId, h]))
  return list.flatMap((m) => {
    const h = by.get(m.id)
    if (!h) return [m]
    return h.mode === 'test' ? [] : [{ ...m, free: true, cardUnknown: !h.cardFunding, signupId: h.signupId, email: m.email ?? h.email, name: m.name ?? h.name, phone: m.phone ?? h.phone }]
  })
}

const real = (raw: unknown[]): TagadaMember[] => raw.map((r) => readTagadaSubscription(r)).filter((m): m is TagadaMember => !!m && !m.test)

/** Everyone with a subscription, newest first, without test purchases; nobody when the Vault has no key. Throws TagadaUnavailable. */
export async function tagadaMembers(o: { fresh?: boolean } = {}): Promise<TagadaMember[]> {
  if (!o.fresh && cache && Date.now() - cache.at < CACHE_MS) return cache.list
  const list = (async () => ((await tagadaConfigured()) ? withCardChecks(real(await listTagadaSubscriptionsRaw())) : []))()
  cache = { at: Date.now(), list }
  list.catch(() => {
    cache = null
  })
  return list
}

/** Whether an email may onboard. Tagada searches by "contains", so the exact email is checked here. Throws TagadaUnavailable. */
export async function tagadaEmailMember(email: string): Promise<WhopMember | NotWhopMember> {
  if (!(await tagadaConfigured())) return { valid: false, reason: 'Tagada is not set up' }
  return judgeEmail(await withCardChecks(real(await listTagadaSubscriptionsRaw({ email }))), email)
}

const WAIT_MS = 1500

/** Whether an order id from the checkout may onboard; asked again while Tagada is still making the subscription. */
export async function tagadaOrderMember(orderId: string, waitMs = WAIT_MS): Promise<WhopMember | NotWhopMember> {
  if (!TAGADA_ORDER_ID.test(orderId)) return { valid: false, reason: 'not an order id' }
  for (let tries = 1; ; tries++) {
    const out = judgeTagadaOrder(await getTagadaOrderRaw(orderId), Date.now(), tries >= 3)
    if (out.valid || !out.retry || tries >= 3) return out
    await new Promise((resolve) => setTimeout(resolve, waitMs))
  }
}

/** Everyone in their first 30 days who hasn't set it to cancel. Throws TagadaUnavailable. */
export async function tagadaTrialMembers(): Promise<TagadaMember[]> {
  return (await tagadaMembers({ fresh: true })).filter((m) => m.status === 'trialing' && !m.cancelAtPeriodEnd && isTagadaSignup(m))
}
