import { digits10, ownHost, relatedNames, sameName } from './gbp-plan'

/**
 * Connect Google: the rules for keeping a client's Google Business Profile current once the owner has
 * signed in with Google and said yes (src/lib/gbp-connect.ts does the talking). Client-safe, no database.
 *
 * What Google's Business Profile API policies ask, and where it's kept:
 *   - Nothing without the owner's own yes to that exact thing: CONSENT_ITEMS, shown before they sign in
 *     and kept with the connection.
 *   - Tell them about every change within 48 hours: noticeFor().
 *   - Never put back something Google (or the owner) changed: each edit is made once. A value that has
 *     changed since is left alone and said so.
 *   - Keep what the API returns no longer than 30 days: pruneChanges().
 */

/** Off: nothing at all. Test: a link staff hand out works, and edits happen only on a staff press. On: the owner's page asks, and the Hub keeps profiles current itself. */
export const CONNECT_MODES = ['off', 'test', 'on'] as const
export type ConnectMode = (typeof CONNECT_MODES)[number]
export const readMode = (v: unknown): ConnectMode => ((CONNECT_MODES as readonly unknown[]).includes(v) ? (v as ConnectMode) : 'off')

export const GBP_SCOPE = 'https://www.googleapis.com/auth/business.manage'

// ---------------------------------------------------------------------------
// What the owner agrees to
// ---------------------------------------------------------------------------

/** Raise it whenever the words below change what we may do: a connection keeps what its owner agreed to. */
export const CONSENT_VERSION = 1

export function consentItems(site: string | null): { title: string; detail: string }[] {
  return [
    { title: 'Your website button', detail: site ? `Set it to your new website, ${site}.` : 'Set it to your new website once it’s live.' },
    { title: 'Your services and towns', detail: 'Add the services and towns you gave us. We never remove one of yours.' },
    { title: 'Your job photos', detail: 'Add the job photos you send us.' },
    { title: 'A weekly update', detail: 'Post one update a week from the guides on your website.' },
  ]
}

/** Said right under the list. */
export const CONSENT_PROMISES = ['We email you whenever we change something.', 'We don’t answer reviews, change your name, address, phone or hours, or see your password.', 'You can disconnect any time on this page.']

// ---------------------------------------------------------------------------
// Google's shapes (only what's read)
// ---------------------------------------------------------------------------

export type GServiceItem = {
  price?: unknown
  structuredServiceItem?: { serviceTypeId?: string; description?: string }
  freeFormServiceItem?: { category?: string; label?: { displayName?: string; description?: string; languageCode?: string } }
}
export type GPlace = { placeName?: string; placeId?: string }
export type GLocation = {
  /** locations/123 */
  name: string
  title?: string
  phoneNumbers?: { primaryPhone?: string; additionalPhones?: string[] }
  storefrontAddress?: { locality?: string; administrativeArea?: string }
  websiteUri?: string
  categories?: { primaryCategory?: { name?: string; displayName?: string } }
  serviceArea?: { businessType?: string; regionCode?: string; places?: { placeInfos?: GPlace[] } }
  serviceItems?: GServiceItem[]
  openInfo?: { status?: string }
  metadata?: { placeId?: string; mapsUri?: string; hasGoogleUpdated?: boolean; hasPendingEdits?: boolean; canModifyServiceList?: boolean; hasVoiceOfMerchant?: boolean }
}
/** A location and the account it was found under (accounts/1), which photos and posts need. */
export type Found = { account: string; location: GLocation }

export const READ_MASK = 'name,title,phoneNumbers,storefrontAddress,websiteUri,categories,serviceArea,serviceItems,openInfo,metadata'

export const locationTown = (l: GLocation): string => {
  const a = l.storefrontAddress
  if (a?.locality) return [a.locality, a.administrativeArea].filter(Boolean).join(', ')
  return l.serviceArea?.places?.placeInfos?.[0]?.placeName?.replace(/,?\s*USA$/, '') ?? ''
}

// ---------------------------------------------------------------------------
// Which profile is theirs
// ---------------------------------------------------------------------------

export type Business = { name: string; phones: string[]; site: string | null; placeIds: string[] }

/**
 * The profile that's this client's, among the ones the signed-in account manages. Sure when Google's place
 * ID, phone or website matches, or when it's the only one and carries their name; else the owner picks.
 */
export function pickLocation(found: Found[], b: Business): { kind: 'one'; found: Found; why: string } | { kind: 'ask' } | { kind: 'none' } {
  // The same profile can show under two accounts (a person's own and a business group).
  const seen = new Map<string, Found>()
  for (const f of found) if (!seen.has(f.location.name)) seen.set(f.location.name, f)
  const all = [...seen.values()]
  if (!all.length) return { kind: 'none' }
  const phones = new Set(b.phones.map(digits10).filter(Boolean))
  const host = ownHost(b.site)
  const tests: [string, (l: GLocation) => boolean][] = [
    ['same Google listing', (l) => !!l.metadata?.placeId && b.placeIds.includes(l.metadata.placeId)],
    ['same website', (l) => !!host && ownHost(l.websiteUri) === host],
    ['same phone', (l) => [l.phoneNumbers?.primaryPhone, ...(l.phoneNumbers?.additionalPhones ?? [])].some((p) => phones.has(digits10(p)))],
    ['same name', (l) => sameName(b.name, l.title ?? '')],
  ]
  for (const [why, is] of tests) {
    const hits = all.filter((f) => is(f.location))
    if (hits.length === 1) return { kind: 'one', found: hits[0], why }
    if (hits.length > 1) return { kind: 'ask' }
  }
  if (all.length === 1 && relatedNames(b.name, all[0].location.title ?? '')) return { kind: 'one', found: all[0], why: 'the only profile on their account, with their name' }
  return { kind: 'ask' }
}

// ---------------------------------------------------------------------------
// The edits
// ---------------------------------------------------------------------------

/** What we've put on the profile before, so an edit is made once. */
export type Made = { website?: string | null; services?: string[]; towns?: string[]; photos?: string[]; posts?: string[] }

export type Edit = {
  field: 'websiteUri' | 'serviceItems' | 'serviceArea'
  body: Partial<GLocation>
  /** For the owner's notice and the board. */
  what: string
  from: string | null
  /** Folded into Made once Google takes it. */
  made: Made
}
export type Left = { field: Edit['field']; why: string }

/** The website button. Set once per address of ours: if it's something else after that, somebody chose that. */
export function websiteEdit(l: GLocation, site: string | null, made: Made): Edit | Left | null {
  const want = ownHost(site)
  if (!site || !want) return { field: 'websiteUri', why: 'Their website isn’t live yet.' }
  const has = ownHost(l.websiteUri)
  if (has === want) return null
  if (made.website && ownHost(made.website) === want) return { field: 'websiteUri', why: `The website was changed to ${l.websiteUri || 'nothing'} after we set it. Left alone.` }
  return {
    field: 'websiteUri',
    body: { websiteUri: site },
    what: `Website button set to ${want}`,
    from: l.websiteUri || null,
    made: { website: site },
  }
}

/** Compared without case, punctuation, plurals or filler, so "Gutter cleaning" and "gutter_cleaning" are one service. */
export const serviceKey = (s: string): string =>
  s
    .toLowerCase()
    .replace(/^job_type_id:/, '')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((w) => w && !['and', 'the', 'service', 'services', 'of', 'a'].includes(w))
    .map((w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w))
    .sort()
    .join(' ')

/** Claims about the business we never publish for it, prices, contact details and anything that isn't words. */
const NOT_FOR_GOOGLE = /\b(?:licen[sc]ed|licen[sc]es?|insured|insurance|bonded|certified|certifications?|accredited|guarantee[ds]?|warrant(?:y|ies)|discounts?|financing)\b|\$|\d+\s?%|https?:|www\.|@|\(?\d{3}\)?[\s.-]?\d{3}[\s.-]\d{4}/i
export const publishable = (s: string): boolean => !!s.trim() && !NOT_FOR_GOOGLE.test(s)

const MAX_SERVICE_NAME = 120
const MAX_NEW_SERVICES = 20

export function servicesEdit(l: GLocation, ours: string[], made: Made): Edit | Left | null {
  const have = l.serviceItems ?? []
  const keys = new Set([...have.map((i) => serviceKey(i.structuredServiceItem?.serviceTypeId ?? i.freeFormServiceItem?.label?.displayName ?? '')), ...(made.services ?? []).map(serviceKey)])
  const add: string[] = []
  for (const raw of ours) {
    const name = raw.trim().replace(/\s+/g, ' ')
    const key = serviceKey(name)
    if (!key || keys.has(key) || name.length > MAX_SERVICE_NAME || !publishable(name)) continue
    keys.add(key)
    add.push(name[0].toUpperCase() + name.slice(1))
    if (add.length >= MAX_NEW_SERVICES) break
  }
  if (!add.length) return null
  if (l.metadata?.canModifyServiceList === false) return { field: 'serviceItems', why: 'Google doesn’t offer a service list for their category.' }
  const category = l.categories?.primaryCategory?.name
  if (!category) return { field: 'serviceItems', why: 'The profile has no category yet.' }
  return {
    field: 'serviceItems',
    // The whole list goes back, theirs first and untouched: Google replaces what's there.
    body: { serviceItems: [...have, ...add.map((displayName) => ({ freeFormServiceItem: { category, label: { displayName, languageCode: 'en' } } }))] },
    what: `Added ${add.length} service${add.length === 1 ? '' : 's'}: ${add.join(', ')}`,
    from: null,
    made: { services: [...(made.services ?? []), ...add] },
  }
}

const townKey = (s: string) =>
  s
    .toLowerCase()
    .replace(/,?\s*(?:usa|united states)$/, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
/** Google's limit on a profile's service area. */
export const MAX_TOWNS = 20

/** Their towns that aren't on the profile and that we haven't added before, in their order, as many as still fit. */
export function townsToAdd(l: GLocation, ours: string[], made: Made): string[] {
  const have = l.serviceArea?.places?.placeInfos ?? []
  const keys = [...have.map((p) => townKey(p.placeName ?? '')), ...(made.towns ?? []).map(townKey)].filter(Boolean)
  // "Boston" is on there as "Boston, MA".
  const known = (t: string) => keys.some((k) => k === t || k.startsWith(`${t} `) || t.startsWith(`${k} `))
  const out: string[] = []
  for (const raw of ours) {
    const key = townKey(raw)
    if (!key || known(key)) continue
    keys.push(key)
    out.push(raw.trim())
  }
  return out.slice(0, Math.max(0, MAX_TOWNS - have.length))
}

/** `places`: the towns Google knows, found by the caller. Only a profile that already works by service area: giving a storefront one can send it back to verification. */
export function serviceAreaEdit(l: GLocation, places: { placeId: string; placeName: string; town: string }[], made: Made): Edit | Left | null {
  const area = l.serviceArea
  if (!area?.businessType || area.businessType === 'BUSINESS_TYPE_UNSPECIFIED') return { field: 'serviceArea', why: 'The profile shows an address and no service area. Add towns by hand if they travel to customers.' }
  const have = area.places?.placeInfos ?? []
  const ids = new Set(have.map((p) => p.placeId))
  const add = places.filter((p) => !ids.has(p.placeId) && !!ids.add(p.placeId)).slice(0, Math.max(0, MAX_TOWNS - have.length))
  if (!add.length) return null
  return {
    field: 'serviceArea',
    body: { serviceArea: { ...area, places: { placeInfos: [...have, ...add.map(({ placeId, placeName }) => ({ placeId, placeName }))] } } },
    what: `Added ${add.length} town${add.length === 1 ? '' : 's'}: ${add.map((p) => p.town).join('; ')}`,
    from: null,
    made: { towns: [...(made.towns ?? []), ...add.map((p) => p.town)] },
  }
}

/** Fields Google shows differently from the owner's version, or an edit still in flight: not ours to touch now. */
export function heldFields(u: { diffMask?: string; pendingMask?: string } | null): Set<string> {
  return new Set([u?.diffMask, u?.pendingMask].flatMap((m) => (m ?? '').split(',')).map((f) => f.trim().split('.')[0]).filter(Boolean))
}

// ---------------------------------------------------------------------------
// Photos and the weekly update
// ---------------------------------------------------------------------------

export const PHOTOS_PER_RUN = 3
/** Google's floor for a photo. */
export const MIN_PHOTO_BYTES = 10_240

export const POST_EVERY_MS = 7 * 86_400_000
/** A little under a week, so a daily run lands on the same day each week. */
export const postDue = (lastAt: string | null | undefined, now: number): boolean => !lastAt || now - Date.parse(lastAt) >= POST_EVERY_MS - 6 * 3_600_000

const GUIDE = /^\/(?:blog|guides|resources|articles)\/[^/]+\/?$/

/** The guides in a site's sitemap, newest first; only pages on that site. */
export function guidesIn(sitemap: string, site: string): string[] {
  const host = ownHost(site)
  if (!host) return []
  const rows = [...sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)].flatMap(([, u]) => {
    const loc = u.match(/<loc>\s*([^<\s]+)\s*<\/loc>/)?.[1]?.replace(/&amp;/g, '&')
    try {
      const url = new URL(loc ?? '')
      return url.protocol === 'https:' && ownHost(url.href) === host && GUIDE.test(url.pathname) ? [{ url: url.href, at: u.match(/<lastmod>\s*([^<\s]+)/)?.[1] ?? '' }] : []
    } catch {
      return []
    }
  })
  return rows.sort((a, b) => b.at.localeCompare(a.at)).map((r) => r.url)
}

const unescape = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_m, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_m, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')

function metaOf(html: string, key: string): string {
  for (const [tag] of html.matchAll(/<meta\s[^>]*>/gi)) {
    if (!new RegExp(`\\b(?:name|property)\\s*=\\s*["']${key}["']`, 'i').test(tag)) continue
    const m = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i)
    if (m) return unescape(m[1] ?? m[2] ?? '').trim()
  }
  return ''
}

export type Post = { url: string; summary: string; image: string | null }

/**
 * One guide as an update: its title and its own description, with a Learn more button to it. Null when the
 * page doesn't say enough, or says something we don't put on a client's profile (a price, a phone number,
 * a claim about a license).
 */
export function postFrom(url: string, html: string): Post | null {
  const title = (metaOf(html, 'og:title') || unescape(html.match(/<title[^>]*>([^<]*)/i)?.[1] ?? '')).split(/\s[|·]\s/)[0].trim()
  const about = (metaOf(html, 'description') || metaOf(html, 'og:description')).trim()
  if (title.length < 8 || about.length < 40) return null
  const summary = `${title}${/[.!?]$/.test(title) ? '' : '.'}\n\n${about}`
  if (summary.length > 1400 || !publishable(summary)) return null
  let image: string | null = null
  try {
    const img = new URL(metaOf(html, 'og:image'), url)
    if (img.protocol === 'https:' && /\.(?:jpe?g|png)$/i.test(img.pathname)) image = img.href
  } catch {
    // no picture: the post goes without one
  }
  return { url, summary, image }
}

// ---------------------------------------------------------------------------
// The change log and the owner's notice
// ---------------------------------------------------------------------------

export type Change = { at: string; what: string; /** What the profile said before, from Google: dropped after 30 days. */ from: string | null; by: string | null; noticedAt: string | null }

const KEEP_CONTENT_MS = 30 * 86_400_000

/** Google's rule: nothing the API returned is kept over 30 days. What we did ourselves stays. */
export function pruneChanges(changes: Change[], now: number): Change[] {
  return changes.slice(-60).map((c) => (c.from && now - Date.parse(c.at) > KEEP_CONTENT_MS ? { ...c, from: null } : c))
}

/** One email for whatever they haven't been told yet. */
export function noticeFor(o: { first: string; business: string; changes: Change[]; page: string }): { subject: string; body: string } | null {
  const fresh = o.changes.filter((c) => !c.noticedAt)
  if (!fresh.length) return null
  const lines = fresh.map((c) => `- ${c.what}${c.from ? ` (it was ${c.from})` : ''}`)
  return {
    subject: `We updated your Google profile: ${o.business}`,
    body: `Hi ${o.first || 'there'},\n\nHere's what we just changed on the Google Business Profile for ${o.business}, as you asked us to when you connected it:\n\n${lines.join('\n')}\n\nGoogle can take a few days to show a change. If anything looks wrong, reply to this email and we'll fix it.\n\nTo stop these updates, disconnect any time here: ${o.page}\n\nGenisys`,
  }
}

// ---------------------------------------------------------------------------
// Google's refusals, in plain words
// ---------------------------------------------------------------------------

export type Trouble = 'not_approved' | 'signed_out' | 'busy' | 'other'

export function troubleOf(status: number, message: string): { kind: Trouble; text: string } {
  if (/invalid_grant/i.test(message) || status === 401) return { kind: 'signed_out', text: 'Google has ended this connection. The owner needs to connect again.' }
  // A project without access has a quota of 0, which Google reports as "too many requests"; one whose APIs are off says so.
  if (/quota_limit_value["':\s]+0\b|limit['"]?:?\s*0\b|has not been used in project|is disabled|SERVICE_DISABLED/i.test(message)) return { kind: 'not_approved', text: 'Google hasn’t opened the Business Profile API to us yet.' }
  if (status === 429 || status >= 500) return { kind: 'busy', text: 'Google was busy. The Hub tries again later.' }
  return { kind: 'other', text: message.slice(0, 300) || `Google answered ${status}.` }
}
