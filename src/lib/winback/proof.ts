/**
 * What we've done for one client, for the win-back message: the site itself,
 * the SEO work log (ServiceLedgerEntry kind "seo" — the hand-written posts,
 * page rewrites, Google and Bing submissions), the engine's live posts
 * (SeoPost), and Google's numbers from the SEO "All sites" sweep
 * (storedSiteNumbers: the last 28 days vs the 28 before, sitemap pages) —
 * only when that sweep's range ended within SEARCH_FRESH_DAYS.
 * Stored on WinbackCampaign.seoSnapshot when the message renders. Read-only.
 */
import { prisma } from '@/lib/prisma'
import { seoRowsNow } from '@/lib/disputes/seo-work'
import { storedSiteNumbers } from '@/lib/seo/portfolio'
import { EMPTY_WORK, SEARCH_FRESH_DAYS, workFromLog, type WinbackWork } from './plan'

const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** "acmeroofing.com" from a URL or a bare domain; null when there's nothing usable. */
export function domainOf(url: string | null | undefined): string | null {
  const s = (url ?? '').trim()
  if (!s) return null
  try {
    const host = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname.replace(/^www\./i, '')
    return host.includes('.') ? host.toLowerCase() : null
  } catch {
    return null
  }
}

export async function getWinbackWork(clientId: string | null, now: number = Date.now()): Promise<WinbackWork> {
  if (!clientId) return { ...EMPTY_WORK }
  const [client, site, ledger] = await Promise.all([
    prisma.client.findUnique({ where: { id: clientId }, select: { siteUrl: true } }),
    prisma.seoSite.findFirst({
      where: { clientId, archivedAt: null },
      select: { id: true, liveUrl: true, posts: { where: { status: 'live' }, select: { id: true } } },
    }),
    prisma.serviceLedgerEntry.findMany({ where: { clientId, kind: 'seo' }, select: { kind: true, title: true, detail: true } }).then((r) => seoRowsNow(clientId, r)),
  ])
  const domain = domainOf(client?.siteUrl) ?? domainOf(site?.liveUrl)
  const numbers = site ? await storedSiteNumbers(site.id).catch(() => null) : null
  const search = numbers?.search ?? null
  const rangeEnd = search ? Date.parse(search.range.end) : NaN
  const fresh = !!search && Number.isFinite(rangeEnd) && now - rangeEnd <= SEARCH_FRESH_DAYS * 86_400_000
  const logged = workFromLog(ledger)
  return {
    ...EMPTY_WORK,
    ...logged,
    domain,
    sitePages: numbers?.sitemapPages ?? logged.sitePages,
    // The engine's posts and the hand-written ones can overlap in the log: the larger count, never the sum.
    blogPosts: Math.max(logged.blogPosts, site?.posts.length ?? 0),
    impressions: fresh ? Math.round(num(search?.totals.impressions)) : 0,
    priorImpressions: fresh && search?.prior ? Math.round(num(search.prior.impressions)) : null,
    clicks: fresh ? Math.round(num(search?.totals.clicks)) : 0,
  }
}
