import { NextRequest, NextResponse } from 'next/server'
import { SeoInputError } from '@/lib/seo/actions'
import { seoError, seoGuard } from '@/lib/seo/http'
import { portfolio, startSweep, type SweepKind } from '@/lib/seo/portfolio'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/seo/portfolio — every site at once: the client's billing, the last 28 days on
 * Google, sitemap pages indexed, homepage verdict and the last SEO work (lib/seo/portfolio.ts).
 * ?full=1 adds each site's query×page pairs and per-page index results; ?site=<id> returns
 * one site with them. Alex + Ethan only.
 */
export async function GET(req: NextRequest) {
  const guard = await seoGuard()
  if (guard instanceof NextResponse) return guard
  const sp = req.nextUrl.searchParams
  try {
    return NextResponse.json(await portfolio({ full: sp.get('full') === '1', siteId: sp.get('site') }), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return seoError(err, 'portfolio')
  }
}

/**
 * POST /api/seo/portfolio { kind: 'search' | 'index', siteIds?: string[], force?: boolean } —
 * read Google again in the background (GET's `sweep` shows progress). Read-only against Google;
 * one sweep at a time.
 */
export async function POST(req: NextRequest) {
  const guard = await seoGuard()
  if (guard instanceof NextResponse) return guard
  try {
    const body = (await req.json().catch(() => ({}))) as { kind?: unknown; siteIds?: unknown; force?: unknown }
    const kind = body.kind
    if (kind !== 'search' && kind !== 'index') throw new SeoInputError('kind must be "search" or "index".')
    const siteIds = Array.isArray(body.siteIds) ? body.siteIds.filter((x): x is string => typeof x === 'string') : undefined
    const sweep = await startSweep(kind as SweepKind, { siteIds, force: body.force === true })
    return NextResponse.json({ sweep }, { status: 202 })
  } catch (err) {
    return seoError(err, 'portfolio sweep')
  }
}
