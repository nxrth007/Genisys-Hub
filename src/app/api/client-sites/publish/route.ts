import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/auth-helpers'
import { readPublishStatus, requestPublish } from '@/lib/seo/merge-publish'

/**
 * Publish a client site in Lovable, and read the last result.
 *
 * API clients sign in the same way as everywhere else: the Cookie header is
 * `__Secure-authjs.session-token=$GENISYS_HUB_API_TOKEN` (or `authjs.session-token`
 * on plain HTTP). That is a staff session. A queue-only token cannot call this.
 *
 * GET /api/client-sites/publish?repo=nxrth007/tevita-home-quote-hub
 * GET /api/client-sites/publish?siteId=<seo site id>
 *   → 200 { ok, repo, results: [{ siteId, siteName, commitSha, lovableProjectId,
 *        status: none|waiting|deploying|published|failed|unmapped,
 *        publishedAt, error, source, prNumber, attempts }] }
 *   A repo with no Lovable project id comes back status "unmapped" and an error
 *   that says so. 404 when no client site is linked to the repo.
 *
 * POST /api/client-sites/publish
 *   { "repo": "nxrth007/tevita-home-quote-hub" } or { "siteId": "<id>" }
 *   Optional "commitSha" (40 hex). Without it, the default branch's head is used.
 *   → 200 published, 202 still waiting for Lovable to pull the commit,
 *     422 no Lovable project id, 502 the publish failed (error names an OAuth
 *     grant refusal when that's why). The body is the same shape as GET.
 */

export const dynamic = 'force-dynamic'

function queryOf(req: NextRequest): { repo: string | null; siteId: string | null } {
  const url = req.nextUrl
  return { repo: url.searchParams.get('repo'), siteId: url.searchParams.get('siteId') }
}

export async function GET(req: NextRequest) {
  const denied = await requireStaff()
  if (denied) return denied
  const { http, body } = await readPublishStatus(queryOf(req))
  return NextResponse.json(body, { status: http })
}

export async function POST(req: NextRequest) {
  const denied = await requireStaff()
  if (denied) return denied
  let payload: { repo?: unknown; siteId?: unknown; commitSha?: unknown } = {}
  const text = await req.text()
  if (text.trim()) {
    try {
      payload = JSON.parse(text) as typeof payload
    } catch {
      return NextResponse.json({ ok: false, error: 'The body isn’t JSON.' }, { status: 400 })
    }
  }
  const repo = typeof payload.repo === 'string' ? payload.repo : queryOf(req).repo
  const siteId = typeof payload.siteId === 'string' ? payload.siteId : queryOf(req).siteId
  const commitSha = typeof payload.commitSha === 'string' ? payload.commitSha : null
  const { http, body } = await requestPublish({ repo, siteId, commitSha })
  return NextResponse.json(body, { status: http })
}
