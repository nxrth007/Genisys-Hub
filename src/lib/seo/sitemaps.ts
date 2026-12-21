import { prisma } from '@/lib/prisma'
import { SeoInputError } from './actions'
import { gscConfigured, gscListSitemaps, gscSubmitSitemap } from './gsc'

/**
 * Ask Google to read a site's sitemap again (/api/seo/sitemaps). The sites' sitemaps carry the day each page's own
 * content last changed, so a fresh read is how Google hears which pages to look at again. The engine and the domain
 * guard do this after their own publishes; this is the same step for SEO work that is published by hand.
 */

const PARALLEL = 4
const MAX_SITES = 200

export type SitemapRead = {
  siteId: string
  name: string
  sitemap: string | null
  /** True when this request asked Google to read it again. */
  submitted: boolean
  /** When Google last read it (its own clock); null if it never has. */
  lastDownloaded: string | null
  /** Google hasn't got to the latest submission yet. */
  pending: boolean | null
  errors: number
  warnings: number
  error: string | null
}

export async function siteSitemaps(o: { siteIds: string[]; submit: boolean }): Promise<SitemapRead[]> {
  const ids = [...new Set(o.siteIds)]
  if (!ids.length) throw new SeoInputError('Name the sites: siteIds.')
  if (ids.length > MAX_SITES) throw new SeoInputError(`At most ${MAX_SITES} sites at a time.`)
  if (!(await gscConfigured()).ok) throw new SeoInputError('Search Console isn’t connected — SEO → Setup → Connect Search Console.', 409)
  const sites = await prisma.seoSite.findMany({
    where: { id: { in: ids }, archivedAt: null },
    select: { id: true, name: true, gscProperty: true, liveUrl: true },
    orderBy: { name: 'asc' },
  })
  const out: SitemapRead[] = []
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(PARALLEL, sites.length) }, async () => {
      while (next < sites.length) out.push(await oneSite(sites[next++], o.submit))
    }),
  )
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

async function oneSite(site: { id: string; name: string; gscProperty: string | null; liveUrl: string | null }, submit: boolean): Promise<SitemapRead> {
  const sitemap = sitemapOf(site.liveUrl)
  const base: SitemapRead = { siteId: site.id, name: site.name, sitemap, submitted: false, lastDownloaded: null, pending: null, errors: 0, warnings: 0, error: null }
  if (!sitemap) return { ...base, error: 'No live address on file.' }
  if (!site.gscProperty) return { ...base, error: 'Not in Search Console yet.' }
  try {
    if (submit) {
      await gscSubmitSitemap(site.gscProperty, sitemap)
      base.submitted = true
    }
    const known = (await gscListSitemaps(site.gscProperty)).find((s) => s.path === sitemap)
    if (!known) return base
    return { ...base, lastDownloaded: known.lastDownloaded, pending: known.isPending, errors: known.errors, warnings: known.warnings }
  } catch (err) {
    return { ...base, error: err instanceof Error ? err.message : String(err) }
  }
}

function sitemapOf(liveUrl: string | null): string | null {
  if (!liveUrl) return null
  try {
    return `${new URL(liveUrl).origin}/sitemap.xml`
  } catch {
    return null
  }
}
