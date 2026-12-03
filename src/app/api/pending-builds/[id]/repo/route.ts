import { NextRequest, NextResponse } from 'next/server'
import { queueAccess } from '@/lib/auth-helpers'
import { BILLING_RULE } from '@/lib/pending-builds-plan'
import { buildRefusal, repoFullName, repoView } from '@/lib/pending-builds-git-plan'
import { NOT_FOUND, answer, findBuildTarget, findEntry, githubFailure, repoRefusal, tooManyBranches } from '@/lib/pending-builds-server'

/**
 * GET /api/pending-builds/<ticket>/repo — where Claude's build worker builds a claimed request
 * (docs/pending-builds/README.md → The Hub's GitHub part). Staff or the build worker; the entry must be
 * in_progress. The Hub picks the repo (the entry's repoUrl, a client site repo) and the branch
 * (claude/pending-build-<n>, or -2, -3… once a pull request from it was merged or closed); the worker
 * never chooses either.
 *
 * → 200 { repo, defaultBranch, branch, branchExists, baseSha, pullRequest, earlierPullRequests, tarball,
 * changes, note }: build on baseSha (download it from `tarball`), then send the change to `changes`.
 *
 * Billing rule: Alex's Claude Max plan only. Nothing here calls the Anthropic API.
 */
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { denied } = await queueAccess()
  if (denied) return denied
  const row = await findEntry((await ctx.params).id)
  if (!row) return answer(404, { error: NOT_FOUND })
  const refused = buildRefusal(row)
  if (refused) return answer(refused.status, { error: refused.error })
  const fullName = repoFullName(row.repoUrl) as string
  const notClient = repoRefusal(row.ticketNumber, fullName)
  if (notClient) return answer(400, { error: notClient })

  try {
    const target = await findBuildTarget(fullName, row.ticketNumber)
    if (!target) return tooManyBranches(row.ticketNumber)
    return NextResponse.json({ ok: true, billingRule: BILLING_RULE, ...repoView(row.ticketNumber, target) })
  } catch (err) {
    return githubFailure(err, fullName)
  }
}
