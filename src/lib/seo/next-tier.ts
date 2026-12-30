import type { GscRow } from './types'
import type { PortfolioPage, PortfolioPair, PortfolioSite } from './portfolio'

/**
 * The next tier of SEO work: turning the impressions our sites already get
 * into clicks, and clicks into calls.
 *
 * Nine blog posts a site got the impressions moving; almost none of them
 * become clicks (Nov 24 – Dec 21: ~63,000 impressions, ~330 clicks across
 * the kept sites). The clicks we're missing sit on the pages that already
 * rank: service and city pages at positions 4–20 for "service near me"
 * searches, with titles and descriptions that don't win the click. And a
 * page Google hasn't indexed can't rank at all.
 *
 * Everything here is pure (no database, no network) so the engine's plan,
 * the all-sites report and the tests share one set of rules:
 *  - strikingPages: query×page pairs at position 4–20, grouped by page, with
 *    the clicks the page would gain on reaching the top of its band.
 *  - ctrGaps: pages already on page one that get far fewer clicks than
 *    their position should earn — the title and description are the lever.
 *  - indexFixes: sitemap pages Google hasn't indexed, money pages first,
 *    with the fix each coverage state calls for.
 *  - siteNextTier / portfolioNextTier: one ranked work list per site, plus
 *    stale sites and Search Console properties shared by two sites.
 */

// ---------------------------------------------------------------------------
// Click-through by position
// ---------------------------------------------------------------------------

/**
 * Generic CTR by position — only a fallback when a site has too little data
 * of its own (see expectedCtr in gsc.ts). UNVERIFIED industry-ish numbers.
 */
export const GENERIC_CTR: Record<string, number> = { '1': 0.28, '2': 0.15, '3': 0.1, '4': 0.07, '5': 0.05, '6-10': 0.03, '11-20': 0.01 }

export function ctrBucket(position: number): string | null {
  const p = Math.round(position)
  if (p >= 1 && p <= 5) return String(p)
  if (p >= 6 && p <= 10) return '6-10'
  if (p >= 11 && p <= 20) return '11-20'
  return null
}

export function genericCtr(position: number): number {
  const b = ctrBucket(position)
  return b ? GENERIC_CTR[b] : 0
}

/** Where a striking-distance page is aimed: the top 3 from page one, the top of page one from page two. */
export function targetPosition(position: number): number {
  return position < 10.5 ? 3 : 8
}

// ---------------------------------------------------------------------------
// Striking-distance floor for the weekly engine
// ---------------------------------------------------------------------------

/** Below this many impressions in 28 days the engine reads 90 days instead (gsc.ts). */
export const SMALL_SITE_IMPRESSIONS = 500

/**
 * Fewest impressions a query×page pair needs before the weekly engine treats
 * it as striking distance. The old flat floor (20 over 28 days, 50 over 90)
 * suited sites with tens of thousands of impressions; ours have a few hundred
 * to a few thousand, so it left most of them with no striking rows at all —
 * Royal Driveway's 45 page-one-adjacent pairs topped out at 19 impressions.
 */
export function strikingFloor(windowImpressions: number, days: 28 | 90): number {
  if (days === 90) return 10
  if (windowImpressions >= 5_000) return 20
  if (windowImpressions >= 2_000) return 10
  return 5
}

// ---------------------------------------------------------------------------
// Pages
// ---------------------------------------------------------------------------

export type PageKind = 'home' | 'service' | 'area' | 'contact' | 'blog' | 'other'

/** Pages a lead lands on: the home page, service and city pages, contact. */
export const MONEY_KINDS: ReadonlySet<PageKind> = new Set(['home', 'service', 'area', 'contact'])

/** Path of a page on the site ("/services/roofing"); full URLs are reduced to their path. */
export function pagePath(page: string): string {
  let path = page
  if (/^https?:\/\//i.test(page)) {
    try {
      path = new URL(page).pathname
    } catch {
      return page
    }
  }
  return path.replace(/\/+$/, '') || '/'
}

export function pageKind(page: string): PageKind {
  const p = pagePath(page).toLowerCase()
  if (p === '/') return 'home'
  if (/^\/(services?|what-we-do)\/[^/]+/.test(p)) return 'service'
  if (/^\/(service-areas?|areas?|locations?|cities|city)\/[^/]+/.test(p)) return 'area'
  if (/^\/(contact|contact-us|quote|get-a-quote|estimate|free-estimate)$/.test(p)) return 'contact'
  if (/^\/(blog|guides?|articles?|news)\/[^/]+/.test(p)) return 'blog'
  return 'other'
}

type Pair = { query: string; page: string; clicks: number; impressions: number; position: number }

export function pairsFromPortfolio(pairs: PortfolioPair[]): Pair[] {
  return pairs.map(([query, page, clicks, impressions, position]) => ({ query, page, clicks, impressions, position }))
}

export function pairsFromRows(rows: GscRow[]): Pair[] {
  return rows
    .filter((r) => r.query && r.page)
    .map((r) => ({ query: r.query!, page: r.page!, clicks: r.clicks, impressions: r.impressions, position: r.position }))
}

const round1 = (n: number) => Math.round(n * 10) / 10

export type PageOpportunity = {
  path: string
  kind: PageKind
  /** Impressions across the page's striking queries (28 days). */
  impressions: number
  clicks: number
  /** Impression-weighted average position of those queries. */
  position: number
  /** Clicks a month the page would gain on reaching the top of its band, at generic CTR. */
  extraClicks: number
  queries: { query: string; impressions: number; position: number; clicks: number }[]
}

/**
 * Pages sitting at position 4–20 for something people search, best first.
 * Money pages count 1.5× — a city page one step from the top three is worth
 * more in calls than a blog post at the same spot.
 */
export function strikingPages(pairs: Pair[], opts: { minImpressions?: number; limit?: number; queriesPerPage?: number } = {}): PageOpportunity[] {
  const min = opts.minImpressions ?? 3
  const byPage = new Map<string, Pair[]>()
  for (const r of pairs) {
    if (!r.query || !r.page) continue
    if (r.position < 3.5 || r.position >= 20.5 || r.impressions < min) continue
    const path = pagePath(r.page)
    byPage.set(path, [...(byPage.get(path) ?? []), r])
  }
  const out: (PageOpportunity & { score: number })[] = []
  for (const [path, rows] of byPage) {
    const impressions = rows.reduce((n, r) => n + r.impressions, 0)
    const clicks = rows.reduce((n, r) => n + r.clicks, 0)
    const position = rows.reduce((n, r) => n + r.position * r.impressions, 0) / impressions
    const extra = rows.reduce((n, r) => n + Math.max(0, r.impressions * genericCtr(targetPosition(r.position)) - r.clicks), 0)
    const kind = pageKind(path)
    out.push({
      path,
      kind,
      impressions,
      clicks,
      position: round1(position),
      extraClicks: round1(extra),
      queries: [...rows]
        .sort((a, b) => b.impressions - a.impressions || a.position - b.position)
        .slice(0, opts.queriesPerPage ?? 5)
        .map((r) => ({ query: r.query, impressions: r.impressions, position: round1(r.position), clicks: r.clicks })),
      score: extra * (MONEY_KINDS.has(kind) ? 1.5 : 1),
    })
  }
  return out
    .filter((p) => p.extraClicks > 0)
    .sort((a, b) => b.score - a.score || b.impressions - a.impressions)
    .slice(0, opts.limit ?? 10)
    .map(({ score: _s, ...p }) => {
      void _s
      return p
    })
}

export type CtrGap = {
  path: string
  kind: PageKind
  impressions: number
  clicks: number
  position: number
  /** What the page's position should earn at generic CTR, as a fraction. */
  expectedCtr: number
  ctr: number
  extraClicks: number
  topQueries: string[]
}

/**
 * Pages already on page one (average position ≤ 10) earning under half the
 * clicks their position should: the search result itself — title and
 * description — isn't winning the click. Brand searches are left in: a
 * business's own name not getting clicked is a finding too.
 */
export function ctrGaps(pairs: Pair[], opts: { minImpressions?: number; limit?: number } = {}): CtrGap[] {
  const min = opts.minImpressions ?? 30
  const byPage = new Map<string, Pair[]>()
  for (const r of pairs) {
    if (!r.page) continue
    const path = pagePath(r.page)
    byPage.set(path, [...(byPage.get(path) ?? []), r])
  }
  const out: CtrGap[] = []
  for (const [path, rows] of byPage) {
    const impressions = rows.reduce((n, r) => n + r.impressions, 0)
    if (impressions < min) continue
    const clicks = rows.reduce((n, r) => n + r.clicks, 0)
    const position = rows.reduce((n, r) => n + r.position * r.impressions, 0) / impressions
    if (position > 10.5) continue
    const expected = rows.reduce((n, r) => n + r.impressions * genericCtr(r.position), 0) / impressions
    const ctr = clicks / impressions
    if (expected <= 0 || ctr >= expected / 2) continue
    out.push({
      path,
      kind: pageKind(path),
      impressions,
      clicks,
      position: round1(position),
      expectedCtr: Math.round(expected * 1000) / 1000,
      ctr: Math.round(ctr * 1000) / 1000,
      extraClicks: round1(impressions * expected - clicks),
      topQueries: [...rows].sort((a, b) => b.impressions - a.impressions).slice(0, 4).map((r) => r.query),
    })
  }
  return out.sort((a, b) => b.extraClicks - a.extraClicks).slice(0, opts.limit ?? 5)
}

/** Page-level rows (dimension "page") → CTR gaps, for the weekly snapshot which keeps pages, not pairs. */
export function ctrGapsFromPageRows(rows: GscRow[], opts: { minImpressions?: number; limit?: number } = {}): CtrGap[] {
  return ctrGaps(
    rows.filter((r) => r.page).map((r) => ({ query: '', page: r.page!, clicks: r.clicks, impressions: r.impressions, position: r.position })),
    opts,
  ).map((g) => ({ ...g, topQueries: [] }))
}

export type IndexFix = { path: string; kind: PageKind; coverage: string; fix: string }

/** What to do about a page Google hasn't indexed, by Google's own coverage wording. */
export function indexFixFor(coverage: string): string {
  const c = coverage.toLowerCase()
  if (c.includes('unknown to google')) return 'Google has never found it: link to it from the menu or footer and from a related page, and keep it in the sitemap.'
  if (c.includes('discovered')) return 'Google knows the address but hasn’t fetched it: link to it from pages that are indexed (home, service pages) and give it content no other page has.'
  if (c.includes('crawled')) return 'Google read it and judged it not worth indexing: make it clearly different from its sibling pages (real local detail, FAQs, photos) or fold it into a stronger page.'
  if (c.includes('redirect')) return 'It redirects: list the final address in the sitemap and in links instead.'
  if (c.includes('canonical') || c.includes('duplicate')) return 'Google treats another page as the original: check the canonical tag and merge near-duplicates.'
  if (c.includes('noindex') || c.includes('blocked') || c.includes('robots')) return 'It’s blocked (noindex or robots.txt): unblock it if it should rank.'
  if (c.includes('404') || c.includes('not found') || c.includes('soft 404')) return 'It doesn’t load as a real page: fix it or drop it from the sitemap.'
  return 'Check it in Search Console’s URL Inspection.'
}

export function indexFixes(pages: Pick<PortfolioPage, 'path' | 'verdict' | 'coverage'>[], opts: { limit?: number } = {}): IndexFix[] {
  const rank: Record<PageKind, number> = { service: 0, area: 1, home: 2, contact: 3, other: 4, blog: 5 }
  return pages
    .filter((p) => p.verdict !== 'PASS')
    .map((p) => {
      const coverage = p.coverage ?? p.verdict
      return { path: pagePath(p.path), kind: pageKind(p.path), coverage, fix: indexFixFor(coverage) }
    })
    .filter((p) => !/^\/(privacy|terms|privacy-policy|terms-of-service|legal)$/.test(p.path))
    .sort((a, b) => rank[a.kind] - rank[b.kind] || a.path.localeCompare(b.path))
    .slice(0, opts.limit ?? 50)
}

// ---------------------------------------------------------------------------
// Per site and across the portfolio
// ---------------------------------------------------------------------------

/** No SEO work logged for this long = a stale site. */
export const STALE_DAYS = 21

export type SiteNextTier = {
  siteId: string
  name: string
  repo: string | null
  liveUrl: string | null
  billing: string | null
  impressions: number
  clicks: number
  /** Clicks a month on the table from striking pages and page-one CTR gaps (estimate). */
  extraClicks: number
  striking: PageOpportunity[]
  ctrGaps: CtrGap[]
  indexFixes: IndexFix[]
  moneyPagesNotIndexed: number
  daysSinceWork: number | null
  stale: boolean
  flags: string[]
  /** The three most useful next steps, in plain English. */
  next: string[]
}

export function daysSince(iso: string | null, now: Date): number | null {
  if (!iso) return null
  const t = Date.parse(iso)
  return Number.isNaN(t) ? null : Math.floor((now.getTime() - t) / 86_400_000)
}

export function siteNextTier(site: PortfolioSite, now: Date, ctx: { sharedWith?: string[] } = {}): SiteNextTier {
  const pairs = pairsFromPortfolio(site.pairs ?? [])
  const striking = strikingPages(pairs)
  const gaps = ctrGaps(pairs)
  const fixes = indexFixes(site.pages ?? [])
  const moneyNotIndexed = fixes.filter((f) => MONEY_KINDS.has(f.kind)).length
  const days = daysSince(site.lastWorkAt, now)
  const stale = days === null || days > STALE_DAYS
  const flags: string[] = []
  if (ctx.sharedWith?.length) {
    flags.push(`Search Console property ${site.gscProperty} is also linked to ${ctx.sharedWith.join(', ')} — these numbers may belong to the other site.`)
  }
  if (site.search?.error) flags.push(`Search data error: ${site.search.error}`)
  if (site.index?.error) flags.push(`Index check error: ${site.index.error}`)
  if (site.index && site.index.foreign > 0) flags.push(`${site.index.foreign} sitemap address(es) point at another domain.`)
  if (site.home && site.home.state !== 'indexed' && site.home.state !== 'unchecked') flags.push(`Home page: ${site.home.text}`)

  const next: string[] = []
  const topMoney = striking.filter((p) => MONEY_KINDS.has(p.kind)).slice(0, 3)
  if (topMoney.length) {
    next.push(
      `Rewrite the title, description and H1 of ${topMoney.map((p) => `${p.path} (“${p.queries[0]?.query}”, position ${p.position})`).join(', ')} around the searches they already show for.`,
    )
  }
  if (moneyNotIndexed) {
    const list = fixes.filter((f) => MONEY_KINDS.has(f.kind)).slice(0, 4).map((f) => f.path)
    next.push(`Get ${moneyNotIndexed} service/city page(s) indexed — ${list.join(', ')}${moneyNotIndexed > list.length ? ', …' : ''}: link them from indexed pages and give each unique local content.`)
  }
  if (gaps.length) next.push(`Fix the search snippet of ${gaps.slice(0, 3).map((g) => g.path).join(', ')}: on page one but earning under half the expected clicks.`)
  if (stale) next.push(days === null ? 'No SEO work has been logged for this client.' : `No SEO work logged in ${days} days.`)
  const othersNotIndexed = fixes.length - moneyNotIndexed
  if (next.length < 3 && othersNotIndexed) next.push(`${othersNotIndexed} other page(s) aren’t indexed yet (blog, gallery, FAQ…).`)

  const extra = striking.reduce((n, p) => n + p.extraClicks, 0) + gaps.reduce((n, g) => n + g.extraClicks, 0)
  return {
    siteId: site.siteId,
    name: site.name,
    repo: site.repo,
    liveUrl: site.liveUrl,
    billing: site.billing?.state ?? null,
    impressions: site.search?.totals.impressions ?? 0,
    clicks: site.search?.totals.clicks ?? 0,
    extraClicks: round1(extra),
    striking,
    ctrGaps: gaps,
    indexFixes: fixes,
    moneyPagesNotIndexed: moneyNotIndexed,
    daysSinceWork: days,
    stale,
    flags,
    next: next.slice(0, 3),
  }
}

/** A client we're no longer working for: churned or canceled in the Hub, archived, or canceled billing. */
export function isInactive(site: Pick<PortfolioSite, 'client' | 'billing'>): boolean {
  if (site.client?.archived) return true
  if (site.client && /churn|cancel/i.test(site.client.lifecycle)) return true
  return site.billing?.state === 'canceled'
}

export type NextTierReport = {
  asOf: string
  sites: SiteNextTier[]
  /** Search Console properties linked to more than one site — their numbers can't be trusted until fixed. */
  sharedProperties: { property: string; sites: string[] }[]
  skippedInactive: number
}

/**
 * Every active site's next-tier list, biggest opportunity first. A site
 * flagged as sharing its Search Console property sorts last: its numbers
 * may be another site's.
 */
export function portfolioNextTier(sites: PortfolioSite[], now: Date, opts: { includeInactive?: boolean } = {}): NextTierReport {
  const byProperty = new Map<string, PortfolioSite[]>()
  for (const s of sites) {
    if (!s.gscProperty) continue
    const key = s.gscProperty.replace(/\/+$/, '').toLowerCase()
    byProperty.set(key, [...(byProperty.get(key) ?? []), s])
  }
  const shared = [...byProperty.values()].filter((list) => list.length > 1)
  const sharedWith = new Map<string, string[]>()
  for (const list of shared) for (const s of list) sharedWith.set(s.siteId, list.filter((o) => o.siteId !== s.siteId).map((o) => o.name))

  const kept = opts.includeInactive ? sites : sites.filter((s) => !isInactive(s))
  const report = kept.map((s) => siteNextTier(s, now, { sharedWith: sharedWith.get(s.siteId) }))
  report.sort((a, b) => {
    const fa = sharedWith.has(a.siteId) ? 1 : 0
    const fb = sharedWith.has(b.siteId) ? 1 : 0
    return fa - fb || b.extraClicks - a.extraClicks || b.moneyPagesNotIndexed - a.moneyPagesNotIndexed || b.impressions - a.impressions
  })
  return {
    asOf: now.toISOString(),
    sites: report,
    sharedProperties: shared.map((list) => ({ property: list[0].gscProperty!, sites: list.map((s) => s.name) })),
    skippedInactive: sites.length - kept.length,
  }
}

/** The report as plain text, for chat and the terminal. */
export function nextTierText(report: NextTierReport, opts: { limit?: number } = {}): string {
  const lines: string[] = [`SEO next tier — ${report.asOf.slice(0, 10)} (${report.sites.length} sites${report.skippedInactive ? `, ${report.skippedInactive} inactive skipped` : ''})`]
  for (const p of report.sharedProperties) lines.push(`! Shared Search Console property ${p.property}: ${p.sites.join(', ')}`)
  for (const s of report.sites.slice(0, opts.limit ?? report.sites.length)) {
    lines.push(
      '',
      `## ${s.name}${s.repo ? ` (${s.repo})` : ''} — ${s.impressions} impressions, ${s.clicks} clicks, ~${s.extraClicks} more clicks/month on the table${s.stale ? `, STALE (${s.daysSinceWork ?? 'never'} days)` : ''}`,
    )
    for (const f of s.flags) lines.push(`  ! ${f}`)
    for (const n of s.next) lines.push(`  - ${n}`)
    for (const p of s.striking.slice(0, 5)) {
      lines.push(`  striking ${p.path} [${p.kind}] pos ${p.position}, ${p.impressions} impr, +${p.extraClicks}: ${p.queries.map((q) => `“${q.query}” ${q.position}`).join('; ')}`)
    }
    for (const g of s.ctrGaps) lines.push(`  ctr ${g.path} pos ${g.position}, ${g.impressions} impr, ${g.clicks} clicks (expected ~${Math.round(g.expectedCtr * g.impressions)})`)
    for (const f of s.indexFixes.slice(0, 6)) lines.push(`  index ${f.path} [${f.kind}] ${f.coverage}`)
  }
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// For the weekly plan
// ---------------------------------------------------------------------------

/**
 * Dossier lines for the weekly plan: which existing pages to retitle first,
 * from the run's own Search Console snapshot. Empty when there's nothing.
 */
export function plannerLines(gsc: { striking: GscRow[]; topPages: GscRow[] } | null | undefined): string[] {
  if (!gsc) return []
  const pages = strikingPages(pairsFromRows(gsc.striking), { minImpressions: 1, limit: 8, queriesPerPage: 4 })
  const gaps = ctrGapsFromPageRows(gsc.topPages, { minImpressions: 20, limit: 5 })
  const lines: string[] = []
  if (pages.length) {
    lines.push('', '## Existing pages to retitle first (striking distance, grouped by page; money pages weighted up)')
    for (const p of pages) {
      lines.push(
        `- ${p.path} [${p.kind}] — avg position ${p.position}, ${p.impressions} impressions, ~${p.extraClicks} more clicks/28 days if it reached the top of its band. Searches: ${p.queries.map((q) => `"${q.query}" (pos ${q.position}, ${q.impressions}i)`).join('; ')}`,
      )
    }
  }
  if (gaps.length) {
    lines.push('', '## Pages on page one that people see but don’t click (the title/description is the problem)')
    for (const g of gaps) {
      lines.push(`- ${g.path} [${g.kind}] — position ${g.position}, ${g.impressions} impressions, ${g.clicks} clicks; its position should earn ~${Math.round(g.expectedCtr * g.impressions)}.`)
    }
  }
  return lines
}
