import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { gscSummary } from '@/lib/seo/gsc'
import { seoError, seoGuard } from '@/lib/seo/http'

type Ctx = { params: Promise<{ id: string }> }

/**
 * GET /api/seo/sites/[id]/search — the site's last 28 days on Google Search,
 * read live from Search Console: totals against the 28 days before, the top
 * queries and pages, and the striking-distance query×page pairs (position
 * 4–20) the weekly engine works from. Read-only. Alex + Ethan only.
 */
export async function GET(_req: NextRequest, { params }: Ctx) {
  const guard = await seoGuard()
  if (guard instanceof NextResponse) return guard
  const { id } = await params
  try {
    const site = await prisma.seoSite.findUnique({ where: { id }, select: { gscProperty: true } })
    if (!site) return NextResponse.json({ error: 'Site not found.' }, { status: 404 })
    if (!site.gscProperty) return NextResponse.json({ error: 'This site has no Search Console property yet.' }, { status: 409 })
    return NextResponse.json(await gscSummary(site.gscProperty, new Date()), { headers: { 'Cache-Control': 'no-store' } })
  } catch (err) {
    return seoError(err, 'search data')
  }
}
