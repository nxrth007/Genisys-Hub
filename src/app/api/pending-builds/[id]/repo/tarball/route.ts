import { NextRequest } from 'next/server'
import { queueAccess } from '@/lib/auth-helpers'
import { BILLING_RULE } from '@/lib/pending-builds-plan'
import { buildRefusal, isCommitSha, repoFullName, ticketLabel } from '@/lib/pending-builds-git-plan'
import { NOT_FOUND, answer, findEntry, githubFailure, repoRefusal } from '@/lib/pending-builds-server'
import { streamTarball } from '@/lib/seo/github'

/**
 * GET /api/pending-builds/<ticket>/repo/tarball?sha=<baseSha> — the files of that commit of the entry's
 * repo, as GitHub's gzipped tarball (one top folder: unpack with tar --strip-components=1). Streamed
 * through, never held in the Hub's memory. Staff or the build worker; the entry must be in_progress. The
 * repo is the entry's repoUrl; only the commit comes from the request.
 *
 * Billing rule: Alex's Claude Max plan only. Nothing here calls the Anthropic API (errors carry
 * billingRule: BILLING_RULE like every other answer from the queue).
 */
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

export async function GET(req: NextRequest, ctx: Ctx) {
  const { denied, worker } = await queueAccess()
  if (denied) return denied
  const row = await findEntry((await ctx.params).id)
  if (!row) return answer(404, { error: NOT_FOUND })
  const refused = buildRefusal(row)
  if (refused) return answer(refused.status, { error: refused.error })
  const fullName = repoFullName(row.repoUrl) as string
  const notClient = repoRefusal(row.ticketNumber, fullName)
  if (notClient) return answer(400, { error: notClient })
  const sha = (req.nextUrl.searchParams.get('sha') ?? '').trim().toLowerCase()
  if (!isCommitSha(sha)) return answer(400, { error: 'sha must be the full commit id to download: baseSha from GET …/repo (its tarball link has it).', billingRule: BILLING_RULE })

  try {
    const { body, size } = await streamTarball(fullName, sha)
    console.info(`[pending-builds] ${ticketLabel(row.ticketNumber)}: ${worker ? 'the build worker' : 'staff'} downloaded ${fullName}@${sha.slice(0, 7)}`)
    const name = `${fullName.split('/')[1]}-${sha.slice(0, 7)}.tar.gz`.replace(/[^A-Za-z0-9._-]/g, '_')
    return new Response(body, {
      headers: {
        'Content-Type': 'application/gzip',
        'Content-Disposition': `attachment; filename="${name}"`,
        'Cache-Control': 'no-store',
        ...(size ? { 'Content-Length': String(size) } : {}),
      },
    })
  } catch (err) {
    return githubFailure(err, fullName)
  }
}
