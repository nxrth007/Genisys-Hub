import { NextResponse } from 'next/server'
import { queueAccess } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { BILLING_RULE, formatTicket, parseUpdate } from '@/lib/pending-builds-plan'
import { mergeOutcome, pullRequestRef, repoFullName, sameRepo } from '@/lib/pending-builds-git-plan'
import { getPullRequest, isClientRepo } from '@/lib/seo/github'
import { enqueueMergePublish } from '@/lib/seo/merge-publish-queue'

/**
 * POST /api/pending-builds/merges — record what Alex did with the built entries' pull requests
 * (docs/pending-builds/README.md). Staff or Claude's build worker; no body. For each `built` entry the Hub
 * reads its pull request on GitHub (only in the entry's own repo, a client site repo):
 *  - merged: the entry becomes merged, with GitHub's merge time;
 *  - closed without merging: blocked, asking Alex whether to build it again or cancel;
 *  - still open: left as it is.
 * The changes go through the same rules as the build worker's own posts, and only onto an entry that is
 * still built. This only reads pull requests: it never merges, closes or changes one.
 *
 * → 200 { checked, merged: ["#007"], closed: [...], open: [...], skipped: [{ ticket, why }] }
 *
 * Billing rule: Alex's Claude Max plan only. Nothing here calls the Anthropic API.
 */
export const dynamic = 'force-dynamic'

export async function POST() {
  const { denied, worker } = await queueAccess()
  if (denied) return denied

  const rows = await prisma.pendingBuild.findMany({ where: { status: 'built' }, orderBy: { ticketNumber: 'asc' }, take: 200 })
  const merged: string[] = []
  const closed: string[] = []
  const open: string[] = []
  const skipped: { ticket: string; why: string }[] = []

  for (const row of rows) {
    const t = formatTicket(row.ticketNumber)
    const pr = pullRequestRef(row.prUrl)
    const repo = repoFullName(row.repoUrl)
    if (!pr) {
      skipped.push({ ticket: t, why: 'It has no pull request link (prUrl).' })
      continue
    }
    if (!repo || !sameRepo(pr.fullName, repo) || !isClientRepo(pr.fullName)) {
      skipped.push({ ticket: t, why: `Its pull request (${row.prUrl}) isn't in its own client repo (${row.repoUrl}).` })
      continue
    }
    let state: Awaited<ReturnType<typeof getPullRequest>>
    try {
      state = await getPullRequest(pr.fullName, pr.number)
    } catch (err) {
      skipped.push({ ticket: t, why: `GitHub: ${err instanceof Error ? err.message : String(err)}` })
      continue
    }
    const outcome = mergeOutcome(state, row.prUrl as string)
    if (outcome.kind === 'open') {
      open.push(t)
      continue
    }
    const change = parseUpdate(outcome.patch, row, new Date(), { worker: true })
    if (!change.ok) {
      skipped.push({ ticket: t, why: change.error })
      continue
    }
    // Only onto an entry that is still built: the bot may have canceled it, or another run recorded it.
    const won = await prisma.pendingBuild.updateMany({ where: { id: row.id, status: 'built' }, data: change.data })
    if (!won.count) {
      skipped.push({ ticket: t, why: 'It changed while this ran (no longer built).' })
      continue
    }
    if (outcome.kind === 'merged') {
      // Publishing is the Hub's, after the merge is recorded. A missing sha is left for the poll.
      if (state.mergeCommitSha) {
        await enqueueMergePublish({
          repoFullName: pr.fullName,
          commitSha: state.mergeCommitSha,
          baseRef: state.baseRef,
          prNumber: pr.number,
          source: 'merge-check',
        }).catch((err) => console.error(`[pending-builds] ${t}: publish not queued: ${err instanceof Error ? err.message : String(err)}`))
      } else {
        console.warn(`[pending-builds] ${t} merged but GitHub gave no merge commit; the publish poll will pick it up`)
      }
    }
    ;(outcome.kind === 'merged' ? merged : closed).push(t)
  }

  if (merged.length || closed.length) {
    console.info(`[pending-builds] ${worker ? 'the build worker' : 'staff'} recorded merges: ${merged.join(', ') || 'none'}; closed without merging: ${closed.join(', ') || 'none'}`)
  }
  return NextResponse.json({ ok: true, billingRule: BILLING_RULE, checked: rows.length, merged, closed, open, skipped })
}
