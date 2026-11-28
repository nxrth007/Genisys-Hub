import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { decideGbpAsk } from '@/lib/gbp-setup'
import { decideGhlRegistration } from '@/lib/ghl-number/queue'
import { decideClientNumber } from '@/lib/hl/number-request'
import { decideClientDomain } from '@/lib/hl/domain-request'
import { decideClientSite } from '@/lib/hl/site-request'
import { decidePhotoTexts } from '@/lib/hl/photo-texts'
import { accountOfAsk } from '@/lib/hl/photo-texts-plan'

/**
 * POST /api/office/approvals { id, decision, kind? } — answer a bot's question
 * in the Office. Admin only, since it spends money or files for a client.
 *
 * Echo asking about a new client's toll-free number (kind "number", the
 * default): 'hl' (or 'yes') buys a Genisys OS number right away; 'ghl' waits
 * while a person passes GHL's ID check (and answers with the link);
 * 'identified' hands the GHL route to the browser worker; 'no' declines.
 *
 * Echo asking about GHL's toll-free registration it filled (kind
 * "registration", id = the GHL number job): 'submit' fills it again and sends
 * it; 'hold' leaves it; 'retry' fills it again and asks again.
 *
 * Forge asking which domain to buy for a new client (kind "domain"): 'buy'
 * with `name` (one of its three) buys it on Porkbun at the price shown;
 * 'no' (None of these) drops the question.
 *
 * Forge asking whether to build a new client's website (kind "site"):
 * 'build' has Claude fill the one-shot, copies the template in Lovable and
 * sends it (Lovable credits); 'no' (Not now) drops the question. Once
 * Lovable built it, Forge asks to publish it (same kind): 'publish'
 * publishes the copy at a lovable.app address; 'no' leaves it unpublished.
 * Once it's live, Forge asks to connect their domain (same kind): 'connect'
 * has Lovable connect it and sets its DNS; 'no' leaves it on lovable.app.
 *
 * Scout asking whether to send a client their Google profile page (kind
 * "gbp", id = the client's): 'send' texts and emails the owner, in daytime
 * where they are; 'no' (Not now) drops the question.
 *
 * Forge asking whether to put the photos a client texted in on their website
 * (kind "photos", id = the question's, "<sub-account id>:<first photo id>"):
 * 'add' with `photos` (the ids the question showed) and `skip` (the ones left
 * out) adds the rest to their Recent Work feed; 'no' with `photos` leaves them
 * all out.
 */
export const dynamic = 'force-dynamic'

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : [])

export async function POST(req: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as { id?: unknown; kind?: unknown; decision?: unknown; name?: unknown; photos?: unknown; skip?: unknown } | null
  const id = typeof body?.id === 'string' ? body.id.trim() : ''
  const session = await auth()
  const by = session?.user?.name || session?.user?.email || 'an admin'
  if (body?.kind === 'photos') {
    const decision = body?.decision === 'add' || body?.decision === 'no' ? body.decision : null
    const photos = ids(body?.photos)
    if (!id || !decision || !photos.length) return NextResponse.json({ error: 'send { "id": "...", "kind": "photos", "decision": "add" | "no", "photos": ["..."], "skip": ["..."] }' }, { status: 400 })
    const res = await decidePhotoTexts(accountOfAsk(id), { decision, photos, skip: ids(body?.skip) }, by)
    if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 409 })
    return NextResponse.json(res)
  }
  if (body?.kind === 'domain') {
    const decision = body?.decision === 'buy' || body?.decision === 'no' ? body.decision : null
    const name = typeof body?.name === 'string' ? body.name.trim().toLowerCase() : null
    if (!id || !decision || (decision === 'buy' && !name)) return NextResponse.json({ error: 'send { "id": "...", "kind": "domain", "decision": "buy", "name": "acme.com" } or decision "no"' }, { status: 400 })
    const res = await decideClientDomain(id, decision, name, by)
    if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 409 })
    return NextResponse.json(res)
  }
  if (body?.kind === 'site') {
    const SITE = ['build', 'publish', 'connect', 'no'] as const
    const decision = SITE.find((d) => d === body?.decision) ?? null
    if (!id || !decision) return NextResponse.json({ error: 'send { "id": "...", "kind": "site", "decision": "build" | "publish" | "connect" | "no" }' }, { status: 400 })
    const res = await decideClientSite(id, decision, by)
    if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 409 })
    return NextResponse.json(res)
  }
  if (body?.kind === 'gbp') {
    const decision = body?.decision === 'send' || body?.decision === 'no' ? body.decision : null
    if (!id || !decision) return NextResponse.json({ error: 'send { "id": "...", "kind": "gbp", "decision": "send" | "no" }' }, { status: 400 })
    const res = await decideGbpAsk(id, decision, by)
    if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 409 })
    return NextResponse.json(res)
  }
  if (body?.kind === 'registration') {
    const REGISTRATION = ['submit', 'hold', 'retry'] as const
    const decision = REGISTRATION.find((d) => d === body?.decision) ?? null
    if (!id || !decision) return NextResponse.json({ error: 'send { "id": "...", "kind": "registration", "decision": "submit" | "hold" | "retry" }' }, { status: 400 })
    const res = await decideGhlRegistration(id, decision, by)
    if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 409 })
    return NextResponse.json(res)
  }
  const DECISIONS = ['yes', 'hl', 'ghl', 'identified', 'no'] as const
  const decision = DECISIONS.find((d) => d === body?.decision) ?? null
  if (!id || !decision) return NextResponse.json({ error: 'send { "id": "...", "decision": "hl" | "ghl" | "identified" | "no" }' }, { status: 400 })
  const res = await decideClientNumber(id, decision, by)
  if (!res.ok) return NextResponse.json({ error: res.reason }, { status: 409 })
  return NextResponse.json(res)
}
