import { prisma } from '@/lib/prisma'
import { lockedOut } from './open-account'

/**
 * What Churn switches off on a client's sub-account, besides their logins (open-account.ts), as
 * Alex asked on 2026-12-18:
 *  - calls to their number stop forwarding to their phone, and no text-back is promised (calls.ts);
 *  - leads' texts stop forwarding to them (api/hl/twilio/sms);
 *  - their automations send nothing, to leads or to them: send_sms, send_email, internal_sms,
 *    internal_email (automation.ts) and every appointment notice (calendar-notify.ts);
 *  - texts from the owner's phone do nothing: no photos to the site, DONE, UNDO or relays (owner-text.ts).
 * Calls and texts are still recorded in their inbox. Nothing is changed or deleted to do any of it:
 * it follows the client's status, so Un-churn ("pressing unchurn reverses all of it") turns it all
 * back on. Anything Churn turns off later must work the same way.
 */
export const CHURNED_OFF = 'Not sent: the client is churned (Un-churn turns this back on)'

/** The sub-account's client is Churned. */
export async function accountChurned(accountId: string): Promise<boolean> {
  const a = await prisma.hlAccount.findUnique({ where: { id: accountId }, select: { client: { select: { lifecycle: true } } } })
  return lockedOut(a?.client)
}
