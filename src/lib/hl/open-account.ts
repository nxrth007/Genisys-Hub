import type { Prisma } from '@/generated/prisma/client'

/**
 * A sub-account its own logins (role hl_user: the contractor and their staff) can still open:
 * not archived, and its client not Churned. This is how Churn locks a canceled client out of
 * Genisys OS (Alex, 2026-12-18): sign-in at /login is refused, an open session is sent back to
 * /login on its next page or request, no password-reset link goes out, and their phones get no
 * new-lead alerts. Un-churn, or any status other than Churned, lets them back in: nothing about
 * the login itself changes. Genisys staff aren't affected.
 *
 * Every check of a login's sub-accounts uses this (tests/churn.test.mjs holds them to it).
 */
export const MEMBER_OPEN_ACCOUNT: Prisma.HlAccountWhereInput = {
  archivedAt: null,
  OR: [{ clientId: null }, { client: { is: { lifecycle: { not: 'churned' } } } }],
}

/** A churned client's own logins are locked out (see MEMBER_OPEN_ACCOUNT). */
export const lockedOut = (client: { lifecycle: string } | null | undefined) => client?.lifecycle === 'churned'
