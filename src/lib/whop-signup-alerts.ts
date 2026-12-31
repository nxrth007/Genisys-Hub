import { prisma } from '@/lib/prisma'
import { hubAlert, hubLink } from '@/lib/hub-alerts'
import { getWhopCompanyId, listWhopMemberships, listWhopOrders, whopConfigured, type WhopMembership } from '@/lib/whop'
import { sendWelcomeEmail } from '@/lib/onboarding-emails'
import { signupPhoneKey } from '@/lib/signup-nudge-plan'
import { rememberSignedUp, welcomeNewMember, WHOP_RUN } from '@/lib/stripe-signup-alerts'
import { TagadaUnavailable } from '@/lib/tagada'
import { textTeam, whopSignupText } from '@/lib/team-sms'
import { markTrackerStep } from '@/lib/onboarding-tracker'
import { whopSignupDetails, WhopUnavailable, type WhopSignupDetails } from '@/lib/whop-signup'
import { followUpStarts, nudgeUnfinishedStarts } from '@/lib/whop-signup-texts'
import { claimSignup, isUniqueViolation, type ClaimSource, type ClaimStore } from '@/lib/whop-signup-claim'
import { paidDollar, trialSignupText } from '@/lib/whop-signup-plan'
import { tellPrepaidStop, trialCardCheck } from '@/lib/whop-prepaid'
import { renewalPlanIds } from '@/lib/renewals/checkout'
import { renewalMember } from '@/lib/renewals/paid'

/**
 * Text Alex and Ethan when someone signs up on Whop, and welcome the person.
 *
 * The webhook (/api/webhooks/whop) can hear about it first; the scheduler also checks the newest
 * memberships every 5 minutes and announces any nobody has. The first check only records who's
 * already there, so turning this on never texts about old sign-ups. Seen ids live in AppSetting
 * `whop.signupAlerts`.
 *
 * Someone who came through free.leadgenisys.com (the 30-day free trial) also gets the same
 * welcome text and email as a Stripe sign-up, and the same check looks after the people who started
 * there and didn't finish (src/lib/whop-signup-texts.ts). Someone on a prepaid card gets neither: they
 * can't onboard until they change it, and the team hears that instead (src/lib/whop-prepaid.ts).
 */

const KEY = 'whop.signupAlerts'
const EVERY_MS = 5 * 60_000
/** Memberships that mean someone actually joined (not a draft checkout). */
const JOINED = new Set(['active', 'trialing', 'completed', 'past_due'])

type State = { seen: string[]; since: string }

/**
 * The new member's name. Whop's profile name is usually blank, so: the
 * membership, then the name on their checkout payment, then the owner's
 * name from the Hub if their email matches a client (the onboarding form
 * often comes first), else null and the text uses the email and username.
 */
async function signupName(m: WhopMembership): Promise<string | null> {
  if (m.customerName) return m.customerName
  const email = m.customerEmail?.trim().toLowerCase()
  if (email) {
    // A free trial's first payment stays "open", so not just paid ones.
    const { orders } = await listWhopOrders({ max: 25, statuses: ['paid', 'open', 'pending', 'unresolved'] }).catch(() => ({ orders: [] as Awaited<ReturnType<typeof listWhopOrders>>['orders'] }))
    const paid = orders.find((o) => o.customerEmail?.trim().toLowerCase() === email && o.customerName)
    if (paid?.customerName) return paid.customerName
    const intake = await prisma.clientIntake
      .findFirst({ where: { leadEmail: { equals: email, mode: 'insensitive' } }, orderBy: { receivedAt: 'desc' }, select: { fullName: true } })
      .catch(() => null)
    if (intake?.fullName?.trim()) return intake.fullName.trim()
    const client = await prisma.client
      .findFirst({ where: { contactEmail: { equals: email, mode: 'insensitive' } }, select: { contactName: true } })
      .catch(() => null)
    if (client?.contactName?.trim()) return client.contactName.trim()
  }
  return null
}

let lastRun = 0
let inFlight = false

export async function maybeAlertWhopSignups(): Promise<number> {
  // The scheduler also runs under `next dev`; only the live Hub texts anyone.
  if (process.env.NODE_ENV !== 'production') return 0
  if (inFlight || Date.now() - lastRun < EVERY_MS) return 0
  lastRun = Date.now()
  inFlight = true
  try {
    if (!(await whopConfigured())) return 0
    const companyId = await getWhopCompanyId()
    if (!companyId) return 0
    const { memberships } = await listWhopMemberships(companyId, 50)
    const row = await prisma.appSetting.findUnique({ where: { key: KEY } })
    const state: State | null = row ? (JSON.parse(row.value) as State) : null

    const save = (s: State) =>
      prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value: JSON.stringify(s) }, update: { value: JSON.stringify(s) } })

    if (!state) {
      await save({ seen: memberships.filter((m) => JOINED.has(m.status.toLowerCase())).map((m) => m.id), since: new Date().toISOString() })
      console.log(`[whop-signups] baseline: ${memberships.length} existing membership(s); texting new ones from now on`)
      return 0
    }

    const seen = new Set(state.seen)
    const fresh = memberships.filter((m) => !seen.has(m.id) && JOINED.has(m.status.toLowerCase()))
    // Oldest first, so the texts arrive in the order people joined.
    let announced = 0
    for (const m of fresh.reverse()) {
      if (await announceWhopSignup({ membershipId: m.id, email: m.customerEmail, name: () => signupName(m), username: m.customerUsername, product: m.productTitle, price: m.renewalPrice }, 'poll')) announced++
      seen.add(m.id)
    }
    // Only joined memberships are remembered: a checkout still in draft is announced once it turns active.
    await save({ seen: [...seen].slice(-1000), since: state.since })
    // People who started on the signup page and haven't finished: one text, then follow-ups on days 2 and 5.
    for (const [what, run] of [['unfinished sign-up texts', nudgeUnfinishedStarts], ['follow-up texts', followUpStarts]] as const) {
      await run().catch((err) => {
        if (err instanceof WhopUnavailable || err instanceof TagadaUnavailable) console.warn(`[whop-signups] ${what}: ${err.message}`)
        else console.error(`[whop-signups] ${what} failed:`, err)
      })
    }
    return announced
  } finally {
    inFlight = false
  }
}

export type WhopNews = {
  membershipId: string
  email: string | null
  /** The name, or how to look it up when what they typed isn't on the sign-up. */
  name: string | null | (() => Promise<string | null>)
  username: string | null
  product: string | null
  price: string | null
  businessName?: string | null
}

/**
 * Tell the team about a new membership, once whichever of the webhook and the poll gets here first,
 * and welcome the person when they came through free.leadgenisys.com. True when this call announced
 * it. `details`: already looked up by the caller.
 */
export async function announceWhopSignup(n: WhopNews, source: ClaimSource, given?: WhopSignupDetails, now: number = Date.now()): Promise<boolean> {
  if (!(await claimWhopSignup(n.membershipId, source))) return false
  const d = given ?? (await whopSignupDetails(n.membershipId, n.email))
  const email = n.email ?? d.email
  const name = d.name ?? (typeof n.name === 'function' ? await n.name() : n.name)
  // A client paying their monthly invoice (src/lib/renewals), not someone new.
  if (d.planId && (await renewalPlanIds()).has(d.planId)) return renewalMember({ membershipId: n.membershipId, email, name, status: d.status ?? 'active' })
  let text: string | null = whopSignupText({ name, email, username: n.username, product: n.product, price: n.price, link: hubLink('/payments') })
  if (d.fromPage) {
    // So the "didn't finish" follow-ups stop, whichever email or phone they finished with.
    await rememberSignedUp({ customerId: email ? `${WHOP_RUN}${email}` : null, phone: signupPhoneKey(d.phone) }).catch((err) => console.error(`[whop-signups] signed-up record (${source}):`, err))
    const check = await trialCardCheck(n.membershipId, { budgetMs: 15_000, now })
    if (check.card === 'prepaid') {
      await tellPrepaidStop({ membershipId: n.membershipId, name, email }).catch((err) => console.error(`[whop-signups] ${n.membershipId}: the prepaid text failed:`, err))
      text = null
    } else {
      // The person hears first: thanks, and the onboarding form's link for later. Then the same by email, with what the form asks for.
      const welcome = await welcomeNewMember({ phone: d.phone, name, signedUpAt: d.startedAt, now })
      if (!welcome.sent) console.warn(`[whop-signups] ${n.membershipId}: no welcome text: ${welcome.why}`)
      const mail = await sendWelcomeEmail({ customerId: n.membershipId, email, name, sessionId: d.sessionId, trialEnd: d.trialEnd, paidTrial: paidDollar(d.planId), now })
      if (!mail.sent) console.warn(`[whop-signups] ${n.membershipId}: no welcome email: ${mail.why}`)
      text = trialSignupText({ name, email, trialEnd: d.trialEnd, paidTrial: paidDollar(d.planId), bankChecked: d.payment?.bankChecked ?? null, cardUnknown: check.card === 'unknown', welcomeMissed: welcome.sent ? null : welcome.why, link: hubLink('/payments') })
    }
  }
  const sent = text ? await textTeam(text, 'Whop sign-up') : []
  // Ethan's onboarding tracker: tick "Sign-Up Link Completed" (adds the client's row if there isn't one yet).
  const tracked = await markTrackerStep('signup', { emails: [email], name, business: n.businessName ?? null }, { addIfMissing: true })
  if (!tracked.ok) console.warn(`[whop-signups] tracker: ${tracked.detail}`)
  await hubAlert(`:moneybag: *New Whop sign-up* — ${name ?? email ?? 'someone'}${name && email ? ` (${email})` : ''}${n.product ? ` joined *${n.product}*` : ''}${n.price ? ` (${n.price})` : ''}. <${hubLink('/payments')}|Payments>`).catch(() => {})
  console.log(`[whop-signups] ${n.membershipId}: announced (${source}); texted ${sent.filter((s) => s.ok).map((s) => s.name).join(', ') || 'nobody'}`)
  return true
}

/** The WhopSignupClaim table as an atomic insert-or-ignore store (primary key = membership id). */
export const prismaClaimStore: ClaimStore = {
  async insertIfAbsent(membershipId, source) {
    try {
      await prisma.whopSignupClaim.create({ data: { membershipId, source } })
      return true
    } catch (err) {
      if (isUniqueViolation(err)) return false
      throw err
    }
  },
}

/**
 * Shared by the Whop webhook (/api/webhooks/whop) and the 5-minute poll: claim
 * a membership id so it's announced once, whichever sees it first. Returns
 * true when the caller should announce it. Atomic: the claim is an insert into
 * WhopSignupClaim keyed by membership id, so two concurrent callers can't both
 * win, and the webhook no longer rewrites the poll's `seen` list (which the
 * poll could overwrite).
 */
export async function claimWhopSignup(membershipId: string, source: ClaimSource = 'webhook'): Promise<boolean> {
  return claimSignup(prismaClaimStore, membershipId, source)
}
