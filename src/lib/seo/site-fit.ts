import { PAGES_OVERLAY, parsePagesOverlay, similarity } from './content'
import { bareHost, sameBusiness } from './domain-guard-plan'
import type { BusinessFacts, ChangeFile, Finding, PageData } from './types'

/**
 * Does this repo's SEO foundation, and the copy in it, belong to this client?
 *
 * Template copies ship with the template's own marker (src/content/seo.config.json),
 * blog posts (src/content/blog/*.json) and title overrides. The file existing
 * is not enough: a marker whose site URL or business is someone else's means
 * the foundation is not installed here, and those posts must not stay in the
 * sitemap.
 *
 * Pure. The pipeline and the audit both call this so they can't drift.
 */

export type FoundationMarker = { siteUrl: string | null; businessName: string | null }

export type SiteIdentity = {
  businessName: string | null
  names: string[]
  /** Bare host of the site's live URL, e.g. "acmeplumbing.com". */
  domain: string | null
  cities: string[]
  trade: string | null
  services: string[]
}

const BLOG_POST_PATH = /^src\/content\/blog\/[A-Za-z0-9][A-Za-z0-9._-]{0,160}\.json$/

export function isBlogPostPath(path: string): boolean {
  return BLOG_POST_PATH.test(path)
}

export function parseFoundationMarker(raw: string | null | undefined): FoundationMarker | null {
  if (!raw?.trim()) return null
  try {
    const v: unknown = JSON.parse(raw.replace(/^\uFEFF/, ''))
    if (!v || typeof v !== 'object' || Array.isArray(v)) return { siteUrl: null, businessName: null }
    const o = v as Record<string, unknown>
    const siteUrl = typeof o.siteUrl === 'string' ? o.siteUrl : typeof o.site === 'string' ? o.site : null
    const named = ['businessName', 'business', 'name']
      .map((k) => o[k])
      .find((x): x is string => typeof x === 'string' && x.trim().length > 0)
    return { siteUrl, businessName: named?.trim() ?? null }
  } catch {
    // A marker we can't read does not prove this is the client's foundation.
    return { siteUrl: null, businessName: null }
  }
}

function hostOf(value: string | null | undefined): string | null {
  const s = value?.trim()
  if (!s) return null
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`)
    return bareHost(u.hostname)
  } catch {
    return null
  }
}

function sameHost(a: string, b: string): boolean {
  const x = bareHost(a)
  const y = bareHost(b)
  return x === y || x.endsWith(`.${y}`) || y.endsWith(`.${x}`)
}

function unique(xs: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const x of xs) {
    const k = x.trim()
    const n = k.toLowerCase()
    if (!k || seen.has(n)) continue
    seen.add(n)
    out.push(k)
  }
  return out
}

function asFacts(raw: unknown): BusinessFacts | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  return raw as BusinessFacts
}

export function identityFromSite(site: {
  name?: string | null
  liveUrl?: string | null
  facts?: unknown
  client?: { name?: string | null } | null
}): SiteIdentity {
  const facts = asFacts(site.facts)
  const names = unique([facts?.businessName ?? '', site.client?.name ?? '', site.name ?? ''].filter((s) => s.trim()))
  const cities = unique(
    [facts?.primaryCity ?? '', ...(Array.isArray(facts?.serviceAreas) ? facts.serviceAreas : [])].filter((s) => typeof s === 'string' && s.trim()),
  )
  const services = (Array.isArray(facts?.services) ? facts.services : [])
    .map((s) => (s && typeof s.name === 'string' ? s.name.trim() : ''))
    .filter(Boolean)
  return {
    businessName: facts?.businessName?.trim() || names[0] || null,
    names,
    domain: hostOf(site.liveUrl),
    cities,
    trade: facts?.trade?.trim() || null,
    services,
  }
}

/**
 * True when the marker names this site. A copied template marker (another
 * domain, or another business name) is not installed. No live URL means we
 * cannot confirm it, so it is not installed.
 */
export function markerMatchesSite(marker: FoundationMarker | null | undefined, identity: SiteIdentity): boolean {
  if (!marker || !identity.domain) return false
  const host = hostOf(marker.siteUrl)
  if (!host || !sameHost(host, identity.domain)) return false
  if (marker.businessName?.trim()) {
    const names = identity.names.length ? identity.names : identity.businessName ? [identity.businessName] : []
    if (!names.some((n) => sameBusiness(n, marker.businessName))) return false
  }
  return true
}

/**
 * May this weekly run commit content? The marker file existing is not enough.
 * Snapshots from before marker parsing leave `foundationMarker` undefined and
 * keep the old file-exists behavior so an in-flight run doesn't change rules
 * halfway through.
 */
export function foundationReady(
  repo: { foundationInstalled: boolean; foundationMarker?: FoundationMarker | null } | null | undefined,
  identity: SiteIdentity,
): boolean {
  if (!repo?.foundationInstalled) return false
  if (typeof repo.foundationMarker === 'undefined') return true
  return markerMatchesSite(repo.foundationMarker, identity)
}

export function postsMayLand(
  repo: { foundationInstalled: boolean; foundationMarker?: FoundationMarker | null } | null | undefined,
  identity: SiteIdentity,
): { ok: true } | { ok: false; why: string } {
  if (!foundationReady(repo, identity)) {
    return {
      ok: false,
      why: repo?.foundationInstalled
        ? 'The foundation marker names a different site or business, so the post was not written into this repo or its sitemap.'
        : 'This repo has no SEO foundation for this site, so a new post was not written into its sitemap.',
    }
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Foreign copy
// ---------------------------------------------------------------------------

const GENERIC = new Set([
  'best', 'local', 'trusted', 'licensed', 'professional', 'emergency', 'residential', 'commercial', 'quality',
  'expert', 'experts', 'your', 'our', 'the', 'top', 'good', 'great', 'new', 'free', 'full', 'same', 'day',
  'family', 'owned', 'insured', 'bonded', 'affordable', 'reliable', 'experienced', 'certified', 'nearby',
  'metro', 'greater', 'north', 'south', 'east', 'west', 'call', 'hire', 'find', 'choose', 'how', 'what',
  'why', 'when', 'this', 'that', 'home', 'house', 'roof', 'plumbing', 'service', 'services', 'company',
  'and', 'for', 'with', 'from', 'into', 'over', 'under', 'about', 'tips', 'guide', 'cost', 'costs', 'price',
  'need', 'know', 'before', 'after', 'more', 'most', 'very', 'just', 'than', 'then', 'them', 'they', 'you',
  'are', 'was', 'were', 'been', 'have', 'has', 'not', 'but', 'can', 'will', 'who', 'get', 'got',
])

const CITY_STOP = new Set([
  ...GENERIC,
  'area', 'town', 'city', 'state', 'place', 'time', 'case', 'turn', 'short', 'spring', 'summer', 'winter',
  'fall', 'autumn', 'advance', 'person', 'business', 'order', 'fact', 'addition', 'general', 'practice',
  'mind', 'these', 'those', 'which', 'many', 'other', 'their', 'your', 'home',
])

/** Trades a contractor site is about. A page for a trade the client doesn't do is off-topic. */
const TRADES: { id: string; words: string[] }[] = [
  { id: 'roofing', words: ['roofing', 'roofer', 'roofers', 'shingle', 'shingles', 'gutter', 'gutters', 'roof'] },
  { id: 'plumbing', words: ['plumbing', 'plumber', 'plumbers', 'drain', 'drains', 'sewer', 'sewers', 'water heater'] },
  { id: 'hvac', words: ['hvac', 'furnace', 'air conditioning', 'ac repair'] },
  { id: 'electrical', words: ['electrician', 'electrical', 'wiring'] },
  { id: 'concrete', words: ['concrete', 'driveway', 'driveways'] },
  { id: 'fencing', words: ['fence', 'fencing', 'fences'] },
  { id: 'painting', words: ['painter', 'painters', 'painting'] },
  { id: 'landscaping', words: ['landscaping', 'landscaper', 'lawn care'] },
  { id: 'pest', words: ['pest control', 'termite', 'termites', 'exterminator'] },
  { id: 'foundation', words: ['foundation repair', 'foundation'] },
  { id: 'garage', words: ['garage door', 'garage doors'] },
  { id: 'solar', words: ['solar panel', 'solar panels', 'solar'] },
  { id: 'pool', words: ['pool service', 'swimming pool'] },
  { id: 'flooring', words: ['flooring', 'hardwood floor'] },
  { id: 'siding', words: ['siding'] },
  { id: 'cleaning', words: ['house cleaning', 'cleaning service', 'maid service'] },
  { id: 'remodel', words: ['remodel', 'remodeling', 'renovation'] },
]

const ALLOW_HOST =
  /(?:^|\.)(?:google\.com|gstatic\.com|googleapis\.com|googleusercontent\.com|goo\.gl|schema\.org|w3\.org|wikipedia\.org|wikimedia\.org|facebook\.com|fb\.com|instagram\.com|youtube\.com|youtu\.be|twitter\.com|x\.com|linkedin\.com|tiktok\.com|pinterest\.com|yelp\.com|bbb\.org|angi\.com|angieslist\.com|homeadvisor\.com|nextdoor\.com|houzz\.com|thumbtack\.com|apple\.com|github\.com|githubusercontent\.com|gohighlevel\.com|leadconnectorhq\.com|msgsndr\.com|lovable\.app|lovableproject\.com|vercel\.app|netlify\.app|cloudflare\.com|godaddy\.com|wix\.com|squarespace\.com|maps\.google\.com)$/i

const HOST_RE = /\b(?:https?:\/\/)?(?:www\.)?([a-z0-9][a-z0-9-]{0,62}(?:\.[a-z0-9][a-z0-9-]{0,62})+)\b/gi
const FILE_EXT = /\.(?:png|jpe?g|gif|webp|svg|ico|css|js|mjs|map|woff2?|ttf|eot|mp4|webm|pdf)$/i

function mentionsClient(text: string, identity: SiteIdentity): boolean {
  const hay = text.toLowerCase()
  for (const name of identity.names) {
    const plain = name
      .toLowerCase()
      .replace(/\b(?:llc|inc|corp|ltd|co|company)\b\.?/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim()
    if (plain.length < 4) continue
    const re = new RegExp(`(?:^|[^a-z0-9])${plain.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')}(?:[^a-z0-9]|$)`, 'i')
    if (re.test(hay)) return true
  }
  return false
}

function ownHost(host: string, identity: SiteIdentity): boolean {
  if (!identity.domain) return false
  return sameHost(host, identity.domain)
}

/** A domain in the copy that isn't this site and isn't a directory, social network, or public reference. */
export function foreignDomain(text: string, identity: SiteIdentity): string | null {
  HOST_RE.lastIndex = 0
  for (const m of text.matchAll(HOST_RE)) {
    const host = bareHost(m[1])
    if (!host.includes('.') || FILE_EXT.test(host)) continue
    if (/\.(?:gov|edu|mil)$/i.test(host) || ALLOW_HOST.test(host)) continue
    if (ownHost(host, identity)) continue
    // Ignore bare words the host regex can over-match inside file names already filtered.
    const tld = host.slice(host.lastIndexOf('.') + 1)
    if (!/^(?:com|net|org|biz|co|us|info|io|pro|site|online|app|dev|construction|contractors|repair|services|xyz|blog)$/i.test(tld)) continue
    return host
  }
  return null
}

const BIZ_RE =
  /\b([a-z0-9][a-z0-9'&]*(?:\s+[a-z0-9][a-z0-9'&]*){0,3})\s+(roofing|plumbing|plumbers|electric|electrical|hvac|painting|painters|fencing|concrete|construction|contractors|contractor|pros|services|llc|inc|company|remodeling|landscaping|garage)\b/gi

function foreignBusiness(text: string, identity: SiteIdentity): string | null {
  BIZ_RE.lastIndex = 0
  for (const m of text.matchAll(BIZ_RE)) {
    const words = m[1].split(/\s+/).filter(Boolean)
    const notable = words.filter((w) => w.length >= 3 && !GENERIC.has(w.toLowerCase()) && !TRADES.some((t) => t.words.includes(w.toLowerCase())))
    if (!notable.length) continue
    const name = `${notable.join(' ')} ${m[2]}`.replace(/\s+/g, ' ').trim()
    if (identity.names.some((n) => sameBusiness(n, name) || sameBusiness(n, notable.join(' ')))) continue
    if (identity.cities.some((c) => cityKey(c) === cityKey(notable.join(' ')))) continue
    return name
  }
  return null
}

function cityKey(s: string): string {
  return s.toLowerCase().split(',')[0].replace(/[^a-z0-9]+/g, ' ').trim()
}

function foreignCity(text: string, identity: SiteIdentity): string | null {
  if (!identity.cities.length) return null
  const client = new Set(identity.cities.map(cityKey).filter(Boolean))
  const re = /\b(?:in|near|around)\s+([a-z][a-z]+(?:\s+[a-z][a-z]+){0,2})\b/gi
  for (const m of text.matchAll(re)) {
    const words = m[1].split(/\s+/)
    while (words.length && CITY_STOP.has(words[0].toLowerCase())) words.shift()
    if (!words.length || words[0].length < 4 || CITY_STOP.has(words[0].toLowerCase())) continue
    const candidate = cityKey(words.slice(0, 2).join(' '))
    const first = words[0].toLowerCase()
    const known = [...client].some((c) => c === candidate || c === first || c.startsWith(`${first} `) || candidate.startsWith(`${c} `))
    if (!known) return words.slice(0, 2).join(' ')
  }
  return null
}

function tradesIn(text: string): string[] {
  const hay = text.toLowerCase().replace(/[-_/]+/g, ' ')
  const hit: string[] = []
  for (const t of TRADES) {
    if (t.words.some((w) => new RegExp(`(?:^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:[^a-z]|$)`, 'i').test(hay))) hit.push(t.id)
  }
  return hit
}

function clientTrades(identity: SiteIdentity): string[] {
  return tradesIn([identity.trade ?? '', ...identity.services].join('\n'))
}

/**
 * Why this text is about someone else, or null when it is this client's
 * (or too generic to call). A mention of the client's own name keeps it,
 * except a link to another business's domain, which is never this site's.
 *
 * `domainText` is the part scanned for other domains. Citations (a post's
 * sources, or the body of a page) are left out so a link to a publisher
 * isn't treated as another contractor's site. Titles, authors, and
 * canonicals are always in it.
 */
export function foreignReason(text: string, identity: SiteIdentity, domainText = text): string | null {
  const domain = foreignDomain(domainText, identity)
  if (domain) return `it names ${domain}, a different domain`
  if (mentionsClient(text, identity)) return null
  const biz = foreignBusiness(text, identity)
  if (biz) return `it is about ${biz}, not ${identity.businessName ?? 'this client'}`
  const city = foreignCity(text.slice(0, 400), identity)
  if (city) return `it is about ${city}, not ${identity.cities[0] ?? 'this client’s city'}`
  const mine = clientTrades(identity)
  const theirs = tradesIn(text.slice(0, 500))
  if (mine.length && theirs.length && !theirs.some((t) => mine.includes(t))) {
    return `it is about ${theirs[0]}, not ${identity.trade || mine[0]}`
  }
  return null
}

export type PostLike = {
  title?: string
  author?: string
  eyebrow?: string
  description?: string
  answer?: string
  sections?: { heading?: string; paragraphs?: string[] }[]
  faqs?: { q?: string; a?: string }[]
  sources?: { title?: string; url?: string }[]
}

export function postBlob(post: PostLike): string {
  return [
    post.title,
    post.author,
    post.eyebrow,
    post.description,
    post.answer,
    ...(post.sections ?? []).flatMap((s) => [s.heading, ...(s.paragraphs ?? [])]),
    ...(post.faqs ?? []).flatMap((f) => [f.q, f.a]),
    ...(post.sources ?? []).flatMap((s) => [s.title, s.url]),
  ]
    .filter((s): s is string => typeof s === 'string' && s.length > 0)
    .join('\n')
}

/** A generated post may be written only when it is about this client. Source URLs are citations and don't count as the post's domain. */
export function postBelongsToSite(post: PostLike, identity: SiteIdentity): { ok: true } | { ok: false; why: string } {
  const why = foreignReason(postBlob(post), identity, postBlob({ ...post, sources: [] }))
  return why ? { ok: false, why } : { ok: true }
}

export function scrubPagesOverlay(raw: string, identity: SiteIdentity): { content: string; removed: string[] } | null {
  const overlay = parsePagesOverlay(raw)
  const removed: string[] = []
  for (const [path, entry] of Object.entries(overlay)) {
    const why = foreignReason(`${entry.title ?? ''}\n${entry.description ?? ''}`, identity)
    if (!why) continue
    delete overlay[path]
    removed.push(`${path} (${why})`)
  }
  if (!removed.length) return null
  const sorted = Object.fromEntries(Object.entries(overlay).sort(([a], [b]) => a.localeCompare(b)))
  return { content: JSON.stringify(sorted, null, 2) + '\n', removed }
}

/** Drop sitemap <url> blocks whose <loc> is on another host. Non-XML is left alone. */
export function scrubSitemapXml(content: string, identity: SiteIdentity): { content: string; removed: number } {
  if (!identity.domain || !/<loc>/i.test(content) || !/<(?:urlset|sitemapindex)\b/i.test(content)) return { content, removed: 0 }
  let removed = 0
  const next = content.replace(/<url\b[^>]*>[\s\S]*?<\/url>/gi, (block) => {
    const loc = /<loc>\s*([^<\s]+)\s*<\/loc>/i.exec(block)
    if (!loc) return block
    const host = hostOf(loc[1])
    if (host && !sameHost(host, identity.domain!)) {
      removed++
      return ''
    }
    return block
  })
  return { content: next, removed }
}

/**
 * Blog posts and title overrides a foundation install should take off a
 * copied template. Only src/content/blog/*.json is deleted; hand-written
 * posts in src/data stay for a person.
 */
export function foreignContentChanges(o: {
  posts: { path: string; text: string }[]
  pagesOverlay: string | null
  identity: SiteIdentity
}): ChangeFile[] {
  const out: ChangeFile[] = []
  for (const p of o.posts) {
    if (!isBlogPostPath(p.path)) continue
    let parsed: PostLike | null = null
    try {
      parsed = JSON.parse(p.text) as PostLike
    } catch {
      parsed = null
    }
    const fit = parsed ? postBelongsToSite(parsed, o.identity) : null
    const why = fit ? (fit.ok ? null : fit.why) : foreignReason(p.text, o.identity)
    if (!why) continue
    out.push({
      path: p.path,
      content: null,
      reason: `Removes a blog post that isn’t about this client (${why}).`,
      existed: true,
    })
  }
  if (o.pagesOverlay) {
    const scrubbed = scrubPagesOverlay(o.pagesOverlay, o.identity)
    if (scrubbed) {
      out.push({
        path: PAGES_OVERLAY,
        content: scrubbed.content,
        reason: `Removes title and description overrides that name another business, domain, or city: ${scrubbed.removed.slice(0, 8).join('; ')}`,
        existed: true,
      })
    }
  }
  return out
}

/**
 * Last gate before a commit: posts land only on the site they were written
 * for, and only in that site's sitemap. Anything else stays in the Hub.
 */
export function guardOutgoingChanges(
  changes: ChangeFile[],
  identity: SiteIdentity,
  repo: { foundationInstalled: boolean; foundationMarker?: FoundationMarker | null } | null | undefined,
): { changes: ChangeFile[]; notes: string[] } {
  const landing = postsMayLand(repo ?? null, identity)
  const notes: string[] = []
  const out: ChangeFile[] = []
  let told = false
  for (const c of changes) {
    if (isBlogPostPath(c.path) && c.content !== null) {
      if (!landing.ok) {
        if (!told) {
          notes.push(landing.why)
          told = true
        }
        notes.push(`Held ${c.path} in the Hub — not written to this site.`)
        continue
      }
      let post: PostLike | null = null
      try {
        post = JSON.parse(c.content) as PostLike
      } catch {
        post = null
      }
      const fit = post ? postBelongsToSite(post, identity) : { ok: false as const, why: 'the file is not a blog post' }
      if (!fit.ok) {
        notes.push(`Refused ${c.path}: ${fit.why}`)
        continue
      }
      out.push(c)
      continue
    }
    if (c.path === PAGES_OVERLAY && c.content) {
      const scrubbed = scrubPagesOverlay(c.content, identity)
      if (scrubbed) {
        notes.push(`Dropped title overrides that name another business: ${scrubbed.removed.join('; ')}`)
        out.push({ ...c, content: scrubbed.content, reason: `${c.reason} Removed overrides for another business: ${scrubbed.removed.join('; ')}` })
        continue
      }
    }
    if (c.content && /sitemap/i.test(c.path)) {
      const scrubbed = scrubSitemapXml(c.content, identity)
      if (scrubbed.removed) {
        notes.push(`Removed ${scrubbed.removed} sitemap URL(s) that are not on ${identity.domain ?? 'this site'}.`)
        out.push({ ...c, content: scrubbed.content })
        continue
      }
    }
    out.push(c)
  }
  return { changes: out, notes }
}

/**
 * Foundation files plus the template sweep. An empty pages.json the foundation
 * just created is replaced by the scrubbed overlay so this client's own titles
 * survive and the other business's don't. Blog deletions are added beside them.
 */
export function mergeFoundationSweep(files: ChangeFile[], sweep: ChangeFile[], identity: SiteIdentity): ChangeFile[] {
  const deletions = sweep.filter((c) => c.content === null)
  const overlay = sweep.find((c) => c.path === PAGES_OVERLAY && c.content !== null)
  const drop = new Set(deletions.map((d) => d.path))
  const out = files.filter((f) => !drop.has(f.path))
  if (overlay) {
    const idx = out.findIndex((f) => f.path === PAGES_OVERLAY)
    if (idx === -1) out.push(overlay)
    else if ((out[idx].content ?? '').trim() === '{}') out[idx] = overlay
    else if (out[idx].content) {
      const scrubbed = scrubPagesOverlay(out[idx].content, identity)
      if (scrubbed) out[idx] = { ...out[idx], content: scrubbed.content, reason: `${out[idx].reason} Removed other-business overrides: ${scrubbed.removed.join('; ')}` }
    }
  }
  const have = new Set(out.map((f) => f.path))
  for (const d of deletions) if (!have.has(d.path)) out.push(d)
  return out
}

// ---------------------------------------------------------------------------
// Run requests from the control API
// ---------------------------------------------------------------------------

export type ResolvedRun =
  | { kind: 'weekly' | 'foundation'; readOnly: boolean }
  | { error: string }

/**
 * audit / dryRun → weekly collect that never opens a PR.
 * content / fix / weekly → the weekly run (posts and on-page fixes).
 * foundation → the foundation install, which opens a PR.
 */
export function resolveRunRequest(body: { kind?: unknown; dryRun?: unknown }): ResolvedRun {
  const kind = typeof body.kind === 'string' ? body.kind.trim().toLowerCase().replace(/[\s-]+/g, '_') : 'weekly'
  const dry = body.dryRun === true
  if (kind === 'foundation' || kind === 'foundation_install') {
    if (dry) return { error: 'A foundation install opens a pull request on the client repo. Omit dryRun, or start kind "audit" for a read-only audit.' }
    return { kind: 'foundation', readOnly: false }
  }
  if (kind === 'audit' || dry) return { kind: 'weekly', readOnly: true }
  if (kind === 'weekly' || kind === 'content' || kind === 'fix' || kind === 'on_page') return { kind: 'weekly', readOnly: false }
  return { error: 'kind must be audit, foundation, weekly, content, or fix.' }
}

// ---------------------------------------------------------------------------
// Audit: copy that doesn't belong to this client
// ---------------------------------------------------------------------------

const LEGAL_RE = /\/(?:privacy(?:-policy)?|terms(?:-of-(?:service|use)|-and-conditions)?|terms)(?:\/|$)/i
const AREA_RE = /^\/(?:areas?|service-areas?|locations?|cities|where-we-serve)\/[^/]+\/?$/i

function pathOf(u: string): string {
  try {
    return new URL(u).pathname || '/'
  } catch {
    return u
  }
}

function pathKey(u: string): string {
  const p = pathOf(u).replace(/\/+$/, '')
  return (p || '/').toLowerCase()
}

type FitPage = PageData

function pageCopy(p: FitPage): string {
  return [p.title, ...p.h1, p.textSample].filter(Boolean).join('\n')
}

function finding(p: Omit<Finding, 'fixableByBot'> & { fixableByBot?: boolean }): Finding {
  return { fixableByBot: false, ...p }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * Findings the weekly audit adds for template leftovers: another business,
 * legal pages with a bad canonical, off-topic services, near-duplicate
 * service/area pages, and sitemap entries that point at any of those or at
 * a thin page. Thin pages themselves stay on the existing T21 check.
 */
export function clientFitFindings(o: {
  origin: string
  pages: PageData[]
  sitemapUrls: string[]
  facts: BusinessFacts | null
  kindOf?: (p: PageData) => string
}): Finding[] {
  const identity = identityFromSite({ liveUrl: o.origin, facts: o.facts, name: o.facts?.businessName ?? null })
  const kindOf = o.kindOf ?? ((p: PageData) => {
    const path = pathOf(p.url)
    if (AREA_RE.test(path) || /^\/services?\/[^/]+\/?$/i.test(path)) return 'service'
    if (LEGAL_RE.test(path)) return 'utility'
    if (/^\/(?:blog|posts?|articles?)\/[^/]+\/?$/i.test(path)) return 'blog'
    return 'other'
  })
  const live = o.pages.filter((p) => p.status >= 200 && p.status < 300 && !p.error)
  const out: Finding[] = []

  const pageWhy = (p: FitPage) => foreignReason(pageCopy(p), identity, [p.title, ...p.h1, p.canonical ?? ''].filter(Boolean).join('\n'))
  const foreign = live.filter((p) => pageWhy(p))
  out.push(
    foreign.length
      ? finding({
          id: 'T30.foreign-business',
          severity: 'P1',
          status: 'fail',
          title: `${plural(foreign.length, 'page')} names another business or domain`,
          detail: foreign
            .slice(0, 8)
            .map((p) => `${pathOf(p.url)}: ${pageWhy(p)}`)
            .join('; '),
          urls: foreign.map((p) => p.url),
          fix: 'Remove template copy that names another contractor, domain, or city, then install the SEO foundation so the sitemap stops listing it.',
        })
      : finding({
          id: 'T30.foreign-business',
          severity: 'P1',
          status: 'pass',
          title: 'Pages are about this client',
          detail: identity.businessName ? `Checked against ${identity.businessName}.` : 'No other business or domain stood out.',
          urls: [],
          fix: '',
        }),
  )

  const legal = live.filter((p) => LEGAL_RE.test(pathOf(p.url)))
  const legalBad = legal.filter((p) => {
    if (!p.canonical || (p.canonicalCount ?? 1) > 1) return true
    const host = hostOf(p.canonical)
    return !host || !identity.domain || !sameHost(host, identity.domain)
  })
  if (legal.length) {
    out.push(
      legalBad.length
        ? finding({
            id: 'T8.legal-canonical',
            severity: 'P1',
            status: 'fail',
            title: `${plural(legalBad.length, 'privacy or terms page')} has a missing or mismatched canonical`,
            detail: legalBad
              .map((p) => `${pathOf(p.url)}: ${!p.canonical ? 'no canonical' : (p.canonicalCount ?? 1) > 1 ? `${p.canonicalCount} canonicals` : p.canonical}`)
              .join('; '),
            urls: legalBad.map((p) => p.url),
            fix: `Give each privacy and terms page one canonical on https://${identity.domain ?? 'the site domain'}.`,
          })
        : finding({
            id: 'T8.legal-canonical',
            severity: 'P1',
            status: 'pass',
            title: 'Privacy and terms pages canonical to this domain',
            detail: `${plural(legal.length, 'page')} checked.`,
            urls: [],
            fix: '',
          }),
    )
  }

  const serviceLike = live.filter((p) => kindOf(p) === 'service' || AREA_RE.test(pathOf(p.url)))
  const mine = clientTrades(identity)
  const offTopic = mine.length
    ? serviceLike.filter((p) => {
        const scope = [pathOf(p.url), p.title, ...p.h1].filter(Boolean).join('\n')
        const theirs = tradesIn(scope)
        return theirs.length > 0 && !theirs.some((t) => mine.includes(t))
      })
    : []
  if (serviceLike.length && mine.length) {
    out.push(
      offTopic.length
        ? finding({
            id: 'T22.off-topic-service',
            severity: 'P1',
            status: 'fail',
            title: `${plural(offTopic.length, 'service page')} is for a different trade`,
            detail: `${offTopic
              .slice(0, 8)
              .map((p) => `${pathOf(p.url)} (${tradesIn([pathOf(p.url), p.title ?? '', ...p.h1].join('\n'))[0] ?? 'other'})`)
              .join('; ')}. This client is ${identity.trade || mine.join(', ')}.`,
            urls: offTopic.map((p) => p.url),
            fix: 'Remove service and area pages that aren’t this client’s trade. They were copied from the site template.',
          })
        : finding({
            id: 'T22.off-topic-service',
            severity: 'P1',
            status: 'pass',
            title: 'Service pages match this client’s trade',
            detail: identity.trade ?? mine.join(', '),
            urls: [],
            fix: '',
          }),
    )
  }

  const dupes = nearDuplicates(serviceLike)
  out.push(
    dupes.length
      ? finding({
          id: 'T22.near-duplicate',
          severity: 'P2',
          status: 'warn',
          title: `${plural(dupes.length, 'pair')} of near-duplicate service or area pages`,
          detail: dupes
            .slice(0, 6)
            .map((d) => `${pathOf(d.a)} ≈ ${pathOf(d.b)} (${Math.round(d.score * 100)}% similar)`)
            .join('; '),
          urls: unique(dupes.flatMap((d) => [d.a, d.b])),
          fix: 'Merge near-duplicate service and area pages into one URL and redirect the extra, so they stop competing.',
        })
      : finding({
          id: 'T22.near-duplicate',
          severity: 'P2',
          status: 'pass',
          title: 'Service and area pages aren’t near-duplicates',
          detail: serviceLike.length ? `${plural(serviceLike.length, 'page')} compared.` : 'No service or area pages in the crawl.',
          urls: [],
          fix: '',
        }),
  )

  const thin = live.filter((p) => {
    const k = kindOf(p)
    if (k === 'utility' || k === 'contact') return false
    const words = p.mainWordCount ?? p.wordCount
    const min = k === 'service' || AREA_RE.test(pathOf(p.url)) ? 500 : 300
    return words < min
  })
  const badCanon = live.filter((p) => {
    if (!p.canonical) return true
    const host = hostOf(p.canonical)
    return !host || !identity.domain || !sameHost(host, identity.domain)
  })
  const badKeys = new Set(
    [...foreign, ...offTopic, ...thin, ...badCanon, ...dupes.flatMap((d) => live.filter((p) => p.url === d.a || p.url === d.b))].map((p) => pathKey(p.url)),
  )
  const listed = o.sitemapUrls.filter((u) => badKeys.has(pathKey(u)))
  if (o.sitemapUrls.length) {
    out.push(
      listed.length
        ? finding({
            id: 'T6.sitemap-unfit',
            severity: 'P1',
            status: 'fail',
            title: `${plural(listed.length, 'sitemap URL')} points at a page that shouldn’t be indexed`,
            detail: `The sitemap lists ${listed
              .slice(0, 8)
              .map(pathOf)
              .join(', ')}. Those pages are thin, off-topic, near-duplicates, missing a canonical on this domain, or about another business.`,
            urls: listed.slice(0, 25),
            fix: 'Take those URLs out of the sitemap (delete the template blog posts and service pages, or noindex them) so Google stops requesting them.',
          })
        : finding({
            id: 'T6.sitemap-unfit',
            severity: 'P1',
            status: 'pass',
            title: 'Sitemap URLs aren’t the unfit pages',
            detail: `${plural(o.sitemapUrls.length, 'sitemap URL')} checked against the pages that were crawled.`,
            urls: [],
            fix: '',
          }),
    )
  }
  return out
}

function nearDuplicates(pages: PageData[]): { a: string; b: string; score: number }[] {
  const usable = pages
    .filter((p) => (p.textSample?.length ?? 0) >= 200)
    .slice(0, 24)
  const out: { a: string; b: string; score: number }[] = []
  for (let i = 0; i < usable.length; i++) {
    for (let j = i + 1; j < usable.length; j++) {
      const score = similarity(usable[i].textSample, usable[j].textSample)
      if (score > 0.5) out.push({ a: usable[i].url, b: usable[j].url, score })
    }
  }
  return out.sort((a, b) => b.score - a.score)
}
