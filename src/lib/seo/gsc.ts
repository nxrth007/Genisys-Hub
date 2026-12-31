import { createSign } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { getGoogleAccessToken } from '@/lib/drive'
import type { GscRow, GscSummary, PageTrend } from './types'
import { getSecret } from './secrets'
import { ctrBucket, GENERIC_CTR, SMALL_SITE_IMPRESSIONS, strikingFloor } from './next-tier'

/**
 * Google Search Console.
 *
 * Two ways in, the first preferred:
 *  - A person's Google account, connected once from SEO → Setup (the Hub's
 *    own Google sign-in, with the Search Console and Site Verification
 *    scopes added). The Hub then verifies each client site with Google
 *    itself, so the properties sit in that person's Search Console.
 *  - A service account JSON key in the Vault, added by hand as a user on
 *    each property. Tokens are minted with a self-signed JWT over
 *    node:crypto and kept for ~50 minutes.
 *
 * Performance data is final ~2–3 days behind and in Pacific time, so the
 * 28-day window ends three days before "today" in Los Angeles.
 */

const SA_SCOPE = 'https://www.googleapis.com/auth/webmasters https://www.googleapis.com/auth/siteverification'
/** What "Connect Search Console" asks Google for, on top of the Hub's Drive scopes. */
export const GSC_OAUTH_SCOPES = ['https://www.googleapis.com/auth/webmasters', 'https://www.googleapis.com/auth/siteverification']
/** The OAuth `state` that tells the shared Google callback this sign-in was for Search Console. */
export const GSC_OAUTH_STATE = 'seo-gsc'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const API = 'https://www.googleapis.com/webmasters/v3'
const VERIFY_API = 'https://www.googleapis.com/siteVerification/v1'
const TIMEOUT_MS = 30_000
const TOKEN_TTL_MS = 50 * 60_000
const PAGE_ROWS = 25_000
const MAX_PAIR_ROWS = 50_000
/** AppSetting: the Google account connected for Search Console. */
const ACCOUNT_KEY = 'seo.gsc.account'

export class GscError extends Error {
  status: number | null
  /** Google says an API is switched off for the Hub's Cloud project; this is where to switch it on. */
  enableUrl: string | null
  constructor(message: string, status: number | null, enableUrl: string | null = null) {
    super(message)
    this.name = 'GscError'
    this.status = status
    this.enableUrl = enableUrl
  }
}

type ServiceAccount = { email: string; privateKey: string }

async function serviceAccount(): Promise<ServiceAccount | null> {
  const raw = await getSecret('gscServiceAccount')
  if (!raw) return null
  try {
    const j = JSON.parse(raw) as { client_email?: unknown; private_key?: unknown }
    if (typeof j.client_email !== 'string' || typeof j.private_key !== 'string') return null
    // Keys pasted through an env var or a textarea sometimes keep "\n" as two characters.
    return { email: j.client_email.trim(), privateKey: j.private_key.replace(/\\n/g, '\n') }
  } catch {
    return null
  }
}

let cachedToken: { email: string; token: string; expiresAt: number } | null = null

async function serviceAccountToken(sa: ServiceAccount): Promise<string> {
  if (cachedToken && cachedToken.email === sa.email && Date.now() < cachedToken.expiresAt) return cachedToken.token

  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url')
  const iat = Math.floor(Date.now() / 1000)
  const unsigned = `${b64({ alg: 'RS256', typ: 'JWT' })}.${b64({ iss: sa.email, scope: SA_SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 })}`
  let signature: string
  try {
    signature = createSign('RSA-SHA256').update(unsigned).sign(sa.privateKey, 'base64url')
  } catch {
    throw new GscError("The Search Console service account's private key couldn't be read — re-paste the whole JSON key into the Vault.", null)
  }

  let res: Response
  try {
    res = await fetch(TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${unsigned}.${signature}` }),
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch (err) {
    throw new GscError(`Google sign-in failed: ${err instanceof Error ? err.message : String(err)}`, null)
  }
  const body = (await res.json().catch(() => ({}))) as { access_token?: unknown; expires_in?: unknown; error?: unknown; error_description?: unknown }
  if (!res.ok || typeof body.access_token !== 'string') {
    const why = typeof body.error_description === 'string' ? body.error_description : typeof body.error === 'string' ? body.error : `HTTP ${res.status}`
    throw new GscError(`Google rejected the service account (${why}). Check the key hasn't been deleted in Cloud Console.`, res.status)
  }
  const ttl = typeof body.expires_in === 'number' ? Math.min(TOKEN_TTL_MS, (body.expires_in - 300) * 1000) : TOKEN_TTL_MS
  cachedToken = { email: sa.email, token: body.access_token, expiresAt: Date.now() + Math.max(60_000, ttl) }
  return body.access_token
}

/** The Google account connected for Search Console, if any. */
export async function gscConnectedAccount(): Promise<string | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: ACCOUNT_KEY } }).catch(() => null)
  return row?.value?.trim() || null
}

export async function setGscConnectedAccount(email: string | null): Promise<void> {
  if (!email) {
    await prisma.appSetting.deleteMany({ where: { key: ACCOUNT_KEY } })
    return
  }
  await prisma.appSetting.upsert({ where: { key: ACCOUNT_KEY }, create: { key: ACCOUNT_KEY, value: email }, update: { value: email } })
}

type Auth = { kind: 'oauth' | 'serviceAccount'; email: string; token: (fresh?: boolean) => Promise<string> }

async function gscAuth(): Promise<Auth | null> {
  const email = await gscConnectedAccount()
  if (email) {
    return {
      kind: 'oauth',
      email,
      token: async () => {
        try {
          return await getGoogleAccessToken(email)
        } catch (err) {
          throw new GscError(
            `Google wouldn’t refresh ${email}’s sign-in (${err instanceof Error ? err.message : String(err)}). Connect Search Console again from SEO → Setup.`,
            401,
          )
        }
      },
    }
  }
  const sa = await serviceAccount()
  if (!sa) return null
  return {
    kind: 'serviceAccount',
    email: sa.email,
    token: (fresh) => {
      if (fresh) cachedToken = null
      return serviceAccountToken(sa)
    },
  }
}

/** One Google API call with whichever sign-in is set up. */
async function googleCall<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const a = await gscAuth()
  if (!a) throw new GscError('Search Console isn’t connected — SEO → Setup → Connect Search Console.', null)

  for (let attempt = 0; ; attempt++) {
    const token = await a.token(attempt > 0)
    let res: Response
    try {
      res = await fetch(url, {
        method: init.method ?? 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        cache: 'no-store',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (err) {
      throw new GscError(`Google request failed: ${err instanceof Error ? err.message : String(err)}`, null)
    }
    // A token revoked early (key rotated) — mint a fresh one once.
    if (res.status === 401 && attempt === 0 && a.kind === 'serviceAccount') continue
    const text = await res.text()
    if (!res.ok) {
      let message = text.slice(0, 300)
      let enableUrl: string | null = null
      try {
        const j = JSON.parse(text) as { error?: { message?: unknown; details?: { reason?: string; metadata?: { activationUrl?: string } }[] } }
        if (typeof j.error?.message === 'string') message = j.error.message
        const disabled = j.error?.details?.find((d) => d.reason === 'SERVICE_DISABLED' || d.reason === 'accessNotConfigured')
        enableUrl = disabled?.metadata?.activationUrl ?? message.match(/https:\/\/console\.(?:developers|cloud)\.google\.com\/\S+/)?.[0]?.replace(/[.)]+$/, '') ?? null
      } catch {
        /* keep the raw text */
      }
      if (enableUrl) {
        throw new GscError(`An API the Hub needs is switched off in Google Cloud. Switch it on here, then wait a minute: ${enableUrl}`, res.status, enableUrl)
      }
      if (res.status === 401 && a.kind === 'oauth') {
        message += ` — connect Search Console again from SEO → Setup.`
      } else if (res.status === 403 && /insufficient.*scope|scope/i.test(message) && a.kind === 'oauth') {
        message += ` — connect Search Console again and tick both Search Console boxes on Google’s screen.`
      } else if (res.status === 403 && url.startsWith(API)) {
        message += a.kind === 'serviceAccount' ? ` — add ${a.email} as a user on this Search Console property.` : ` — ${a.email} has no access to this property.`
      }
      throw new GscError(`Google HTTP ${res.status}: ${message}`, res.status)
    }
    return (text ? JSON.parse(text) : {}) as T
  }
}

function gsc<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  return googleCall<T>(`${API}${path}`, init)
}

/** Is Search Console set up, and does Google accept the sign-in? Never throws. */
export async function gscConfigured(): Promise<{ ok: boolean; serviceAccountEmail: string | null; account: string | null; error: string | null }> {
  try {
    const a = await gscAuth()
    if (!a) return { ok: false, serviceAccountEmail: null, account: null, error: null }
    const ids = a.kind === 'oauth' ? { serviceAccountEmail: null, account: a.email } : { serviceAccountEmail: a.email, account: null }
    try {
      await a.token()
      return { ok: true, ...ids, error: null }
    } catch (err) {
      return { ok: false, ...ids, error: err instanceof Error ? err.message : String(err) }
    }
  } catch {
    return { ok: false, serviceAccountEmail: null, account: null, error: null }
  }
}

/** Add a property to the connected account's Search Console (it must already be verified for that account). */
export async function gscAddSite(property: string): Promise<void> {
  await gsc(`/sites/${encodeURIComponent(property)}`, { method: 'PUT' })
}

/** The file Google wants served at the site's root to prove ownership: its name, which is also what goes inside it. */
export async function siteVerificationFileToken(siteUrl: string): Promise<string> {
  const r = await googleCall<{ token?: unknown }>(`${VERIFY_API}/token`, {
    method: 'POST',
    body: { site: { type: 'SITE', identifier: siteUrl }, verificationMethod: 'FILE' },
  })
  const token = typeof r.token === 'string' ? r.token.trim() : ''
  if (!/^google[0-9a-z]+\.html$/i.test(token)) throw new GscError(`Google returned an unexpected verification file name: "${token.slice(0, 80)}".`, null)
  return token
}

/** Ask Google to check the file now. Returns the verified resource's id and its owners. */
export async function siteVerificationVerify(siteUrl: string): Promise<{ id: string; owners: string[] }> {
  const r = await googleCall<{ id?: unknown; owners?: unknown }>(`${VERIFY_API}/webResource?verificationMethod=FILE`, {
    method: 'POST',
    body: { site: { type: 'SITE', identifier: siteUrl } },
  })
  return {
    id: typeof r.id === 'string' ? r.id : encodeURIComponent(siteUrl),
    owners: Array.isArray(r.owners) ? r.owners.filter((o): o is string => typeof o === 'string') : [],
  }
}

/** Make more people verified owners of a site the Hub verified (they see it in their own Search Console). */
export async function siteVerificationAddOwners(siteUrl: string, resource: { id: string; owners: string[] }, emails: string[]): Promise<string[]> {
  const owners = [...new Set([...resource.owners, ...emails].map((e) => e.toLowerCase()))]
  if (owners.length === resource.owners.length) return resource.owners
  const r = await googleCall<{ owners?: unknown }>(`${VERIFY_API}/webResource/${encodeURIComponent(resource.id)}`, {
    method: 'PUT',
    body: { site: { type: 'SITE', identifier: siteUrl }, owners },
  })
  return Array.isArray(r.owners) ? r.owners.filter((o): o is string => typeof o === 'string') : owners
}

/** Properties the connected account (or service account) can see. */
export async function gscListSites(): Promise<{ siteUrl: string; permissionLevel: string }[]> {
  const r = await gsc<{ siteEntry?: { siteUrl?: unknown; permissionLevel?: unknown }[] }>('/sites')
  return (r.siteEntry ?? [])
    .filter((e): e is { siteUrl: string; permissionLevel: unknown } => typeof e.siteUrl === 'string')
    .map((e) => ({ siteUrl: e.siteUrl, permissionLevel: typeof e.permissionLevel === 'string' ? e.permissionLevel : 'unknown' }))
    .sort((a, b) => a.siteUrl.localeCompare(b.siteUrl))
}

/** Which Google permissions the Search Console sign-in actually carries (null when Google won't say). */
export async function gscGrantedScopes(): Promise<{ kind: 'oauth' | 'serviceAccount'; email: string; scopes: string[] | null } | null> {
  const a = await gscAuth()
  if (!a) return null
  const token = await a.token()
  try {
    const res = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`, {
      cache: 'no-store',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    const body = (await res.json().catch(() => ({}))) as { scope?: unknown }
    return { kind: a.kind, email: a.email, scopes: typeof body.scope === 'string' ? body.scope.split(/\s+/).filter(Boolean) : null }
  } catch {
    return { kind: a.kind, email: a.email, scopes: null }
  }
}

export type GscSitemap = {
  path: string
  lastSubmitted: string | null
  lastDownloaded: string | null
  isPending: boolean
  errors: number
  warnings: number
  submittedUrls: number | null
}

/** Sitemaps Google has for a property, and how reading them went. */
export async function gscListSitemaps(property: string): Promise<GscSitemap[]> {
  type Raw = {
    path?: unknown; lastSubmitted?: unknown; lastDownloaded?: unknown; isPending?: unknown
    errors?: unknown; warnings?: unknown; contents?: { submitted?: unknown }[]
  }
  const r = await gsc<{ sitemap?: Raw[] }>(`/sites/${encodeURIComponent(property)}/sitemaps`)
  const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^\d+$/.test(v) ? Number(v) : 0)
  const strOrNull = (v: unknown) => (typeof v === 'string' && v ? v : null)
  return (r.sitemap ?? [])
    .filter((s) => typeof s.path === 'string')
    .map((s) => ({
      path: s.path as string,
      lastSubmitted: strOrNull(s.lastSubmitted),
      lastDownloaded: strOrNull(s.lastDownloaded),
      isPending: s.isPending === true,
      errors: num(s.errors),
      warnings: num(s.warnings),
      submittedUrls: Array.isArray(s.contents) ? s.contents.reduce((n, c) => n + num(c.submitted), 0) : null,
    }))
}

export type GscInspection = {
  url: string
  /** PASS (on Google), NEUTRAL (excluded), FAIL (error), or VERDICT_UNSPECIFIED. */
  verdict: string
  /** Google's own words, e.g. "Submitted and indexed", "Discovered - currently not indexed". */
  coverageState: string | null
  lastCrawlTime: string | null
  googleCanonical: string | null
  userCanonical: string | null
}

/** Ask Google whether one URL is indexed (URL Inspection API; ~2,000 a day per property). */
export async function gscInspectUrl(property: string, url: string): Promise<GscInspection> {
  type Raw = {
    inspectionResult?: {
      indexStatusResult?: {
        verdict?: unknown; coverageState?: unknown; lastCrawlTime?: unknown; googleCanonical?: unknown; userCanonical?: unknown
      }
    }
  }
  const r = await googleCall<Raw>('https://searchconsole.googleapis.com/v1/urlInspection/index:inspect', {
    method: 'POST',
    body: { inspectionUrl: url, siteUrl: property, languageCode: 'en-US' },
  })
  const s = r.inspectionResult?.indexStatusResult ?? {}
  const strOrNull = (v: unknown) => (typeof v === 'string' && v ? v : null)
  return {
    url,
    verdict: strOrNull(s.verdict) ?? 'VERDICT_UNSPECIFIED',
    coverageState: strOrNull(s.coverageState),
    lastCrawlTime: strOrNull(s.lastCrawlTime),
    googleCanonical: strOrNull(s.googleCanonical),
    userCanonical: strOrNull(s.userCanonical),
  }
}

/** Clicks and impressions over the last 28 days of final data. */
export async function gscTotals(property: string, now: Date): Promise<GscSummary['totals']> {
  return totalsOf(await query(property, gscWindows(now).range, []))
}

/** Tell Google about the sitemap (needs Full or Owner on the property). */
export async function gscSubmitSitemap(property: string, sitemapUrl: string): Promise<void> {
  await gsc(`/sites/${encodeURIComponent(property)}/sitemaps/${encodeURIComponent(sitemapUrl)}`, { method: 'PUT' })
}

// ---------------------------------------------------------------------------
// Performance data
// ---------------------------------------------------------------------------

type Range = { start: string; end: string }
type ApiRow = { keys?: string[]; clicks?: number; impressions?: number; ctr?: number; position?: number }

function pacificDate(d: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d)
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

/** Calendar arithmetic on YYYY-MM-DD, in UTC so DST never shifts a day. */
function addDays(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

/** Last 28 days ending 3 days ago (Pacific), and the 28 days before that. */
export function gscWindows(now: Date): { range: Range; priorRange: Range } {
  const end = addDays(pacificDate(now), -3)
  const start = addDays(end, -27)
  const priorEnd = addDays(start, -1)
  return { range: { start, end }, priorRange: { start: addDays(priorEnd, -27), end: priorEnd } }
}

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits

function toRow(r: ApiRow, dims: string[]): GscRow {
  const key = (d: string) => {
    const i = dims.indexOf(d)
    return i === -1 ? null : (r.keys?.[i] ?? null)
  }
  return {
    query: key('query'),
    page: key('page'),
    clicks: r.clicks ?? 0,
    impressions: r.impressions ?? 0,
    ctr: round(r.ctr ?? 0, 4),
    position: round(r.position ?? 0, 1),
  }
}

async function query(property: string, range: Range, dims: string[], opts: { rowLimit?: number; startRow?: number; usOnly?: boolean } = {}): Promise<GscRow[]> {
  const r = await gsc<{ rows?: ApiRow[] }>(`/sites/${encodeURIComponent(property)}/searchAnalytics/query`, {
    method: 'POST',
    body: {
      startDate: range.start,
      endDate: range.end,
      dimensions: dims,
      type: 'web',
      dataState: 'final',
      rowLimit: opts.rowLimit ?? 1000,
      startRow: opts.startRow ?? 0,
      ...(opts.usOnly ? { dimensionFilterGroups: [{ groupType: 'and', filters: [{ dimension: 'country', operator: 'equals', expression: 'usa' }] }] } : {}),
    },
  })
  return (r.rows ?? []).map((row) => toRow(row, dims))
}

async function queryAllPairs(property: string, range: Range): Promise<GscRow[]> {
  const rows: GscRow[] = []
  for (let start = 0; start < MAX_PAIR_ROWS; start += PAGE_ROWS) {
    const page = await query(property, range, ['query', 'page'], { rowLimit: PAGE_ROWS, startRow: start, usOnly: true })
    rows.push(...page)
    if (page.length < PAGE_ROWS) break
  }
  return rows
}

function totalsOf(rows: GscRow[]): GscSummary['totals'] {
  const r = rows[0]
  return r ? { clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position } : { clicks: 0, impressions: 0, ctr: 0, position: 0 }
}

const byClicks = (a: GscRow, b: GscRow) => b.clicks - a.clicks || b.impressions - a.impressions || a.position - b.position

// ---------------------------------------------------------------------------
// Striking distance (playbook §6.5)
// ---------------------------------------------------------------------------

/**
 * Generic CTR by position (next-tier.ts) — only a fallback when the site has
 * too little data of its own in a bucket. UNVERIFIED industry-ish numbers,
 * which is why the site's own medians win whenever they exist.
 */
export { GENERIC_CTR }

const bucket = ctrBucket

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const mid = s.length >> 1
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** Nearest-rank percentile. */
function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0
  const s = [...xs].sort((a, b) => a - b)
  return s[Math.max(0, Math.ceil(p * s.length) - 1)]
}

/**
 * Expected CTR per position bucket: the site's own median where a bucket
 * has at least 5 query×page rows with 10+ impressions, else the generic curve.
 */
export function expectedCtr(rows: GscRow[]): (position: number) => number {
  const groups = new Map<string, number[]>()
  for (const r of rows) {
    if (r.impressions < 10) continue
    const b = bucket(r.position)
    if (b) groups.set(b, [...(groups.get(b) ?? []), r.ctr])
  }
  const site = new Map<string, number>()
  for (const [b, ctrs] of groups) if (ctrs.length >= 5) site.set(b, median(ctrs))
  return (position: number) => {
    const b = bucket(position)
    if (!b) return 0
    return site.get(b) ?? GENERIC_CTR[b]
  }
}

/**
 * Query×page pairs sitting at average position 4–20 with enough
 * impressions to matter (≥ max(floor, the site's p75 query impressions)),
 * ranked by the clicks they'd gain at the target position: 3 for page one,
 * 8 for page two. Pairs already beating the expected CTR there are dropped.
 */
export function strikingDistance(rows: GscRow[], opts: { minImpressions?: number; limit?: number } = {}): (GscRow & { opportunity: number })[] {
  const floor = opts.minImpressions ?? 20
  const perQuery = new Map<string, number>()
  for (const r of rows) if (r.query) perQuery.set(r.query, (perQuery.get(r.query) ?? 0) + r.impressions)
  const threshold = Math.max(floor, percentile([...perQuery.values()], 0.75))
  const exp = expectedCtr(rows)

  const out: (GscRow & { opportunity: number })[] = []
  for (const r of rows) {
    if (!r.query || !r.page) continue
    if (r.position < 3.5 || r.position >= 20.5) continue
    if (r.impressions < threshold) continue
    const target = r.position < 10.5 ? 3 : 8
    const opportunity = r.impressions * (exp(target) - r.ctr)
    if (opportunity <= 0) continue
    out.push({ ...r, opportunity: round(opportunity, 1) })
  }
  return out.sort((a, b) => b.opportunity - a.opportunity || b.impressions - a.impressions).slice(0, opts.limit ?? 30)
}

/** Each page's numbers this window next to the window before, biggest pages first (capped for storage). */
export function pageTrends(current: GscRow[], prior: GscRow[], limit = 150): PageTrend[] {
  const byPage = new Map<string, PageTrend>()
  const row = (page: string) =>
    byPage.get(page) ??
    byPage.set(page, { page, clicks: 0, priorClicks: 0, impressions: 0, priorImpressions: 0, position: 0, priorPosition: 0 }).get(page)!
  for (const r of current) {
    if (!r.page) continue
    Object.assign(row(r.page), { clicks: r.clicks, impressions: r.impressions, position: r.position })
  }
  for (const r of prior) {
    if (!r.page) continue
    Object.assign(row(r.page), { priorClicks: r.clicks, priorImpressions: r.impressions, priorPosition: r.position })
  }
  return [...byPage.values()]
    .sort((a, b) => Math.max(b.clicks, b.priorClicks) - Math.max(a.clicks, a.priorClicks) || b.priorImpressions - a.priorImpressions)
    .slice(0, limit)
}

/** Never throws — a failure comes back in `error` with empty data. */
export async function gscSummary(property: string, now: Date): Promise<GscSummary> {
  const { range, priorRange } = gscWindows(now)
  const empty: GscSummary = {
    property,
    range,
    priorRange,
    totals: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    prior: { clicks: 0, impressions: 0, ctr: 0, position: 0 },
    topQueries: [],
    topPages: [],
    striking: [],
    error: null,
  }
  try {
    const [current, previous, queries, pages, priorPages, pairs] = await Promise.all([
      query(property, range, []),
      query(property, priorRange, []),
      query(property, range, ['query'], { rowLimit: 500 }),
      query(property, range, ['page'], { rowLimit: 500 }),
      query(property, priorRange, ['page'], { rowLimit: 500 }),
      queryAllPairs(property, range),
    ])
    const totals = totalsOf(current)

    // Small sites: 28 days of US data is too thin to find anything, so look
    // at 90 days (playbook §6.5 step 1–2). The floor scales with the site's
    // size (next-tier.ts strikingFloor): a flat 20/50 left most of our sites
    // with no striking rows at all.
    let strikingRows = pairs
    const pairImpressions = pairs.reduce((n, r) => n + r.impressions, 0)
    let floor = strikingFloor(pairImpressions, 28)
    if (pairImpressions < SMALL_SITE_IMPRESSIONS) {
      strikingRows = await queryAllPairs(property, { start: addDays(range.end, -89), end: range.end })
      floor = strikingFloor(pairImpressions, 90)
    }

    return {
      ...empty,
      totals,
      prior: totalsOf(previous),
      topQueries: queries.sort(byClicks).slice(0, 25),
      topPages: pages.sort(byClicks).slice(0, 25),
      striking: strikingDistance(strikingRows, { minImpressions: floor, limit: 30 }),
      pageTrends: pageTrends(pages, priorPages),
    }
  } catch (err) {
    return { ...empty, error: err instanceof Error ? err.message : String(err) }
  }
}

/**
 * One property's last 28 days for the all-sites view (portfolio.ts): totals, the 28 days
 * before, and every US query×page pair. Lighter than gscSummary (no 90-day fallback, no page
 * trends) so a sweep over every site stays quick. Throws on a Google error.
 */
export async function gscSnapshot(property: string, now: Date): Promise<{ range: Range; totals: GscSummary['totals']; prior: GscSummary['totals']; pairs: GscRow[] }> {
  const { range, priorRange } = gscWindows(now)
  const [current, previous, pairs] = await Promise.all([query(property, range, []), query(property, priorRange, []), queryAllPairs(property, range)])
  return { range, totals: totalsOf(current), prior: totalsOf(previous), pairs }
}
