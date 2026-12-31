import { prisma } from '@/lib/prisma'
import { listingVerdict, type MapsLookup } from '@/lib/gbp-plan'
import { gbpBoard, searchMapsListings } from '@/lib/gbp-setup'
import { readProfile } from '@/lib/hl/accounts'
import { googleReviewLinkFrom } from '@/lib/hl/google-profile-link'
import { publicBase } from '@/lib/hl/twilio'
import { placesApiKey } from '@/lib/places-key'
import { checkRateLimit } from '@/lib/rate-limit'
import { isPlaceId, parseSaved, placeFrom, REVIEWS_DAILY_CAP, reviewsDue, reviewsShown, type SavedReviews, type SitePlace } from '@/lib/site-reviews-plan'

/**
 * Clients' real Google reviews for the websites we built. The sites ask the Hub (GET
 * /api/public/site-reviews/<client id>, from their server); the Hub asks Google once a day per client,
 * with the Vault's "Places API (New)" key, and only when a site asks. Why it works this way, and the
 * timings: src/lib/site-reviews-plan.ts. Google's first 1,000 of these lookups a month are free.
 */

const PREFIX = 'site-reviews.'
const KEY = (clientId: string) => `${PREFIX}${clientId}`

/** The address a client's website reads its reviews from. */
export const siteReviewsUrl = (clientId: string) => `${publicBase()}/api/public/site-reviews/${clientId}`

const load = async (clientId: string) => parseSaved((await prisma.appSetting.findUnique({ where: { key: KEY(clientId) }, select: { value: true } }))?.value)

async function save(clientId: string, s: SavedReviews): Promise<void> {
  const key = KEY(clientId)
  const value = JSON.stringify(s)
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

/** The one listing a Maps search says is theirs; null when none is, or it can't be told which. */
function soleListing(lookup: MapsLookup | null | undefined): string | null {
  const v = listingVerdict(lookup)
  return v.kind === 'claim' && v.listings.length === 1 && isPlaceId(v.listings[0].placeId) ? v.listings[0].placeId : null
}

/** Their Google listing, from what the Hub already has: set for their site, in their review link, or on the Google Profiles board. */
async function knownListing(clientId: string, saved: SavedReviews): Promise<string | null> {
  if (saved.placeId) return saved.placeId
  const account = await prisma.hlAccount.findUnique({ where: { clientId }, select: { profile: true } })
  const linked = googleReviewLinkFrom(account ? readProfile(account.profile).reviewLink : null)?.placeId
  return linked ?? soleListing((await gbpBoard(clientId))?.state.lookup)
}

export const siteListing = async (clientId: string) => knownListing(clientId, await load(clientId))

/** The same, looking on Google Maps when the Hub doesn't know yet (two or three searches). Kept only when it's clearly theirs; changes nothing on their board. */
export async function findSiteListing(clientId: string): Promise<string | null> {
  const saved = await load(clientId)
  const known = await knownListing(clientId, saved)
  if (known) return known
  const board = await gbpBoard(clientId)
  if (!board) return null
  const placeId = soleListing(await searchMapsListings({ ...board.prefill, ...board.state.values }, board))
  if (placeId) await save(clientId, { ...saved, placeId, by: 'found on Google Maps' })
  return placeId
}

/** Ask Google for one listing. Counted against the day's cap. */
async function askGoogle(placeId: string, fields: string): Promise<Record<string, unknown>> {
  if (!checkRateLimit('site-reviews:google', REVIEWS_DAILY_CAP, 24 * 60 * 60_000).ok) throw new Error(`Stopped at ${REVIEWS_DAILY_CAP} Google lookups in a day.`)
  const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, {
    headers: { 'X-Goog-Api-Key': await placesApiKey(), 'X-Goog-FieldMask': fields },
    signal: AbortSignal.timeout(10_000),
  })
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } }
  if (!res.ok) throw new Error(data.error?.message || `Google answered ${res.status}.`)
  return data
}

const REVIEW_FIELDS = 'id,rating,userRatingCount,googleMapsUri,reviews'

async function refresh(clientId: string, saved: SavedReviews): Promise<SavedReviews> {
  const at = new Date().toISOString()
  let next: SavedReviews
  try {
    const placeId = await knownListing(clientId, saved)
    next = placeId
      ? { ...saved, place: placeFrom(await askGoogle(placeId, REVIEW_FIELDS), placeId), readAt: at, triedAt: at, error: null }
      : { ...saved, triedAt: at, error: 'The Hub doesn’t know which Google listing is theirs.' }
  } catch (err) {
    next = { ...saved, triedAt: at, error: err instanceof Error ? err.message : String(err) }
    console.error(`[site-reviews] ${clientId}: ${next.error}`)
  }
  await save(clientId, next)
  return next
}

/** One lookup at a time per client, however many visitors arrive at once. */
const asking = new Map<string, Promise<SavedReviews>>()

/** What a client's website shows now. Null when there's no such client. */
export async function siteReviews(clientId: string): Promise<SitePlace | null> {
  let saved = await load(clientId)
  if (reviewsDue(saved, Date.now())) {
    if (!(await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } }))) return null
    let job = asking.get(clientId)
    if (!job) {
      job = refresh(clientId, saved).finally(() => asking.delete(clientId))
      asking.set(clientId, job)
    }
    saved = await job
  }
  return reviewsShown(saved, Date.now())
}

export type SiteReviewsRow = { clientId: string; client: string; placeId: string | null; by: string | null; rating: number | null; count: number | null; reviews: number; readAt: string | null; triedAt: string | null; error: string | null }

/** Every client whose site has asked, and when Google last answered. */
export async function siteReviewsList(): Promise<SiteReviewsRow[]> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { key: true, value: true } })
  const ids = rows.map((r) => r.key.slice(PREFIX.length))
  const names = new Map((await prisma.client.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]))
  return rows
    .map((r, i) => {
      const s = parseSaved(r.value)
      return {
        clientId: ids[i],
        client: names.get(ids[i]) ?? '(deleted)',
        placeId: s.placeId ?? s.place?.id ?? null,
        by: s.by,
        rating: s.place?.rating ?? null,
        count: s.place?.userRatingCount ?? null,
        reviews: s.place?.reviews?.length ?? 0,
        readAt: s.readAt,
        triedAt: s.triedAt,
        error: s.error,
      }
    })
    .sort((a, b) => a.client.localeCompare(b.client))
}

/** A person says which Google listing is theirs. Answers with the listing as Google has it, so they can check it's the right one. */
export async function setSiteListing(clientId: string, placeId: string, by: string): Promise<{ ok: true; listing: { name: string; address: string; phone: string; website: string } } | { ok: false; error: string }> {
  if (!isPlaceId(placeId)) return { ok: false, error: 'That isn’t a Google place ID.' }
  if (!(await prisma.client.findUnique({ where: { id: clientId }, select: { id: true } }))) return { ok: false, error: 'Client not found.' }
  let p: Record<string, unknown>
  try {
    p = await askGoogle(placeId, 'id,displayName,formattedAddress,nationalPhoneNumber,websiteUri')
  } catch (err) {
    return { ok: false, error: `Google didn’t answer for that listing: ${err instanceof Error ? err.message : String(err)}` }
  }
  // A new listing starts clean, so the last one's reviews never show on this site.
  await save(clientId, { placeId, by, place: null, readAt: null, triedAt: null, error: null })
  const text = (v: unknown) => (typeof v === 'string' ? v : '')
  return { ok: true, listing: { name: text((p.displayName as { text?: unknown } | undefined)?.text), address: text(p.formattedAddress), phone: text(p.nationalPhoneNumber), website: text(p.websiteUri) } }
}
