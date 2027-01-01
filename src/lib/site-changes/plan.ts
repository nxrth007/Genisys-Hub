import { z } from 'zod'

/**
 * Sites → Changes Board: the rules, kept pure so they're tested without Gmail, GHL, Claude or a
 * database (tests/site-changes.test.mjs). ./scan.ts reads alex@leadgenisys.com's email and the
 * texts clients send to Lead Genisys's GHL line once a day, asks Claude which messages ask for a
 * change to the client's website, and writes each change as a SiteChangeTicket. ./board.ts serves
 * the board. Nothing here changes a website: Implement (./implement-plan.ts) does, a press at a time.
 */

// ---------------------------------------------------------------------------
// Statuses and columns
// ---------------------------------------------------------------------------

/** working and review are Implement's (./implement.ts): Send to Lovable → Lovable working → Check it. */
export const STATUSES = ['new', 'todo', 'working', 'review', 'done', 'parked'] as const
export type TicketStatus = (typeof STATUSES)[number]
export const isStatus = (v: unknown): v is TicketStatus => typeof v === 'string' && (STATUSES as readonly string[]).includes(v)

export const PARK_REASONS = ['needs_info', 'not_a_change', 'duplicate', 'other'] as const
export type ParkReason = (typeof PARK_REASONS)[number]
export const isParkReason = (v: unknown): v is ParkReason => typeof v === 'string' && (PARK_REASONS as readonly string[]).includes(v)
export const PARK_LABEL: Record<ParkReason, string> = {
  needs_info: 'Needs info',
  not_a_change: 'Not a change',
  duplicate: 'Duplicate',
  other: 'Parked',
}

/** The board's columns, left to right. The Lovable steps show only once something is in them. */
export const COLUMNS: { status: TicketStatus; label: string; hint: string; always: boolean }[] = [
  { status: 'new', label: 'New', hint: 'Found by the scan or added by hand; nobody has looked yet.', always: true },
  { status: 'todo', label: 'To do', hint: 'A real change that should be made.', always: true },
  { status: 'working', label: 'Lovable working', hint: 'Sent to Lovable.', always: false },
  { status: 'review', label: 'Check it', hint: 'Lovable finished: check before it goes live.', always: false },
  { status: 'done', label: 'Done', hint: 'Made on the live site.', always: true },
  { status: 'parked', label: 'Parked', hint: 'Needs info from the client, not a change, or a duplicate.', always: true },
]

/** What a press may do to a ticket in each status. Parking needs a reason; anything can be reopened to To do. */
export function canMove(from: TicketStatus, to: TicketStatus): boolean {
  if (from === to) return false
  if (to === 'working' || to === 'review') return false // only Implement (./implement.ts) moves a ticket there
  return true
}

// ---------------------------------------------------------------------------
// Kinds, and the changes a person must look at first
// ---------------------------------------------------------------------------

export const KINDS = ['text', 'photos', 'contact_info', 'services', 'hours', 'business_name', 'design', 'new_page', 'remove', 'legal', 'domain', 'form_or_chat', 'other'] as const
export type ChangeKind = (typeof KINDS)[number]
export const KIND_LABEL: Record<ChangeKind, string> = {
  text: 'Wording',
  photos: 'Photos',
  contact_info: 'Contact info',
  services: 'Services',
  hours: 'Hours',
  business_name: 'Business name',
  design: 'Design',
  new_page: 'New page',
  remove: 'Remove',
  legal: 'Legal pages',
  domain: 'Domain',
  form_or_chat: 'Form or chat',
  other: 'Other',
}

/**
 * Why a person must look before this kind of change is made, or null. The site's name, phone and
 * legal pages are what toll-free verification checks, a domain can't be moved by the Hub, and the
 * form and chat on most sites are GHL's embeds, not the site's code.
 */
export function cautionFor(kind: ChangeKind | null, details: string): string | null {
  if (kind === 'business_name') return 'The business name on the site is what toll-free verification checks: change the Business Profile and the filing with it.'
  if (kind === 'legal') return 'The privacy and terms pages are what toll-free verification reads: a wrong edit can get a filing rejected.'
  if (kind === 'domain') return 'A domain change is done by hand in Lovable (it has no API for domains).'
  if (kind === 'form_or_chat') return 'The quote form and chat on most sites are GHL or Genisys OS embeds, not part of the site’s code.'
  if (kind === 'contact_info' && /\b(phone|number|call|text)\b/i.test(details)) {
    return 'A phone number on the site should be the business’s toll-free or Genisys OS number: check which number before changing it.'
  }
  return null
}

// ---------------------------------------------------------------------------
// Cleaning a message before Claude reads it
// ---------------------------------------------------------------------------

const ENTITIES: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", '#39': "'" }

/** An HTML-only email as plain text: style and script dropped, blocks become lines, entities decoded. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, code: string) => {
      const known = ENTITIES[code.toLowerCase()]
      if (known !== undefined) return known
      const n = code.startsWith('#x') || code.startsWith('#X') ? parseInt(code.slice(2), 16) : code.startsWith('#') ? parseInt(code.slice(1), 10) : NaN
      return Number.isFinite(n) ? String.fromCodePoint(n) : m
    })
}

/** Where a reply's quoted history starts: "On Mon, Dec 1, 2026 at 9:00 AM Alex <…> wrote:", Outlook's "From:" block, "-----Original Message-----". */
const QUOTE_START = [
  /^\s*On .{4,200}wrote:\s*$/im,
  /^\s*On .{4,120}\n.{0,120}wrote:\s*$/im,
  /^-{2,}\s*Original Message\s*-{2,}/im,
  /^_{8,}\s*$/m,
  /^\s*From:\s.+\n\s*(Sent|Date):\s/im,
  /^\s*Sent from my (iPhone|iPad|Android|Galaxy|Samsung|mobile)/im,
  /^\s*Get Outlook for /im,
]

/** The new part of an email: quoted history, "> " lines and the "-- " signature dropped, blank runs squeezed. */
export function newPart(body: string): string {
  let text = body.replace(/\r\n?/g, '\n')
  for (const re of QUOTE_START) {
    const m = re.exec(text)
    if (m && m.index > 0) text = text.slice(0, m.index)
  }
  const sig = text.search(/^-- ?$/m)
  if (sig > 0) text = text.slice(0, sig)
  return text
    .split('\n')
    .filter((l) => !/^\s*>/.test(l))
    .join('\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** At most this much of one message goes to Claude (and onto the card). */
export const MAX_MESSAGE_CHARS = 6000
export const clip = (s: string, max = MAX_MESSAGE_CHARS) => (s.length > max ? `${s.slice(0, max)}…` : s)

// ---------------------------------------------------------------------------
// Which emails are worth reading
// ---------------------------------------------------------------------------

/** Our own people: their email is never a client's, though a forward from them can carry one. */
export const TEAM_DOMAINS = ['leadgenisys.com', 'trustware.io', 'peakfinitylabs.com']

/** The part before @ of a robot's address: noreply, notifications, mailer-daemon... */
const AUTOMATED_SENDER = /(^|[._+-])(no-?reply|do-?not-?reply|donotreply|notifications?|notify|mailer-daemon|postmaster|bounces?|alerts?|newsletters?|marketing|receipts?|invoices?)([._+-]|$)/i
/** Services that email Alex a lot and never on a client's behalf. */
const SERVICE_DOMAINS = /(^|\.)(google\.com|stripe\.com|github\.com|lovable\.dev|render\.com|gohighlevel\.com|leadconnectorhq\.com|msgsndr\.com|twilio\.com|porkbun\.com|slack\.com|whop\.com|facebookmail\.com|linkedin\.com|intuit\.com|godaddy\.com|anthropic\.com|openai\.com|x\.ai|notion\.so|calendly\.com|zoom\.us|apple\.com|amazon\.com|paypal\.com|squareup\.com|bing\.com|microsoft\.com|yelp\.com|angi\.com|thumbtack\.com)$/i

export type MailHeaders = { from: string; listUnsubscribe?: string | null; precedence?: string | null; autoSubmitted?: string | null }

/** A mailing, a receipt or a robot: never a client asking for a change. */
export function isAutomated(h: MailHeaders): boolean {
  const from = emailKey(h.from)
  const domain = from.split('@')[1] ?? ''
  if (h.listUnsubscribe) return true
  if (h.precedence && /^(bulk|list|junk)$/i.test(h.precedence.trim())) return true
  if (h.autoSubmitted && !/^no$/i.test(h.autoSubmitted.trim())) return true
  if (SERVICE_DOMAINS.test(domain)) return true
  return AUTOMATED_SENDER.test(from.split('@')[0] ?? '')
}

export const isTeamEmail = (email: string) => TEAM_DOMAINS.includes((email.trim().toLowerCase().split('@')[1] ?? ''))

/** Words a website change request almost always has. An email from someone who isn't a known client needs one to be read. */
const SITE_WORDS = /\b(web ?site|site|web ?page|page|home ?page|logo|photos?|pictures?|pics?|images?|gallery|banner|header|footer|menu|wording|typo|spell|hours|services?|about us|reviews?|testimonials?|domain|url|link)\b/i
export const mentionsSite = (text: string) => SITE_WORDS.test(text)

// ---------------------------------------------------------------------------
// Whose message is it
// ---------------------------------------------------------------------------

export const emailKey = (raw: string | null | undefined): string => {
  const m = /[^\s<>"',;]+@[^\s<>"',;]+\.[a-z]{2,}/i.exec(raw ?? '')
  return m ? m[0].toLowerCase() : ''
}

const FREE_MAIL = /^(gmail|googlemail|yahoo|ymail|myyahoo|hotmail|outlook|live|msn|icloud|me|mac|aol|comcast|att|sbcglobal|verizon|protonmail|proton|gmx|mail|zoho|cox|charter|spectrum|bellsouth|earthlink|frontier|windstream)\./i

/** A site's host without www: "https://www.Acme.org/x" → "acme.org". */
export function hostOf(url: string | null | undefined): string {
  const s = (url ?? '').trim().toLowerCase()
  if (!s) return ''
  return s.replace(/^[a-z]+:\/\//, '').split(/[/?#:]/)[0].replace(/^www\./, '')
}

export type ClientContacts = { clientId: string; emails: (string | null | undefined)[]; siteUrl: string | null }

/**
 * Email address (and the client's own site domain) → the clients it belongs to. Free-mail domains
 * never match by domain, our own people never match at all, and a site on lovable.app isn't theirs.
 */
export function emailIndex(clients: ClientContacts[]): { byEmail: Map<string, string[]>; byDomain: Map<string, string[]> } {
  const byEmail = new Map<string, string[]>()
  const byDomain = new Map<string, string[]>()
  const add = (map: Map<string, string[]>, key: string, id: string) => {
    const list = map.get(key) ?? []
    if (!list.includes(id)) list.push(id)
    map.set(key, list)
  }
  for (const c of clients) {
    for (const raw of c.emails) {
      const e = emailKey(raw)
      if (!e || isTeamEmail(e)) continue
      add(byEmail, e, c.clientId)
      const domain = e.split('@')[1]
      if (domain && !FREE_MAIL.test(domain)) add(byDomain, domain, c.clientId)
    }
    const host = hostOf(c.siteUrl)
    if (host && !/(lovable\.app|lovableproject\.com|onrender\.com)$/.test(host)) add(byDomain, host, c.clientId)
  }
  return { byEmail, byDomain }
}

/** The one client an email address belongs to; null when it's nobody's or two clients' (never guessed). */
export function clientForEmail(index: ReturnType<typeof emailIndex>, from: string): string | null {
  const e = emailKey(from)
  if (!e || isTeamEmail(e)) return null
  const exact = index.byEmail.get(e)
  if (exact) return exact.length === 1 ? exact[0] : null
  const byDomain = index.byDomain.get(e.split('@')[1] ?? '')
  return byDomain?.length === 1 ? byDomain[0] : null
}

// ---------------------------------------------------------------------------
// What Claude reads and answers
// ---------------------------------------------------------------------------

export type RosterRow = { id: string; name: string; person: string | null; site: string | null }

/** The client list Claude picks from when the sender didn't match one (one line each). */
export function rosterText(rows: RosterRow[]): string {
  return rows
    .map((r) => [r.id, r.name, r.person ?? '', r.site ? hostOf(r.site) : ''].join(' | '))
    .join('\n')
}

export const SYSTEM = `You work for Lead Genisys, an agency that builds and runs websites for small home-services contractors (roofers, painters, cleaners, movers...). Each contractor is a "client". You read messages that reached the agency (emails to alex@leadgenisys.com, and texts clients send to the agency's phone line) and find every request to change something on the client's website.

A change request is anything the client wants added, removed, fixed or different on their website: wording, a typo, their phone or email or address on the site, services listed, service areas, hours, photos to use or swap, the logo, colors or layout, a new page or section, reviews to show, links, the business name.

Not a change request (return no changes):
- Questions, thanks, "looks great", scheduling a call, billing, cancelling, payments.
- Photos sent with no instruction ("here are pics of my work"): the agency already adds those to the site's work gallery automatically. Photos WITH an instruction ("use this as the main picture", "swap the roof photo for this") ARE a change.
- Leads, customers of the client, spam, sales pitches, newsletters, notifications.
- Things about Google Business Profile, ads, phone service or texting setup rather than the website.
- Something the agency says it will do; only what the client (or a team member passing on the client's words) asks for counts.

For each separate change, write:
- summary: one short imperative line a web designer can act on (e.g. "Change phone number in header and footer to (603) 555-0142"). Max 90 characters.
- details: everything needed to make the change exactly: the exact new wording, numbers, names, which photo (by attachment number), where on the page. Write it as instructions. Don't invent anything the message doesn't say; if something needed is missing, say what's missing.
- page: the page it's on if known (Home, About, Services, Gallery, Contact, Reviews, Whole site), else null.
- kind: the closest of the listed kinds. contact_info covers phone, email and address shown on the site.
- quote: the client's exact words that ask for it, copied verbatim (shortest span that carries the request).
- attachments: numbers of the attachments listed with the message that belong to this change, else [].
- confidence: 0 to 1, how sure you are this is a real request to change their website.

Split two different changes into two entries; keep one change that touches several pages as one entry. If the message is a follow-up that repeats a change already listed under "Open tickets for this client", don't list it again.

clientId: only when the message's sender is NOT already matched to a client: the id from the client list of the business the message is clearly about (name, person, website or details match), else null. Never guess from a weak hint.

why: one short line saying what the message is (e.g. "Asks to swap hero photo", "Thanks for the update; no change", "Stripe receipt").`

export const CHANGE_SCHEMA = z.object({
  changes: z.array(
    z.object({
      summary: z.string(),
      details: z.string(),
      page: z.string().nullable(),
      kind: z.enum(KINDS),
      quote: z.string(),
      attachments: z.array(z.number().int()),
      confidence: z.number(),
    }),
  ),
  clientId: z.string().nullable(),
  why: z.string(),
})
export type ChangeAnswer = z.infer<typeof CHANGE_SCHEMA>

/** One of a ticket's files: GHL's link (a text), where it is in Gmail (an email), or a support ticket's photo (SupportPhoto.id). */
export type Attachment = { name: string; mime: string; url?: string; gmail?: { messageId: string; attachmentId: string }; support?: string }

/** One thing for Claude to read: an email, or a client's new texts with the conversation before them. */
export type ScanItem = {
  source: 'email' | 'text'
  /** The Gmail message id, or the newest new GHL message id: tickets are keyed on it. */
  anchor: string
  threadRef: string | null
  clientId: string | null
  fromLabel: string
  receivedAt: string
  subject: string | null
  /** The new words (cleaned). For texts: the new texts, oldest first. */
  body: string
  /** Earlier texts in the conversation, oldest first, for context only. */
  earlier: { from: 'client' | 'agency'; at: string; text: string }[]
  attachments: Attachment[]
  /** Sent by our own people (a forward). */
  team: boolean
  /** The seen-ids it covers ("email:<id>", "text:<id>"), marked once Claude has read it. */
  keys: string[]
}

export type OpenTicket = { number: number; summary: string }

/** The per-message part of the prompt. */
export function itemText(item: ScanItem, clientName: string | null, open: OpenTicket[]): string {
  const lines: string[] = []
  lines.push(item.source === 'email' ? 'An email to alex@leadgenisys.com.' : 'Texts to the agency’s phone line.')
  lines.push(`From: ${item.fromLabel}${item.team ? ' (an agency team member, possibly passing on a client’s words)' : ''}`)
  lines.push(clientName ? `Sender matched to client: ${clientName}` : 'Sender not matched to a client.')
  lines.push(`Received: ${item.receivedAt}`)
  if (item.subject) lines.push(`Subject: ${item.subject}`)
  if (item.earlier.length) {
    lines.push('', 'Earlier in this conversation (context only, already handled):')
    for (const m of item.earlier) lines.push(`[${m.at}] ${m.from === 'client' ? 'Client' : 'Agency'}: ${m.text}`)
  }
  lines.push('', item.source === 'email' ? 'Message:' : 'New texts from the client:', item.body || '(no words)')
  if (item.attachments.length) {
    lines.push('', 'Attachments:')
    item.attachments.forEach((a, i) => lines.push(`${i + 1}. ${a.name} (${a.mime})`))
  }
  if (open.length) {
    lines.push('', 'Open tickets for this client:')
    for (const t of open) lines.push(`#${t.number}: ${t.summary}`)
  }
  lines.push('', 'List every website change this asks for.')
  return lines.join('\n')
}

/** Below this the scan doesn't make a ticket: Claude itself wasn't sure it was a request. */
export const MIN_CONFIDENCE = 0.4

export type TicketDraft = {
  sourceKey: string
  source: 'email' | 'text'
  clientId: string | null
  clientGuess: string | null
  summary: string
  details: string
  page: string | null
  kind: ChangeKind
  quote: string | null
  original: string
  threadRef: string | null
  fromLabel: string
  receivedAt: string
  attachments: Attachment[]
  confidence: number
  caution: string | null
}

const tidy = (s: string | null | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** Claude's answer as tickets: only confident ones, attachments picked by number, the guess kept apart from the match. */
export function draftsFrom(item: ScanItem, answer: ChangeAnswer, rosterIds: Set<string>): TicketDraft[] {
  const guess = !item.clientId && answer.clientId && rosterIds.has(answer.clientId) ? answer.clientId : null
  const original = clip([item.subject ? `Subject: ${item.subject}` : '', item.body].filter(Boolean).join('\n\n'))
  const out: TicketDraft[] = []
  answer.changes.forEach((c, n) => {
    const summary = tidy(c.summary, 140)
    if (!summary || !(c.confidence >= MIN_CONFIDENCE)) return
    const details = (c.details ?? '').trim().slice(0, 4000) || summary
    out.push({
      sourceKey: `${item.source}:${item.anchor}:${n}`,
      source: item.source,
      clientId: item.clientId,
      clientGuess: guess,
      summary,
      details,
      page: tidy(c.page, 60) || null,
      kind: c.kind,
      quote: (c.quote ?? '').trim().slice(0, 2000) || null,
      original,
      threadRef: item.threadRef,
      fromLabel: item.fromLabel,
      receivedAt: item.receivedAt,
      attachments: [...new Set(c.attachments)].filter((i) => i >= 1 && i <= item.attachments.length).map((i) => item.attachments[i - 1]),
      confidence: Math.max(0, Math.min(1, c.confidence)),
      caution: cautionFor(c.kind, `${summary} ${details}`),
    })
  })
  return out
}

// ---------------------------------------------------------------------------
// When to scan, and how far back
// ---------------------------------------------------------------------------

/** The scan runs once a day, at or after this hour in New York. */
export const SCAN_HOUR_ET = 7
export const DAY_MS = 86_400_000
/** The very first scan looks back this far, so the board isn't empty. */
export const FIRST_LOOKBACK_MS = 30 * DAY_MS
/** Later scans overlap the last one by this much (a late-synced email, a clock skew); the seen ids stop doubles. */
export const OVERLAP_MS = 2 * DAY_MS

/** The hour in New York. */
export function hourInNewYork(now: number): number {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', hourCycle: 'h23' }).format(new Date(now)))
}

/** A daily scan is due when the last one is 20+ hours old and it's 7 AM or later in New York (or none ever ran). */
export function scanDue(lastAt: number | null, now: number): boolean {
  if (lastAt === null) return hourInNewYork(now) >= SCAN_HOUR_ET
  return now - lastAt >= 20 * 3_600_000 && hourInNewYork(now) >= SCAN_HOUR_ET
}

/**
 * Where this scan starts reading: 30 days back the first time, else where the last scan said to
 * (its own start less the overlap, or the first message it didn't get to), never past 30 days.
 */
export function readFrom(nextFrom: number | null, now: number): number {
  return nextFrom === null || !Number.isFinite(nextFrom) ? now - FIRST_LOOKBACK_MS : Math.min(now, Math.max(now - FIRST_LOOKBACK_MS, nextFrom))
}

/** "ok", "thanks!", "👍": nothing to read. */
export const trivialText = (s: string) => /^\s*(ok(ay)?|k|kk|thanks?( you)?( so much)?|thx|ty|yes|yeah|yep|no|nope|sure|great|perfect|awesome|cool|sounds good|got it|will do|[\p{Extended_Pictographic}\s]+)\s*[.!]*\s*$/iu.test(s)

/** Message ids already read, with when, so overlapping scans skip them. Kept 35 days. */
export type SeenIds = Record<string, number>
export function readSeenIds(raw: string | null | undefined): SeenIds {
  try {
    const v = JSON.parse(raw ?? '') as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])))
  } catch {
    return {}
  }
}
export const pruneSeenIds = (seen: SeenIds, now: number): SeenIds => Object.fromEntries(Object.entries(seen).filter(([, at]) => at >= now - FIRST_LOOKBACK_MS - 5 * DAY_MS))

/** What the last scan did, shown at the top of the board. */
export type ScanSummary = {
  at: string
  by: string
  /** Read from here. */
  from: string
  /** Where the next scan starts (./plan.ts readFrom). */
  nextFrom: string
  /** It stopped before the end (the spending cap, an error): the next scan picks up from nextFrom. */
  partial: boolean
  emails: number
  texts: number
  read: number
  tickets: number
  costUsd: number
  errors: string[]
}

// ---------------------------------------------------------------------------
// Edits from the board
// ---------------------------------------------------------------------------

export type HistoryEntry = { at: string; by: string; what: string }
export function readHistory(raw: unknown): HistoryEntry[] {
  if (!Array.isArray(raw)) return []
  return raw.filter((h): h is HistoryEntry => !!h && typeof h === 'object' && typeof (h as HistoryEntry).at === 'string' && typeof (h as HistoryEntry).what === 'string')
}

export type TicketPatch = {
  status?: TicketStatus
  parkReason?: ParkReason | null
  summary?: string
  details?: string
  page?: string | null
  clientId?: string | null
}

/** A board edit, checked: what may be saved, or why not. */
export function checkPatch(current: { status: string }, body: Record<string, unknown>): { ok: true; patch: TicketPatch; words: string[] } | { ok: false; error: string } {
  const patch: TicketPatch = {}
  const words: string[] = []
  if (body.status !== undefined) {
    if (!isStatus(body.status)) return { ok: false, error: `status must be one of ${STATUSES.join(', ')}` }
    const from = isStatus(current.status) ? current.status : 'new'
    if (!canMove(from, body.status)) return { ok: false, error: from === body.status ? 'It’s already there.' : 'Only Implement moves a ticket to Lovable.' }
    patch.status = body.status
    if (body.status === 'parked') {
      if (!isParkReason(body.parkReason)) return { ok: false, error: `Say why it’s parked: ${PARK_REASONS.join(', ')}` }
      patch.parkReason = body.parkReason
      words.push(`parked: ${PARK_LABEL[body.parkReason]}`)
    } else {
      patch.parkReason = null
      words.push(`moved to ${COLUMNS.find((c) => c.status === body.status)?.label ?? body.status}`)
    }
  }
  if (body.summary !== undefined) {
    const s = typeof body.summary === 'string' ? body.summary.replace(/\s+/g, ' ').trim() : ''
    if (!s) return { ok: false, error: 'The summary can’t be blank.' }
    patch.summary = s.slice(0, 140)
    words.push('summary edited')
  }
  if (body.details !== undefined) {
    const d = typeof body.details === 'string' ? body.details.trim() : ''
    if (!d) return { ok: false, error: 'The details can’t be blank.' }
    patch.details = d.slice(0, 4000)
    words.push('details edited')
  }
  if (body.page !== undefined) {
    patch.page = typeof body.page === 'string' && body.page.trim() ? body.page.trim().slice(0, 60) : null
    words.push('page edited')
  }
  if (body.clientId !== undefined) {
    if (body.clientId !== null && (typeof body.clientId !== 'string' || !body.clientId.trim())) return { ok: false, error: 'clientId must be a client id or null' }
    patch.clientId = body.clientId === null ? null : (body.clientId as string).trim()
    words.push(patch.clientId ? 'client set' : 'client cleared')
  }
  if (!words.length) return { ok: false, error: 'Nothing to change.' }
  return { ok: true, patch, words }
}

/** A ticket added by hand, checked. */
export function checkManual(body: Record<string, unknown>): { ok: true; t: { clientId: string; summary: string; details: string; page: string | null; quote: string | null } } | { ok: false; error: string } {
  const clientId = typeof body.clientId === 'string' ? body.clientId.trim() : ''
  if (!clientId) return { ok: false, error: 'Pick the client.' }
  const summary = typeof body.summary === 'string' ? body.summary.replace(/\s+/g, ' ').trim().slice(0, 140) : ''
  if (!summary) return { ok: false, error: 'Say what to change.' }
  const details = typeof body.details === 'string' && body.details.trim() ? body.details.trim().slice(0, 4000) : summary
  const page = typeof body.page === 'string' && body.page.trim() ? body.page.trim().slice(0, 60) : null
  const quote = typeof body.quote === 'string' && body.quote.trim() ? body.quote.trim().slice(0, 2000) : null
  return { ok: true, t: { clientId, summary, details, page, quote } }
}

/** A Gmail web link to the thread, opened in alex@'s mailbox. */
export const gmailThreadUrl = (threadId: string, account = 'alex@leadgenisys.com') => `https://mail.google.com/mail/u/?authuser=${encodeURIComponent(account)}#all/${encodeURIComponent(threadId)}`
