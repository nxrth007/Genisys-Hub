/**
 * What we've done for one client, for the win-back message: the site itself,
 * the SEO work log (ServiceLedgerEntry kind "seo" — the hand-written posts,
 * page rewrites, Google and Bing submissions), the engine's live posts
 * (SeoPost), and the latest Search Console snapshot (SeoRun.snapshot.gsc).
 * Stored on WinbackCampaign.seoSnapshot when the message renders. Read-only.
 */
import { prisma } from '@/lib/prisma'
import { EMPTY_WORK, workFromLog, type WinbackWork } from './plan'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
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

/** The latest usable GSC summary of a site's runs (newest run with snapshot.gsc and no gsc error). */
function gscOf(runs: Array<{ snapshot: unknown }>): Obj | null {
  for (const run of runs) {
    const snap = isObj(run.snapshot) ? run.snapshot : null
    const gsc = snap && isObj(snap.gsc) ? snap.gsc : null
    if (gsc && !gsc.error) return gsc
  }
  return null
}

export async function getWinbackWork(clientId: string | null): Promise<WinbackWork> {
  if (!clientId) return { ...EMPTY_WORK }
  const [client, site, ledger] = await Promise.all([
    prisma.client.findUnique({ where: { id: clientId }, select: { siteUrl: true } }),
    prisma.seoSite.findFirst({
      where: { clientId },
      select: {
        liveUrl: true,
        runs: { orderBy: { createdAt: 'desc' }, take: 8, select: { snapshot: true } },
        posts: { where: { status: 'live' }, select: { id: true } },
      },
    }),
    prisma.serviceLedgerEntry.findMany({ where: { clientId, kind: 'seo' }, select: { title: true, detail: true } }),
  ])
  const domain = domainOf(client?.siteUrl) ?? domainOf(site?.liveUrl)
  const gsc = site ? gscOf(site.runs) : null
  const totals = gsc && isObj(gsc.totals) ? gsc.totals : null
  const topQueries = (gsc && Array.isArray(gsc.topQueries) ? gsc.topQueries : [])
    .filter(isObj)
    .filter((q) => typeof q.query === 'string' && q.query.trim() && num(q.impressions) > 0)
    .sort((a, b) => num(b.impressions) - num(a.impressions))
    .slice(0, 2)
    .map((q) => String(q.query).trim())
  const logged = workFromLog(ledger)
  return {
    ...logged,
    // The engine's posts and the hand-written ones can overlap in the log: the larger count, never the sum.
    blogPosts: Math.max(logged.blogPosts, site?.posts.length ?? 0),
    domain,
    topQueries,
    totalImpressions: totals ? num(totals.impressions) : 0,
  }
}
