import { NextRequest, NextResponse } from 'next/server'
import { acceptGithubWebhook } from '@/lib/seo/merge-publish'

/**
 * POST /api/webhooks/github
 *
 * GitHub delivers `pull_request` (closed + merged) and `push` events for client
 * site repos. A merge made in the GitHub UI or through the API both arrive here.
 * The signature is `X-Hub-Signature-256` with GITHUB_WEBHOOK_SECRET. The route
 * only records the commit; the scheduler publishes it once Lovable has pulled it.
 *
 * This route is in middleware's PUBLIC_PATHS. GitHub is not signed in. Without
 * the secret it answers 503 and the poll still notices merges.
 */

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const raw = await req.text()
  const { http, body } = await acceptGithubWebhook(req.headers.get('x-github-event'), raw, req.headers.get('x-hub-signature-256'))
  return NextResponse.json(body, { status: http })
}
