import { NextResponse } from 'next/server'
import { siteReviews } from '@/lib/site-reviews'

/**
 * GET — no sign-in: a client's own Google rating and reviews, for the website we built them to show. The
 * site's server calls it on each visit; Google is asked at most once a day (src/lib/site-reviews.ts).
 * It answers in Google's Place Details shape, {} when there's nothing to show, and holds only what
 * anyone sees on Google Maps.
 */
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: { params: Promise<{ clientId: string }> }) {
  const { clientId } = await params
  const headers = { 'Cache-Control': 'public, max-age=900', 'X-Robots-Tag': 'noindex' }
  if (!/^[a-z0-9]{10,40}$/i.test(clientId)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
  try {
    const place = await siteReviews(clientId)
    return place ? NextResponse.json(place, { headers }) : NextResponse.json({ error: 'Not found' }, { status: 404 })
  } catch (err) {
    console.error('[site-reviews] failed:', err)
    return NextResponse.json({ error: 'Reviews couldn’t be read.' }, { status: 502 })
  }
}
