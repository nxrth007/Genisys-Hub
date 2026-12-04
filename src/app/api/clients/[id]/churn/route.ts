import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { churnClient, churnPreview, retryRun, unchurnClient } from '@/lib/churn'
import { canAccessHellLevel } from '@/lib/hl/access'
import { HlInputError, hlError, jsonBody, str } from '@/lib/hl/http'
import { HL_MEMBER_ROLE } from '@/lib/hl/member-access'

/**
 * Churn on the Clients page (src/lib/churn.ts).
 *
 * GET  /api/clients/:id/churn — what Churn would change for this client
 *      (their domain, its nameservers, the records it would remove, the
 *      redirects it would add), or what Un-churn would put back, and every
 *      Churn and Un-churn so far, step by step.
 * POST { action: 'churn', attemptId, canceled: true, expect } — churn them:
 *      only once "This client canceled" is ticked, and only if their domain
 *      still looks like what the dialog showed (`expect`); otherwise 409 with
 *      the new preview and nothing changed.
 * POST { action: 'unchurn', attemptId } — undo their churn from its log.
 * POST { action: 'retry', runId } — carry on with a run that stopped partway.
 *
 * Alex and Ethan only (the Genisys OS allowlist): a churn changes a client's
 * live DNS. Never from a Claude access sign-in. It runs right here, in the
 * request; the same attemptId sent twice is the same run.
 */
export const dynamic = 'force-dynamic'

async function guard(write: boolean): Promise<{ email: string } | NextResponse> {
  const session = await auth()
  const email = session?.user?.email?.toLowerCase()
  if (!email) return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  const role = session?.user?.role
  if (role === HL_MEMBER_ROLE || (role !== 'admin' && role !== 'member') || !canAccessHellLevel(email)) {
    return NextResponse.json({ error: 'Only Alex and Ethan can churn a client.' }, { status: 403 })
  }
  if (write && session?.user?.viaClaude) {
    return NextResponse.json({ error: 'Churn changes a client’s live DNS, so it’s pressed from a browser sign-in, never Claude access.' }, { status: 403 })
  }
  return { email }
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await guard(false)
  if (who instanceof NextResponse) return who
  const { id } = await params
  try {
    return NextResponse.json(await churnPreview(id))
  } catch (err) {
    return hlError(err, 'churn preview')
  }
}

const ATTEMPT = /^[A-Za-z0-9-]{8,80}$/

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const who = await guard(true)
  if (who instanceof NextResponse) return who
  const { id } = await params
  try {
    const body = await jsonBody(req)
    const action = str(body.action)
    if (action === 'retry') {
      const runId = str(body.runId)
      if (!runId) throw new HlInputError('Say which run to try again.')
      return NextResponse.json(await retryRun({ clientId: id, runId, by: who.email }))
    }
    const attemptId = str(body.attemptId)
    if (!attemptId || !ATTEMPT.test(attemptId)) throw new HlInputError('Missing request id. Reload the page and try again.')
    if (action === 'churn') {
      if (body.canceled !== true) throw new HlInputError('Tick “This client canceled” first. Churn is only for a client who has canceled, never a test.')
      const result = await churnClient({ clientId: id, attemptId, by: who.email, expect: typeof body.expect === 'string' ? body.expect : '' })
      if ('changed' in result) {
        return NextResponse.json(
          { error: 'Their DNS changed since this opened, so nothing was changed. Check the new list and confirm again.', preview: result.preview },
          { status: 409 },
        )
      }
      return NextResponse.json(result)
    }
    if (action === 'unchurn') return NextResponse.json(await unchurnClient({ clientId: id, attemptId, by: who.email }))
    throw new HlInputError('Unknown action.')
  } catch (err) {
    return hlError(err, 'churn')
  }
}
