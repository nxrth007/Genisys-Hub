/**
 * Clients' real Google reviews for the websites we built: the rules, with no database or network
 * (src/lib/site-reviews.ts does the work).
 *
 * Until 2026-12-30 each site asked Google itself, through Lovable's Google Maps connector, meaning to
 * keep the answer a day. Lovable's hosting refuses the shared cache that relied on, so nearly every visit
 * paid for a new lookup: 1,544 Lovable credits on ten sites in two weeks. Now the Hub asks Google, once a
 * day per client, and the sites ask the Hub, which costs nothing.
 */

const HOUR = 60 * 60_000
/** How long an answer from Google is used before asking again. */
export const REVIEWS_FRESH_MS = 24 * HOUR
/** After a lookup that failed (or found no listing to ask about), how long before trying again. */
export const REVIEWS_RETRY_MS = HOUR
/** While Google isn't answering, the last answer stays up this long; then the site shows no review cards. */
export const REVIEWS_KEEP_MS = 72 * HOUR
/** The most lookups in a day, whatever happens: a bug here must never run up a bill again. */
export const REVIEWS_DAILY_CAP = 200

export type SiteReview = {
  rating?: number
  relativePublishTimeDescription?: string
  text?: { text: string }
  originalText?: { text: string }
  googleMapsUri?: string
  authorAttribution?: { displayName?: string; uri?: string; photoUri?: string }
}

/** Google's own Place Details shape, so a site reads it as it read Google. Empty = nothing to show. */
export type SitePlace = { id?: string; rating?: number; userRatingCount?: number; googleMapsUri?: string; reviews?: SiteReview[] }

/** What's kept per client. placeId: set by a person or found when their site was built. */
export type SavedReviews = { placeId: string | null; by: string | null; place: SitePlace | null; readAt: string | null; triedAt: string | null; error: string | null }

export const NO_REVIEWS: SavedReviews = { placeId: null, by: null, place: null, readAt: null, triedAt: null, error: null }

export const isPlaceId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9_-]{16,400}$/.test(s)

/** Google's "write a review" page for a listing. */
export const writeReviewUrl = (placeId: string) => `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`

export function parseSaved(raw: string | null | undefined): SavedReviews {
  try {
    const v = JSON.parse(raw ?? '') as Partial<SavedReviews> | null
    return v && typeof v === 'object' && !Array.isArray(v) ? { ...NO_REVIEWS, ...v, placeId: isPlaceId(v.placeId) ? v.placeId : null } : NO_REVIEWS
  } catch {
    return NO_REVIEWS
  }
}

const since = (iso: string | null, now: number) => {
  const t = Date.parse(iso ?? '')
  return Number.isFinite(t) ? now - t : Infinity
}

/** Time to ask Google? Once a day; an hour after a try that failed. */
export const reviewsDue = (s: SavedReviews, now: number) => since(s.readAt, now) >= REVIEWS_FRESH_MS && since(s.triedAt, now) >= REVIEWS_RETRY_MS

/** What the site gets now: the last answer while it's recent enough, else nothing. */
export const reviewsShown = (s: SavedReviews, now: number): SitePlace => (s.place && since(s.readAt, now) < REVIEWS_KEEP_MS ? s.place : {})

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
const obj = (v: unknown) => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {})
const words = (v: unknown) => {
  const text = str(obj(v).text)
  return text ? { text } : undefined
}

/** Google's answer with only what a site shows, word for word. */
export function placeFrom(raw: unknown, placeId: string): SitePlace {
  const p = obj(raw)
  return {
    id: str(p.id) ?? placeId,
    rating: num(p.rating),
    userRatingCount: num(p.userRatingCount),
    googleMapsUri: str(p.googleMapsUri),
    reviews: (Array.isArray(p.reviews) ? p.reviews : []).map((r: unknown) => {
      const v = obj(r)
      const a = obj(v.authorAttribution)
      return {
        rating: num(v.rating),
        relativePublishTimeDescription: str(v.relativePublishTimeDescription),
        text: words(v.text),
        originalText: words(v.originalText),
        googleMapsUri: str(v.googleMapsUri),
        authorAttribution: { displayName: str(a.displayName), uri: str(a.uri), photoUri: str(a.photoUri) },
      }
    }),
  }
}
