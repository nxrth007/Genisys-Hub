import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { BILLING_RULE, parseTicketRef } from '@/lib/pending-builds-plan'
import { type BranchPull, type BuildTarget, MAX_BRANCH_ATTEMPTS, branchVerdict, buildBranch, ticketLabel } from '@/lib/pending-builds-git-plan'
import { BuildRefusal, GitHubError, branchExists, getBranchHead, getRepo, isClientRepo, pullRequestsFromBranch } from '@/lib/seo/github'

/**
 * Server-side helpers for the pending-builds routes (docs/pending-builds/README.md): finding an entry, and
 * the Hub's GitHub part for Claude's build worker (rules in src/lib/pending-builds-git-plan.ts). The repo is
 * always the entry's repoUrl, never something the worker sends. Billing rule: Alex's Claude Max plan only;
 * nothing here calls the Anthropic API.
 */

/** An entry by ticket number ("7", "007", or "%23007" for "#007") or by id. */
export async function findEntry(ref: string) {
  let raw = ref
  try {
    raw = decodeURIComponent(ref)
  } catch {
    // Not percent-encoded: use it as it came.
  }
  const ticket = parseTicketRef(raw)
  if (ticket !== null) return prisma.pendingBuild.findUnique({ where: { ticketNumber: ticket } })
  return prisma.pendingBuild.findUnique({ where: { id: raw.trim() } })
}

export const NOT_FOUND = 'No pending build with that ticket number or id.'

/** An answer with the billing rule in it, like every other answer from the queue. */
export function answer(status: number, body: Record<string, unknown>): NextResponse {
  return NextResponse.json({ ...body, billingRule: BILLING_RULE }, { status })
}

/** Why the Hub won't build in this repo for the worker, or null: only client site repos (nxrth007's, never the Hub's own). */
export function repoRefusal(ticketNumber: number, fullName: string): string | null {
  if (isClientRepo(fullName)) return null
  return `${ticketLabel(ticketNumber)}'s repo, ${fullName}, isn't a client site repo the Hub builds in (those are nxrth007's, never the Hub's own). Post blocked: Genisys Hub Bot corrects repoUrl.`
}

/**
 * Where the build goes: the ticket's branches in order (claude/pending-build-<n>, then -2, -3…), past
 * every one whose pull request was merged or closed, to the first that has an open pull request, has
 * commits but no pull request, or doesn't exist yet. Null when all MAX_BRANCH_ATTEMPTS are used up.
 */
export async function findBuildTarget(fullName: string, ticketNumber: number): Promise<BuildTarget | null> {
  const repo = await getRepo(fullName)
  const earlier: BranchPull[] = []
  for (let attempt = 1; attempt <= MAX_BRANCH_ATTEMPTS; attempt++) {
    const branch = buildBranch(ticketNumber, attempt)
    const [exists, pulls] = await Promise.all([branchExists(fullName, branch), pullRequestsFromBranch(fullName, branch)])
    const verdict = branchVerdict(exists, pulls)
    if (verdict.use === 'next') {
      earlier.push(...verdict.done)
      continue
    }
    const onBranch = verdict.use !== 'new'
    const head = await getBranchHead(fullName, onBranch ? branch : repo.defaultBranch)
    return {
      repo: fullName,
      defaultBranch: repo.defaultBranch,
      branch,
      branchExists: onBranch,
      headSha: head.sha,
      pullRequest: verdict.use === 'open_pr' ? verdict.pull : null,
      earlier,
    }
  }
  return null
}

export function tooManyBranches(ticketNumber: number): NextResponse {
  return answer(409, { error: `${ticketLabel(ticketNumber)} has been through ${MAX_BRANCH_ATTEMPTS} branches already. Post blocked: Alex looks at it.` })
}

/** A GitHub failure (or a change the repo can't take) as an answer the worker can act on. */
export function githubFailure(err: unknown, fullName: string): NextResponse {
  if (err instanceof BuildRefusal) return answer(400, { error: err.message })
  if (err instanceof GitHubError) {
    console.warn(`[pending-builds] GitHub ${err.status} on ${fullName}: ${err.message}`)
    if (err.status === 404) {
      return answer(404, { error: `GitHub can't find that in ${fullName}, or the Hub's GitHub token can't see the repo (${err.githubMessage ?? 'not found'}). If the repo is wrong, post blocked: Genisys Hub Bot corrects repoUrl.` })
    }
    if (err.status === 401 || err.status === 403) {
      return answer(503, { error: `GitHub refused the Hub's token: ${err.message}. Post blocked: Alex checks the GitHub token in the Vault.` })
    }
    if (err.status === 409 || err.status === 422) {
      return answer(409, { error: `GitHub refused it: ${err.githubMessage ?? err.message}. If the branch moved on, get the repo and files again (GET …/repo) and redo the change on top.` })
    }
    return answer(502, { error: `GitHub trouble: ${err.message}. Try once more; if it fails again, post blocked with this message.` })
  }
  const message = err instanceof Error ? err.message : String(err)
  console.error(`[pending-builds] ${fullName}: ${message}`)
  return answer(502, { error: `The Hub couldn't reach GitHub for ${fullName}: ${message}` })
}
