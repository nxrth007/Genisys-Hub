/**
 * A client's website as the Sites page shows it. Pure (no imports) so it is
 * unit-tested; src/lib/sites.ts does the queries.
 *
 * live: the Clients page has the site we built (Client.siteUrl), the same
 * link that files their toll-free texting verification. Otherwise the
 * website stage of their journey says whether it's being built or blocked.
 */

export type SiteStatus = 'live' | 'building' | 'blocked' | 'needs_site'

export function siteStatus(c: { siteUrl: string | null | undefined; websiteStage?: string | null }): SiteStatus {
  if (c.siteUrl?.trim()) return 'live'
  if (c.websiteStage === 'in_progress') return 'building'
  if (c.websiteStage === 'blocked') return 'blocked'
  return 'needs_site'
}

export const SITE_STATUS_LABEL: Record<SiteStatus, string> = {
  live: 'Site live',
  building: 'Being built',
  blocked: 'Build blocked',
  needs_site: 'Needs a site',
}

const JOINERS = new Set(['and', 'or', 'of', '&'])

/**
 * The client's own name (the person, from the onboarding form) as the Sites folders show it: spaces
 * tidied, and a word typed all lower or all upper case capitalised ("Clyde hilliker" → "Clyde
 * Hilliker"), joiners left alone ("Fadi Kahlil and Chris Cepeda"). Null when blank.
 */
export function personName(raw: string | null | undefined): string | null {
  const words = (raw ?? '').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (!words.length) return null
  return words
    .map((w) => (JOINERS.has(w.toLowerCase()) ? w.toLowerCase() : w === w.toLowerCase() || w === w.toUpperCase() ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w))
    .join(' ')
}

/** "https://www.acmeroofing.com/" → "acmeroofing.com". */
export function siteHost(url: string | null | undefined): string {
  if (!url?.trim()) return ''
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** A link that opens: "acmeroofing.com" → "https://acmeroofing.com". */
export function siteHref(url: string): string {
  return /^https?:\/\//i.test(url) ? url : `https://${url}`
}

/**
 * The folder's "Open Genisys Sub-Account": straight into their sub-account, on its Dashboard (where
 * the entrance's Enter lands). Without ?enter=1, so Genisys OS's entrance splash
 * (src/components/genisys-os/enter-splash.tsx) doesn't play.
 */
export function subAccountHref(accountId: string): string {
  return `/genisys-os/${encodeURIComponent(accountId)}/dashboard`
}

const ORDER: Record<SiteStatus, number> = { blocked: 0, needs_site: 1, building: 2, live: 3 }

/** Folders that need a site first (blocked, not started, being built), then live ones; by name within each. */
export function sortFolders<T extends { status: SiteStatus; name: string }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.name.localeCompare(b.name))
}

/** The Sites page's view pills, in order. The one showing rides in the URL as ?view=, so a folder's "All sites" and the browser's Back return to it. */
export const SITE_VIEWS = ['all', 'recent', 'needs', 'live', 'number', 'texting', 'google', 'stripe'] as const
export type SiteView = (typeof SITE_VIEWS)[number]

/** ?view= read back: anything that isn't one of the pills (missing, repeated, typed by hand) is All. */
export function parseSiteView(raw: unknown): SiteView {
  return typeof raw === 'string' && (SITE_VIEWS as readonly string[]).includes(raw) ? (raw as SiteView) : 'all'
}

/** The Sites page on a view: plain /sites for All. */
export function sitesHref(view: SiteView): string {
  return view === 'all' ? '/sites' : `/sites?view=${view}`
}

/** One folder, opened from a view: carries the view so its "All sites" link returns to it. */
export function folderHref(clientId: string, view: SiteView): string {
  const path = `/sites/${encodeURIComponent(clientId)}`
  return view === 'all' ? path : `${path}?view=${view}`
}

/** How far back the Sites page's "Most Recent" view looks. */
export const RECENT_DAYS = 7

/**
 * The Sites page's "Most Recent" view: clients whose first onboarding form arrived in the last
 * {@link RECENT_DAYS} days (ClientIntake.receivedAt, not a later edit), newest first. A client
 * with no onboarding form on file isn't in it.
 */
export function recentlyOnboarded<T extends { onboardedAt: string | null }>(rows: T[], now: number, days = RECENT_DAYS): T[] {
  const since = now - days * 86_400_000
  const at = (r: T) => (r.onboardedAt ? Date.parse(r.onboardedAt) : NaN)
  // No upper bound: the form's own submittedAt can run a few seconds ahead of the Hub's clock.
  return rows.filter((r) => at(r) >= since).sort((a, b) => at(b) - at(a))
}

export type StageFacts = {
  /** The Clients page has the site link. */
  siteLive: boolean
  /** A GHL sub-account is linked to the client. */
  ghlLinked: boolean
  /** Their Genisys OS sub-account: when it was made, and whether it's archived. Null without one. */
  hellLevel?: { createdAt: string; archived: boolean } | null
  /** An onboarding form came in for the client. */
  hasIntake: boolean
  /** The site number's toll-free texting verification, when it has one: none | pending | in_review | approved | rejected. */
  texting: string | null
}

/**
 * A journey stage as the folder shows it. Clients from before the journey
 * tracker have no stage rows, so what the Hub knows wins: a site link means
 * the website is done, an approved toll-free number means texting is
 * registered, and so on. A stage with no row and no fact says "none" (No
 * record) rather than "Not started".
 */
export function stageView(stage: string, row: { status: string; note: string | null; updatedAt: string | null }, f: StageFacts): { status: string; note: string | null } {
  if (stage === 'website' && f.siteLive) return { status: 'done', note: row.status === 'done' ? row.note : 'Site link is on the Clients page' }
  if (stage === 'a2p' && f.texting && f.texting !== 'none') {
    if (f.texting === 'approved') return { status: 'done', note: 'Toll-free texting approved' }
    if (f.texting === 'rejected') return { status: 'blocked', note: 'Toll-free texting verification rejected' }
    return { status: 'in_progress', note: 'Toll-free texting verification is with Twilio' }
  }
  if (stage === 'subaccount' && f.ghlLinked && row.status !== 'done') return { status: 'done', note: 'GHL sub-account linked' }
  // Genisys OS only (new clients since 2026-11-13): no GHL sub-account is made for them, so
  // the GHL row isn't waiting on anyone, whatever its old "create it in GHL" note says.
  if (stage === 'subaccount' && !f.ghlLinked && f.hellLevel && !f.hellLevel.archived && row.status !== 'done') {
    return { status: 'not_needed', note: 'Genisys OS only: no GHL sub-account' }
  }
  if (stage === 'intake' && f.hasIntake && row.status !== 'done') return { status: 'done', note: 'Onboarding form received' }
  if (!row.updatedAt && row.status === 'pending') return { status: 'none', note: null }
  return { status: row.status, note: row.note }
}

/**
 * The Genisys OS sub-account as a Status row, listed just before the GHL one. It isn't a
 * journey stage: the Hub knows it from the sub-account itself (made at onboarding).
 */
export function hellLevelStage(hl: StageFacts['hellLevel']): { status: string; note: string | null } {
  if (!hl) return { status: 'none', note: null }
  if (hl.archived) return { status: 'none', note: 'Archived in Genisys OS' }
  const made = new Date(hl.createdAt)
  const day = Number.isNaN(made.getTime()) ? '' : made.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })
  return { status: 'done', note: day ? `Set up ${day}` : 'Set up' }
}

const statusDay = (iso: string | null | undefined): string => {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' }) : ''
}

const statusPhone = (n: string): string => {
  const d = n.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : n
}

/**
 * "Domain purchased" as a Status row (Alex, 2026-11-14): a domain in their Genisys OS Domains (bought
 * through the Hub, transferred in, already in Genisys's Porkbun, or registered elsewhere), Forge's
 * domain question, or failing those the site link's own domain.
 */
export function domainStage(f: {
  domains: { name: string; origin: string; status: string; createdAt: string }[]
  question: { status: string; name: string | null; detail: string | null } | null
  /** The site link's domain when it's their own (not a lovable.app address). */
  siteHost: string | null
}): { status: string; note: string | null } {
  const held = f.domains.filter((d) => d.status !== 'failed')
  const d = held.find((x) => x.status === 'active') ?? held[0]
  if (d) {
    if (d.status !== 'active') return { status: 'in_progress', note: `${d.name}: ${d.origin === 'transfer' ? 'transfer' : 'purchase'} still going through` }
    const how = d.origin === 'bought' ? `bought ${statusDay(d.createdAt)}`.trim() : d.origin === 'transfer' ? 'transferred in' : d.origin === 'external' ? 'registered outside the Hub' : 'in Genisys’s Porkbun'
    return { status: 'done', note: `${d.name}, ${how}` }
  }
  const q = f.question?.status
  if (q === 'buying') return { status: 'in_progress', note: `Buying ${f.question?.name ?? 'their domain'}` }
  if (q === 'failed') return { status: 'blocked', note: f.question?.detail ?? 'The purchase didn’t go through' }
  // Not in their Genisys OS Domains, so where it's registered isn't known here (often Genisys's Porkbun).
  if (f.siteHost) return { status: 'done', note: `${f.siteHost}, their site’s domain` }
  if (q === 'awaiting_approval') return { status: 'pending', note: 'Waiting on a pick in the Office or “Domain for the site” below' }
  if (q === 'declined') return { status: 'pending', note: 'None of the suggestions was picked' }
  return { status: 'pending', note: null }
}

/** GHL's toll-free registration for a number in GHL, in words (src/lib/ghl-number/register-plan.ts). */
const GHL_REGISTRATION: Record<string, string> = {
  none: 'isn’t filed yet',
  waiting_site: 'waits for the live site',
  queued: 'is queued',
  review: 'waits on a review in the Office',
  submitted: 'is with GHL',
  held: 'is on hold',
  needs_human: 'needs a person',
}

/**
 * "Toll-Free Number Purchased & Verified" as a Status row (Alex, 2026-11-14): their Genisys OS
 * toll-free number and its texting verification, or a number bought in their GHL sub-account and GHL's
 * registration, or where Echo's number question stands.
 */
export function tollFreeStage(f: {
  number: { number: string; verificationStatus: string; verificationNote: string | null } | null
  ghl: { number: string; registration: string | null } | null
  request: { status: string; detail: string | null } | null
  ghlLinked: boolean
  /** Every number in their GHL sub-account shows GHL's "Verification Required" (the last GHL read). */
  ghlCantText?: boolean
  siteLive: boolean
}): { status: string; note: string | null } {
  if (f.number) {
    const n = statusPhone(f.number.number)
    const v = f.number.verificationStatus
    if (v === 'approved') return { status: 'done', note: `${n}: bought and verified` }
    if (v === 'rejected') return { status: 'blocked', note: `${n}: verification rejected${f.number.verificationNote ? ` (${f.number.verificationNote})` : ''}` }
    if (v === 'pending' || v === 'in_review') return { status: 'in_progress', note: `${n}: bought; Twilio is reviewing the verification` }
    return { status: 'in_progress', note: `${n}: bought; verification ${f.siteLive ? 'not filed yet' : 'is filed once the site is live'}` }
  }
  if (f.ghl) {
    const n = statusPhone(f.ghl.number)
    if (f.ghl.registration === 'approved') return { status: 'done', note: `${n} in GHL: bought and verified` }
    return { status: 'in_progress', note: `${n} in GHL: bought; its registration ${GHL_REGISTRATION[f.ghl.registration ?? 'none'] ?? `is ${(f.ghl.registration ?? '').replace(/_/g, ' ')}`}` }
  }
  const r = f.request?.status
  if (r === 'buying' || r === 'ghl_working') return { status: 'in_progress', note: 'Buying it now' }
  if (r === 'awaiting_approval') return { status: 'pending', note: 'Waiting on a Yes in the Office or “Toll-free number for the site”' }
  if (r === 'awaiting_identity') return { status: 'blocked', note: 'Waiting on the owner’s ID check in GHL' }
  if (r === 'failed') return { status: 'blocked', note: f.request?.detail ?? 'The purchase didn’t go through' }
  if (r === 'declined') return { status: 'pending', note: 'Echo’s question was answered No' }
  if (f.ghlLinked && f.ghlCantText) return { status: 'pending', note: 'Their GHL number can’t text (Verification Required): Purchase and verify is in the toll-free card' }
  if (f.ghlLinked) return { status: 'none', note: 'None in Genisys OS; they may text from their GHL sub-account' }
  return { status: 'pending', note: null }
}

/** What a toll-free number's texting verification means for the site build, in a sentence. */
export function textingLine(o: { verificationStatus: string | null; verificationNote?: string | null; siteLive: boolean }): string {
  switch (o.verificationStatus) {
    case 'approved':
      return 'Texting approved: texts go out from this number.'
    case 'pending':
    case 'in_review':
      return 'Texting verification filed; Twilio is reviewing it (about 3 business days).'
    case 'rejected':
      return `Texting verification rejected${o.verificationNote ? `: ${o.verificationNote}` : ''}. Fix it and file again in Genisys OS.`
    case 'ghl':
      return 'This number is in GHL: texts and calls land in GHL, and its toll-free registration goes through GHL’s own form once the site is live.'
    default:
      return o.siteLive
        ? 'Texting verification not filed yet: the Hub files it within minutes of the site link going in.'
        : 'Texting verification is filed by itself once the site link is in (it needs the live site).'
  }
}
