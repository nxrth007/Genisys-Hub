import { prisma } from '@/lib/prisma'

/**
 * A client's status (lifecycle) and what follows it: the legacy `active`
 * flag and the role of the logins linked to them. The Clients page's status
 * menu (PATCH /api/clients/:id) and Churn (src/lib/churn.ts) both go
 * through here, so the two can't drift apart.
 */

/**
 * The role a client's own login gets for their status:
 *   active, paused → client_active (paused on the agency side doesn't lock
 *                    them out; they can still see their past appointments)
 *   churned        → client_denied (relationship over, login locked)
 *   anything else  → client_onboarding (held at the "we're reviewing" screen)
 */
export function roleForLifecycle(lifecycle: string): 'client_active' | 'client_denied' | 'client_onboarding' {
  if (lifecycle === 'active' || lifecycle === 'paused') return 'client_active'
  if (lifecycle === 'churned') return 'client_denied'
  return 'client_onboarding'
}

/**
 * Every login linked to the client follows their status. Best effort: a
 * failure is logged, never thrown, so the status change itself stands.
 */
export async function syncLinkedUserRoles(clientId: string, lifecycle: string): Promise<void> {
  try {
    await prisma.user.updateMany({
      where: { clientId, role: { startsWith: 'client_' } },
      data: { role: roleForLifecycle(lifecycle) },
    })
  } catch (err) {
    console.error('[clients] linked-user role sync failed:', err)
  }
}

/**
 * Set a client's status as the status menu does. The legacy `active` flag
 * mirrors it (agent pickers filter on it), and stays off for an archived
 * client. Linked logins follow.
 */
export async function setClientLifecycle(clientId: string, lifecycle: string): Promise<void> {
  const client = await prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { lifecycle: true, archivedAt: true } })
  await prisma.client.update({
    where: { id: clientId },
    data: { lifecycle, active: !client.archivedAt && (lifecycle === 'active' || lifecycle === 'onboarding') },
  })
  if (client.lifecycle !== lifecycle) await syncLinkedUserRoles(clientId, lifecycle)
}
