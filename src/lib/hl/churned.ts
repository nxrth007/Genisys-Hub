import { prisma } from '@/lib/prisma'
import { lockedOut } from './open-account'

/**
 * What Churn switches off on a client's sub-account, besides their logins (open-account.ts), as
 * Alex asked on 2026-12-18: calls to their number stop forwarding to their phone (src/lib/hl/calls.ts),
 * texts stop forwarding (api/hl/twilio/sms), and no new-lead or appointment alerts go to them by
 * text or email (automation.ts internal_sms / internal_email, calendar-notify.ts). Nothing is
 * changed or deleted to do it: it follows the client's status, so Un-churn turns it all back on.
 */
export const CHURNED_OFF = 'Not sent: the client is churned (Un-churn turns this back on)'

/** The sub-account's client is Churned. */
export async function accountChurned(accountId: string): Promise<boolean> {
  const a = await prisma.hlAccount.findUnique({ where: { id: accountId }, select: { client: { select: { lifecycle: true } } } })
  return lockedOut(a?.client)
}
