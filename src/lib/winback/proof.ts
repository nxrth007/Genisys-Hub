/**
 * The SEO facts a win-back message may cite, for one client: the latest Search
 * Console snapshot the engine collected (SeoRun.snapshot.gsc), the live pages
 * built (SeoPost), the SEO work ledger, and the live site itself. Read once at
 * enrollment and frozen on WinbackCampaign.seoSnapshot, so all three messages
 * tell the same story. Read-only everywhere.
 */
import { prisma } from '@/lib/prisma'
import type { WinbackSeoProof } from './plan'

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

export async function getWinbackSeoProof(clientId: string | null): Promise<WinbackSeoProof> {
  const empty: WinbackSeoProof = {
    domain: null,
    topQueries: [],
    pagesWithImpressions: 0,
    totalImpressions: 0,
    totalClicks: 0,
    priorImpressions: null,
    builtPages: 0,
    seoLedgerEntries: 0,
    foundationInstalled: false,
  }
  if (!clientId) return empty
  const [client, site, ledger] = await Promise.all([
    prisma.client.findUnique({ where: { id: clientId }, select: { siteUrl: true } }),
    prisma.seoSite.findFirst({
      where: { clientId },
      select: {
        liveUrl: true,
        foundationStatus: true,
        runs: { orderBy: { createdAt: 'desc' }, take: 8, select: { snapshot: true } },
        posts: { where: { status: 'live' }, select: { id: true } },
      },
    }),
    prisma.serviceLedgerEntry.count({ where: { clientId, kind: 'seo' } }),
  ])
  const domain = domainOf(client?.siteUrl) ?? domainOf(site?.liveUrl)
  const gsc = site ? gscOf(site.runs) : null
  const totals = gsc && isObj(gsc.totals) ? gsc.totals : null
  const prior = gsc && isObj(gsc.prior) ? gsc.prior : null
  const topQueries = (gsc && Array.isArray(gsc.topQueries) ? gsc.topQueries : [])
    .filter(isObj)
    .filter((q) => typeof q.query === 'string' && q.query.trim() && num(q.impressions) > 0)
    .sort((a, b) => num(b.impressions) - num(a.impressions))
    .slice(0, 3)
    .map((q) => String(q.query).trim())
  const topPages = gsc && Array.isArray(gsc.topPages) ? gsc.topPages.filter(isObj) : []
  return {
    domain,
    topQueries,
    pagesWithImpressions: topPages.filter((p) => num(p.impressions) > 0).length,
    totalImpressions: totals ? num(totals.impressions) : 0,
    totalClicks: totals ? num(totals.clicks) : 0,
    priorImpressions: prior ? num(prior.impressions) : null,
    builtPages: site?.posts.length ?? 0,
    seoLedgerEntries: ledger,
    foundationInstalled: site?.foundationStatus === 'installed',
  }
}
