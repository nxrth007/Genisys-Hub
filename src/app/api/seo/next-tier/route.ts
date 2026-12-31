import { NextRequest, NextResponse } from 'next/server'
import { seoError, seoGuard } from '@/lib/seo/http'
import { nextTierText, portfolioNextTier } from '@/lib/seo/next-tier'
import { portfolio } from '@/lib/seo/portfolio'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/seo/next-tier — the next tier of SEO work for every active site, biggest
 * opportunity first (lib/seo/next-tier.ts): pages at position 4–20 to retitle, page-one
 * pages that don't get clicked, service/city pages Google hasn't indexed, sites with no
 * recent SEO work, and Search Console properties linked to two sites.
 *
 * Reads only what the last portfolio sweeps stored (POST /api/seo/portfolio refreshes
 * them); it never asks Google, Stripe or a site anything itself. ?site=<id> for one site,
 * ?all=1 to include churned/canceled clients, ?format=text for a plain-text report,
 * ?limit=N to cap the text report. Alex + Ethan only.
 */
export async function GET(req: NextRequest) {
  const guard = await seoGuard()
  if (guard instanceof NextResponse) return guard
  const sp = req.nextUrl.searchParams
  try {
    const siteId = sp.get('site')
    // The shared-property check needs every site, so read them all and narrow afterwards.
    const data = await portfolio({ full: true })
    const report = portfolioNextTier(data.sites, new Date(), { includeInactive: sp.get('all') === '1' || !!siteId })
    if (siteId) report.sites = report.sites.filter((s) => s.siteId === siteId)
    if (sp.get('format') === 'text') {
      const limit = Number(sp.get('limit'))
      return new NextResponse(nextTierText(report, { limit: Number.isFinite(limit) && limit > 0 ? limit : undefined }), {
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
      })
    }
    return NextResponse.json(report, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return seoError(err, 'next tier')
  }
}
