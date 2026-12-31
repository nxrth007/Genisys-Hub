import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { setSiteListing, siteReviewsList } from '@/lib/site-reviews'

/**
 * The Google reviews on client websites (src/lib/site-reviews.ts). Admin only.
 * GET: every client whose site asks for them: the listing, its rating, when Google last answered, any error.
 * POST { clientId, placeId }: set which Google listing is theirs. Answers with the listing's name, address,
 *   phone and website as Google has them: check it's the right business. Nothing is sent to anyone.
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  const denied = await requireAdmin()
  if (denied) return denied
  return NextResponse.json({ sites: await siteReviewsList() })
}

export async function POST(req: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  const session = await auth()
  const body = (await req.json().catch(() => null)) as { clientId?: unknown; placeId?: unknown } | null
  if (typeof body?.clientId !== 'string' || typeof body.placeId !== 'string') return NextResponse.json({ error: 'Send { "clientId": "...", "placeId": "ChIJ..." }.' }, { status: 400 })
  const res = await setSiteListing(body.clientId, body.placeId.trim(), session?.user?.email || 'an admin')
  return NextResponse.json(res, { status: res.ok ? 200 : 400 })
}
