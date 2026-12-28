import { prisma } from '@/lib/prisma'
import { clientSubscriptionsView } from '@/lib/stripe-billing'
import type { BillingState } from '@/lib/stripe-billing-plan'
import { SeoInputError } from './actions'
import { readHome, type HomeReading } from './google-verdict'
import { gscConfigured, gscInspectUrl, gscSnapshot } from './gsc'
import { lastGscHealth } from './gsc-health'

/**
 * All sites at a glance (/seo/all and GET /api/seo/portfolio): every site with the client's
 * billing, its last 28 days on Google, how many of its sitemap pages Google has indexed, and
 * when SEO work last landed for the client.
 *
 * Google's numbers come from on-demand sweeps (POST /api/seo/portfolio) and are kept in one
 * AppSetting row per site, so the page — and SEO work done in chat — reads every site in one
 * request instead of asking Google 70 times. Nothing here runs on a schedule, and nothing
 * writes anywhere but those rows: Google, Stripe and the sites are only read.
 */

const SEARCH_KEY = (siteId: string) => `seo.portfolio.search.${siteId}`
const INDEX_KEY = (siteId: string) => `seo.portfolio.index.${siteId}`
const SWEEP_KEY = 'seo.portfolio.sweep'
const KEY_PREFIX = 'seo.portfolio.'

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Query×page pairs kept per site, most impressions first. */
const MAX_PAIRS = 2_000
/** Sitemap URLs inspected per site per sweep: Google allows ~2,000 inspections a day per property. */
const MAX_INSPECT = 250
/** A page Google has indexed is asked about again after a week; any page, not within a day. */
const RECHECK_INDEXED_MS = 7 * DAY
const RECHECK_ANY_MS = 20 * HOUR
/** A sweep that never finished (the Hub restarted mid-way) stops blocking a new one after this. */
const STALE_SWEEP_MS = 3 * HOUR
const SEARCH_PARALLEL = 3
const INDEX_SITES_PARALLEL = 2
const INDEX_URLS_PARALLEL = 2

export type PortfolioPair = [query: string, page: string, clicks: number, impressions: number, position: number]

export type PortfolioPage = {
  /** Path on the site's own host. */
  path: string
  /** PASS (indexed), NEUTRAL (excluded), FAIL, or VERDICT_UNSPECIFIED. */
  verdict: string
  /** Google's words: "Submitted and indexed", "Discovered - currently not indexed", … */
  coverage: string | null
  crawledAt: string | null
  googleCanonical: string | null
  inspectedAt: string
}

type Totals = { clicks: number; impressions: number; ctr: number; position: number }

type StoredSearch = {
  checkedAt: string
  property: string
  range: { start: string; end: string }
  totals: Totals
  prior: Totals
  /** Pages on the site's own host are paths; anything else stays a full URL. */
  pairs: PortfolioPair[]
  truncated: boolean
  error: string | null
}

type StoredIndex = {
  checkedAt: string
  sitemapUrl: string
  /** Sitemap URLs on another host (a template's leftover domain, say): Google ignores those. */
  foreign: string[]
  pages: PortfolioPage[]
  error: string | null
}

export type SweepKind = 'search' | 'index'

export type SweepState = {
  kind: SweepKind
  startedAt: string
  finishedAt: string | null
  total: number
  done: number
  current: string | null
  errors: string[]
}

export type PortfolioSite = {
  siteId: string
  name: string
  liveUrl: string | null
  host: string | null
  gscProperty: string | null
  repo: string | null
  client: { id: string; name: string; lifecycle: string; archived: boolean } | null
  billing: { state: BillingState; status: string | null; cancelAtPeriodEnd: boolean; trialEnd: string | null; periodEnd: string | null } | null
  search: {
    checkedAt: string
    range: { start: string; end: string }
    totals: Totals
    prior: Totals
    /** Distinct queries with an impression. */
    queries: number
    /** Query×page pairs at average position 4–20 with 3+ impressions: the nearest wins. */
    striking: number
    error: string | null
  } | null
  index: {
    checkedAt: string
    listed: number
    foreign: number
    inspected: number
    indexed: number
    notIndexed: number
    /** Google's coverage wording → pages, for pages not indexed. */
    coverage: Record<string, number>
    error: string | null
  } | null
  home: { state: HomeReading['state']; text: string } | null
  lastWorkAt: string | null
  /** With ?full=1 or ?site=. */
  pairs?: PortfolioPair[]
  pages?: PortfolioPage[]
  foreignUrls?: string[]
}

export type PortfolioResponse = {
  asOf: string
  billingError: string | null
  sweep: SweepState | null
  sites: PortfolioSite[]
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

export async function portfolio(o: { full?: boolean; siteId?: string | null } = {}): Promise<PortfolioResponse> {
  const sites = await prisma.seoSite.findMany({
    where: { archivedAt: null, ...(o.siteId ? { id: o.siteId } : {}) },
    select: {
      id: true, name: true, liveUrl: true, gscProperty: true, repoFullName: true,
      client: { select: { id: true, name: true, lifecycle: true, archivedAt: true } },
    },
    orderBy: { name: 'asc' },
  })
  const clientIds = sites.map((s) => s.client?.id).filter((id): id is string => !!id)
  const [stored, billing, health, work] = await Promise.all([
    prisma.appSetting.findMany({ where: { key: { startsWith: KEY_PREFIX } } }),
    clientSubscriptionsView().then(
      (v) => ({ byClient: v.byClient, error: v.error }),
      (err: unknown) => ({ byClient: {} as Awaited<ReturnType<typeof clientSubscriptionsView>>['byClient'], error: err instanceof Error ? err.message : String(err) }),
    ),
    lastGscHealth(),
    clientIds.length
      ? prisma.serviceLedgerEntry.groupBy({ by: ['clientId'], where: { kind: 'seo', clientId: { in: clientIds } }, _max: { occurredAt: true } })
      : Promise.resolve([] as { clientId: string; _max: { occurredAt: Date | null } }[]),
  ])
  const byKey = new Map(stored.map((r) => [r.key, r.value]))
  const homes = new Map((health?.sites ?? []).map((s) => [s.siteId, s.home]))
  const lastWork = new Map(work.map((w) => [w.clientId, w._max.occurredAt?.toISOString() ?? null]))

  return {
    asOf: new Date().toISOString(),
    billingError: billing.error,
    sweep: parse<SweepState>(byKey.get(SWEEP_KEY)),
    sites: sites.map((s): PortfolioSite => {
      const search = parse<StoredSearch>(byKey.get(SEARCH_KEY(s.id)))
      const index = parse<StoredIndex>(byKey.get(INDEX_KEY(s.id)))
      const b = s.client ? billing.byClient[s.client.id] : undefined
      const sub = b?.subscription ?? null
      const home = homes.has(s.id) ? readHome(homes.get(s.id)) : null
      const notIndexed = (index?.pages ?? []).filter((p) => p.verdict !== 'PASS')
      const coverage: Record<string, number> = {}
      for (const p of notIndexed) coverage[p.coverage ?? p.verdict] = (coverage[p.coverage ?? p.verdict] ?? 0) + 1
      const full = o.full || !!o.siteId
      return {
        siteId: s.id,
        name: s.name,
        liveUrl: s.liveUrl,
        host: hostOf(s.liveUrl),
        gscProperty: s.gscProperty,
        repo: s.repoFullName,
        client: s.client ? { id: s.client.id, name: s.client.name, lifecycle: s.client.lifecycle, archived: !!s.client.archivedAt } : null,
        billing: b
          ? { state: b.state, status: sub?.status ?? null, cancelAtPeriodEnd: !!sub?.cancelAtPeriodEnd, trialEnd: sub?.trialEnd ?? null, periodEnd: sub?.periodEnd ?? null }
          : null,
        search: search
          ? {
              checkedAt: search.checkedAt,
              range: search.range,
              totals: search.totals,
              prior: search.prior,
              queries: new Set(search.pairs.map((p) => p[0])).size,
              striking: search.pairs.filter((p) => p[4] >= 4 && p[4] <= 20 && p[3] >= 3).length,
              error: search.error,
            }
          : null,
        index: index
          ? {
              checkedAt: index.checkedAt,
              listed: index.pages.length,
              foreign: index.foreign.length,
              inspected: index.pages.filter((p) => p.verdict !== 'VERDICT_UNSPECIFIED').length,
              indexed: index.pages.filter((p) => p.verdict === 'PASS').length,
              notIndexed: notIndexed.length,
              coverage,
              error: index.error,
            }
          : null,
        home: home ? { state: home.state, text: home.text } : null,
        lastWorkAt: s.client ? (lastWork.get(s.client.id) ?? null) : null,
        ...(full ? { pairs: search?.pairs ?? [], pages: index?.pages ?? [], foreignUrls: index?.foreign ?? [] } : {}),
      }
    }),
  }
}

/**
 * One site's stored Google numbers from the last sweeps, without the billing
 * and health reads portfolio() does: the last 28 days vs the 28 before, and
 * how many pages its sitemap lists. Win-back quotes these to the client.
 */
export async function storedSiteNumbers(siteId: string): Promise<{ search: { checkedAt: string; range: { start: string; end: string }; totals: Totals; prior: Totals } | null; sitemapPages: number | null }> {
  const [search, index] = await Promise.all([readValue(SEARCH_KEY(siteId)), readValue(INDEX_KEY(siteId))])
  const s = parse<StoredSearch>(search)
  const i = parse<StoredIndex>(index)
  return {
    search: s && !s.error ? { checkedAt: s.checkedAt, range: s.range, totals: s.totals, prior: s.prior } : null,
    sitemapPages: i && !i.error && i.pages.length ? i.pages.length : null,
  }
}

/** One site's stored Google numbers with its searches, for a client's own report (src/lib/renewals/report.ts). */
export async function storedSiteDetail(siteId: string): Promise<{ search: Pick<StoredSearch, 'checkedAt' | 'range' | 'totals' | 'prior' | 'pairs'> | null; index: { checkedAt: string; total: number; indexed: number } | null }> {
  const [search, index] = await Promise.all([readValue(SEARCH_KEY(siteId)), readValue(INDEX_KEY(siteId))])
  const s = parse<StoredSearch>(search)
  const i = parse<StoredIndex>(index)
  return {
    search: s && !s.error ? { checkedAt: s.checkedAt, range: s.range, totals: s.totals, prior: s.prior, pairs: s.pairs ?? [] } : null,
    index: i && !i.error && i.pages.length ? { checkedAt: i.checkedAt, total: i.pages.length, indexed: i.pages.filter((p) => p.verdict === 'PASS').length } : null,
  }
}

// ---------------------------------------------------------------------------
// Sweeps
// ---------------------------------------------------------------------------

let running: Promise<void> | null = null

export async function sweepState(): Promise<SweepState | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: SWEEP_KEY } }).catch(() => null)
  return parse<SweepState>(row?.value)
}

/**
 * Start reading Google for every connected site (or the given ones) in the background, and
 * return at once. 'search' = the last 28 days of queries and pages; 'index' = URL Inspection
 * of each sitemap page (pages indexed in the last week, and anything asked about in the last
 * day, are skipped unless `force`). One sweep at a time.
 */
export async function startSweep(kind: SweepKind, o: { siteIds?: string[]; force?: boolean } = {}): Promise<SweepState> {
  const last = await sweepState()
  if (running || (last && !last.finishedAt && Date.now() - Date.parse(last.startedAt) < STALE_SWEEP_MS)) {
    throw new SeoInputError('A sweep is already running — wait for it to finish.', 409)
  }
  if (!(await gscConfigured()).ok) throw new SeoInputError('Search Console isn’t connected — SEO → Setup → Connect Search Console.', 409)
  const sites = await prisma.seoSite.findMany({
    where: { archivedAt: null, gscProperty: { not: null }, ...(o.siteIds?.length ? { id: { in: o.siteIds } } : {}) },
    select: { id: true, name: true, gscProperty: true, liveUrl: true },
    orderBy: { name: 'asc' },
  })
  const state: SweepState = { kind, startedAt: new Date().toISOString(), finishedAt: null, total: sites.length, done: 0, current: null, errors: [] }
  await saveJson(SWEEP_KEY, state)
  const targets = sites.filter((s): s is typeof s & { gscProperty: string } => !!s.gscProperty)
  running = (kind === 'search' ? sweepSearch(targets, state) : sweepIndex(targets, state, !!o.force))
    .catch((err) => {
      state.errors.push(`Sweep stopped: ${message(err)}`)
    })
    .finally(async () => {
      state.finishedAt = new Date().toISOString()
      state.current = null
      await saveJson(SWEEP_KEY, state).catch(() => undefined)
      running = null
    })
  return state
}

type Target = { id: string; name: string; gscProperty: string; liveUrl: string | null }

/** One site's turn in a sweep: its error is noted and the sweep moves on to the next site. */
async function perSite(state: SweepState, s: Target, fn: () => Promise<void>): Promise<void> {
  state.current = s.name
  try {
    await fn()
  } catch (err) {
    state.errors.push(`${s.name}: ${message(err)}`)
  } finally {
    await bump(state)
  }
}

async function sweepSearch(sites: Target[], state: SweepState): Promise<void> {
  const now = new Date()
  await inParallel(sites, SEARCH_PARALLEL, (s) =>
    perSite(state, s, async () => {
      const ownHost = bareHost(s.liveUrl)
      try {
        const snap = await gscSnapshot(s.gscProperty, now)
        const rows = snap.pairs.filter((r) => r.query && r.page).sort((a, b) => b.impressions - a.impressions)
        const stored: StoredSearch = {
          checkedAt: new Date().toISOString(),
          property: s.gscProperty,
          range: snap.range,
          totals: snap.totals,
          prior: snap.prior,
          pairs: rows.slice(0, MAX_PAIRS).map((r) => [r.query as string, shortPage(r.page as string, ownHost), r.clicks, r.impressions, r.position]),
          truncated: rows.length > MAX_PAIRS,
          error: null,
        }
        await saveJson(SEARCH_KEY(s.id), stored)
      } catch (err) {
        // Keep the last good read, marked with what went wrong this time.
        const prev = parse<StoredSearch>(await readValue(SEARCH_KEY(s.id)))
        if (prev) await saveJson(SEARCH_KEY(s.id), { ...prev, error: message(err) })
        throw err
      }
    }),
  )
}

async function sweepIndex(sites: Target[], state: SweepState, force: boolean): Promise<void> {
  await inParallel(sites, INDEX_SITES_PARALLEL, (s) =>
    perSite(state, s, async () => {
      const origin = originOf(s.liveUrl)
      if (!origin) return
      const prev = parse<StoredIndex>(await readValue(INDEX_KEY(s.id)))
      const sitemapUrl = `${origin}/sitemap.xml`
      let urls: string[]
      try {
        urls = await sitemapUrls(sitemapUrl)
      } catch (err) {
        await saveJson(INDEX_KEY(s.id), { ...(prev ?? { pages: [], foreign: [] }), checkedAt: new Date().toISOString(), sitemapUrl, error: `Couldn’t read ${sitemapUrl}: ${message(err)}` })
        throw new Error(`sitemap — ${message(err)}`)
      }
      const ownHost = bareHost(s.liveUrl)
      const own = urls.filter((u) => bareHost(u) === ownHost)
      const foreign = urls.filter((u) => bareHost(u) !== ownHost)
      const before = new Map((prev?.pages ?? []).map((p) => [p.path, p]))
      const now = Date.now()
      const due = own.filter((u) => {
        if (force) return true
        const p = before.get(pathOnly(u))
        if (!p) return true
        const age = now - Date.parse(p.inspectedAt)
        return age > RECHECK_ANY_MS && !(p.verdict === 'PASS' && age < RECHECK_INDEXED_MS)
      })
      const fresh = new Map<string, PortfolioPage>()
      const stop: { reason: string | null } = { reason: null }
      await inParallel(due.slice(0, MAX_INSPECT), INDEX_URLS_PARALLEL, async (u) => {
        if (stop.reason) return
        try {
          const r = await gscInspectUrl(s.gscProperty, u)
          fresh.set(pathOnly(u), {
            path: pathOnly(u),
            verdict: r.verdict,
            coverage: r.coverageState,
            crawledAt: r.lastCrawlTime,
            googleCanonical: r.googleCanonical,
            inspectedAt: new Date().toISOString(),
          })
        } catch (err) {
          // Quota or permission trouble: stop asking about this site, keep what came back.
          stop.reason = message(err)
        }
      })
      const pages = own.map(pathOnly).map((path) => fresh.get(path) ?? before.get(path) ?? {
        path, verdict: 'VERDICT_UNSPECIFIED', coverage: null, crawledAt: null, googleCanonical: null, inspectedAt: new Date(0).toISOString(),
      })
      await saveJson(INDEX_KEY(s.id), { checkedAt: new Date().toISOString(), sitemapUrl, foreign, pages, error: stop.reason })
      if (stop.reason) throw new Error(`inspection stopped — ${stop.reason}`)
    }),
  )
}

/** <loc> URLs of a sitemap, following a sitemap index one level down. */
async function sitemapUrls(url: string): Promise<string[]> {
  const xml = await fetchText(url)
  const locs = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeXml(m[1]))
  if (!/<sitemapindex/i.test(xml)) return [...new Set(locs)]
  const children = await Promise.all(locs.slice(0, 10).map((u) => fetchText(u).catch(() => '')))
  return [...new Set(children.flatMap((x) => [...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => decodeXml(m[1]))))]
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20_000), headers: { 'user-agent': 'GenisysHub-SEO/1.0' } })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.text()
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function bump(state: SweepState): Promise<void> {
  state.done++
  await saveJson(SWEEP_KEY, state).catch(() => undefined)
}

async function readValue(key: string): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { key } }).catch(() => null)
  return row?.value ?? null
}

async function saveJson(key: string, value: unknown): Promise<void> {
  const v = JSON.stringify(value)
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: v }, update: { value: v } })
}

function parse<T>(value: string | null | undefined): T | null {
  if (!value) return null
  try {
    return JSON.parse(value) as T
  } catch {
    return null
  }
}

async function inParallel<T>(items: T[], limit: number, fn: (item: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) await fn(items[next++])
    }),
  )
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

function hostOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return null
  }
}

/** Host without www, so www and bare spellings of one domain compare equal. */
function bareHost(url: string | null | undefined): string | null {
  const h = hostOf(url)
  return h ? h.replace(/^www\./, '') : null
}

function originOf(url: string | null | undefined): string | null {
  if (!url) return null
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

function pathOnly(url: string): string {
  try {
    const p = new URL(url).pathname.replace(/\/+$/, '')
    return p || '/'
  } catch {
    return url
  }
}

function shortPage(url: string, ownHost: string | null): string {
  return ownHost && bareHost(url) === ownHost ? pathOnly(url) : url
}

function decodeXml(s: string): string {
  return s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
}
