import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { linkContact, previewOnboardedTags, setOnboardedTagging, tagOnboarded } from '@/lib/onboarded-tag'

/**
 * The "onboarded" tag on clients' contacts in Lead Genisys's GHL (src/lib/onboarded-tag.ts). Admin only.
 * GET → who would be tagged, and the sub-account's workflows; changes nothing.
 * POST { action: 'run', clientIds?: [...] } → tag them now (everyone when no ids are given).
 * POST { action: 'link', clientId, contactId } → tag a contact picked by hand, for a client the search can't find.
 * POST { action: 'on' | 'off' } → tag each new onboarding automatically, or stop.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 300

const fail = (err: unknown) => NextResponse.json({ error: err instanceof Error ? err.message : 'failed' }, { status: 502 })

export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied
  return previewOnboardedTags().then((r) => NextResponse.json(r), fail)
}

export async function POST(req: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; clientIds?: unknown; clientId?: unknown; contactId?: unknown }
  if (body.action === 'on' || body.action === 'off') {
    await setOnboardedTagging(body.action === 'on')
    return NextResponse.json({ on: body.action === 'on' })
  }
  if (body.action === 'link') {
    const { clientId, contactId } = body
    if (typeof clientId !== 'string' || typeof contactId !== 'string' || !/^[A-Za-z0-9]{10,40}$/.test(contactId)) return NextResponse.json({ error: 'Send clientId and the GHL contactId.' }, { status: 400 })
    return linkContact(clientId, contactId).then((r) => NextResponse.json(r), fail)
  }
  if (body.action !== 'run') return NextResponse.json({ error: 'Send { action: "run", clientIds?: [...] }, { action: "link", clientId, contactId }, or { action: "on" | "off" }.' }, { status: 400 })
  // A list that isn't one must never read as "everyone".
  if (body.clientIds !== undefined && !(Array.isArray(body.clientIds) && body.clientIds.length && body.clientIds.every((x) => typeof x === 'string'))) {
    return NextResponse.json({ error: 'clientIds must be a list of client ids; leave it out for everyone.' }, { status: 400 })
  }
  return tagOnboarded((body.clientIds as string[] | undefined) ?? null).then((r) => NextResponse.json(r), fail)
}
