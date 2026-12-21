import { NextRequest, NextResponse } from 'next/server'
import { seoError, seoGuard } from '@/lib/seo/http'
import { siteSitemaps } from '@/lib/seo/sitemaps'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** GET /api/seo/sitemaps?site=<id>[,<id>…] — when Google last read each site's sitemap, and any errors. Alex + Ethan only. */
export async function GET(req: NextRequest) {
  const guard = await seoGuard()
  if (guard instanceof NextResponse) return guard
  try {
    const siteIds = (req.nextUrl.searchParams.get('site') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
    return NextResponse.json({ sites: await siteSitemaps({ siteIds, submit: false }) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return seoError(err, 'sitemap status')
  }
}

/** POST /api/seo/sitemaps { siteIds: string[] } — ask Google to read these sites' sitemaps again (lib/seo/sitemaps.ts). */
export async function POST(req: NextRequest) {
  const guard = await seoGuard()
  if (guard instanceof NextResponse) return guard
  try {
    const body = (await req.json().catch(() => ({}))) as { siteIds?: unknown }
    const siteIds = Array.isArray(body.siteIds) ? body.siteIds.filter((x): x is string => typeof x === 'string') : []
    return NextResponse.json({ sites: await siteSitemaps({ siteIds, submit: true }) })
  } catch (err) {
    return seoError(err, 'sitemap submit')
  }
}
