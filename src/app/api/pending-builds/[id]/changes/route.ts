import { NextRequest, NextResponse } from 'next/server'
import { queueAccess } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { BILLING_RULE, normalizePrUrl } from '@/lib/pending-builds-plan'
import { CHANGE_LIMITS, TOO_BIG, buildRefusal, commitMessage, parseChanges, prBody, prTitle, repoFullName, ticketLabel } from '@/lib/pending-builds-git-plan'
import { NOT_FOUND, answer, findBuildTarget, findEntry, githubFailure, repoRefusal, tooManyBranches } from '@/lib/pending-builds-server'
import { GitHubError, commitBuildChanges, compareCommits, openPullRequest } from '@/lib/seo/github'

/**
 * POST /api/pending-builds/<ticket>/changes — Claude's build worker sends the files it changed, and the
 * Hub commits them with its own GitHub access and opens the pull request (docs/pending-builds/README.md →
 * The Hub's GitHub part). Staff or the build worker; the entry must be in_progress.
 *
 * { baseSha, title, body?, message?, files: [{ path, content (base64) }], deletes?: [paths] }
 *
 * The repo is the entry's repoUrl and the branch is the ticket's (GET …/repo says which): nothing in the
 * body can name another. baseSha must be the branch's head when it exists (409 if it moved on), or a
 * commit on the default branch for a new one. One commit; then the pull request against the default
 * branch, or the open one it adds to. The pull request's link goes on the entry at once (prUrl). The
 * worker still posts back built with what it built. Never merges: Alex does, on GitHub.
 *
 * → 200 { branch, commitSha, pullRequest: { url, number, opened }, compareUrl }. 502 with branch,
 * commitSha and compareUrl when the commit landed but GitHub wouldn't open the pull request.
 *
 * Billing rule: Alex's Claude Max plan only. Nothing here calls the Anthropic API.
 */
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

const HOW = 'Send JSON: { baseSha, title, body?, message?, files: [{ path, content (base64) }], deletes?: [paths] }.'

export async function POST(req: NextRequest, ctx: Ctx) {
  const { denied, worker } = await queueAccess()
  if (denied) return denied
  const row = await findEntry((await ctx.params).id)
  if (!row) return answer(404, { error: NOT_FOUND })
  const refused = buildRefusal(row)
  if (refused) return answer(refused.status, { error: refused.error })
  const fullName = repoFullName(row.repoUrl) as string
  const notClient = repoRefusal(row.ticketNumber, fullName)
  if (notClient) return answer(400, { error: notClient })

  const text = await req.text().catch(() => '')
  if (text.length > CHANGE_LIMITS.bodyChars) return answer(413, { error: `The change is more than ${CHANGE_LIMITS.bodyChars / 1_000_000} MB as sent. ${TOO_BIG}` })
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return answer(400, { error: HOW })
  }
  const parsed = parseChanges(raw)
  if (!parsed.ok) return answer(400, { error: parsed.error })
  const change = parsed.data
  const t = ticketLabel(row.ticketNumber)

  try {
    const target = await findBuildTarget(fullName, row.ticketNumber)
    if (!target) return tooManyBranches(row.ticketNumber)
    if (target.branchExists) {
      if (change.baseSha !== target.headSha) {
        return answer(409, {
          error: `${target.branch} is at ${target.headSha.slice(0, 7)} now, not ${change.baseSha.slice(0, 7)}: it moved on since those files. Get the repo and files again (GET …/repo), redo the change on top, and send it again.`,
          branch: target.branch,
        })
      }
    } else if (change.baseSha !== target.headSha) {
      // A new branch may start a little behind the default branch's head (Lovable pushed meanwhile), never off it.
      const onDefault = await compareCommits(fullName, change.baseSha, target.defaultBranch).then(
        (c) => c.status === 'ahead' || c.status === 'identical',
        (err) => {
          if (err instanceof GitHubError && err.status === 404) return false
          throw err
        },
      )
      if (!onDefault) {
        return answer(409, { error: `${change.baseSha.slice(0, 7)} isn't a commit on ${target.defaultBranch}. Get the repo and files again (GET …/repo) and build on its baseSha.` })
      }
    }

    const commit = await commitBuildChanges({
      fullName,
      defaultBranch: target.defaultBranch,
      branch: target.branch,
      baseSha: change.baseSha,
      mode: target.branchExists ? 'advance' : 'create',
      files: change.files.map((f) => ({ path: f.path, base64: f.base64 })),
      deletes: change.deletes,
      message: commitMessage(row.ticketNumber, change.title, change.message),
    })
    if (commit.unchanged) return answer(400, { error: `Those files already match ${change.baseSha.slice(0, 7)}: nothing to commit.` })
    const compareUrl = `https://github.com/${fullName}/compare/${target.defaultBranch}...${target.branch}`

    let pull = target.pullRequest ? { url: target.pullRequest.url, number: target.pullRequest.number } : null
    let opened = false
    if (!pull) {
      try {
        pull = await openPullRequest({
          fullName,
          head: target.branch,
          base: target.defaultBranch,
          title: prTitle(row.ticketNumber, change.title),
          body: prBody(row.ticketNumber, row.clientName, change.body),
        })
        opened = true
      } catch (err) {
        const why = err instanceof Error ? err.message : String(err)
        console.warn(`[pending-builds] ${t}: committed ${commit.commitSha.slice(0, 7)} to ${fullName} ${target.branch}, but the pull request didn't open: ${why}`)
        return answer(502, {
          error: `Committed ${commit.commitSha.slice(0, 7)} to ${target.branch}, but GitHub wouldn't open the pull request: ${why}. Post blocked with this message and the compareUrl.`,
          branch: target.branch,
          commitSha: commit.commitSha,
          compareUrl,
        })
      }
    }

    const prUrl = normalizePrUrl(pull.url) ?? pull.url
    // The link goes on the entry now, so it's there even if the run stops before posting back.
    await prisma.pendingBuild.updateMany({ where: { id: row.id, status: 'in_progress' }, data: { prUrl, reportedAt: new Date() } })
    console.info(
      `[pending-builds] ${t}: ${worker ? 'the build worker' : 'staff'} committed ${commit.commitSha.slice(0, 7)} to ${fullName} ${target.branch} (${change.files.length} written, ${change.deletes.length} deleted); ${opened ? 'opened' : 'added to'} ${prUrl}`,
    )
    return NextResponse.json({
      ok: true,
      billingRule: BILLING_RULE,
      ticket: t,
      repo: fullName,
      branch: target.branch,
      commitSha: commit.commitSha,
      pullRequest: { url: prUrl, number: pull.number, opened },
      compareUrl,
      next: `Post back: PATCH /api/pending-builds/${row.ticketNumber} with status built, builtSummary and prUrl ${prUrl}. To send more first, use commitSha as baseSha.`,
    })
  } catch (err) {
    return githubFailure(err, fullName)
  }
}
