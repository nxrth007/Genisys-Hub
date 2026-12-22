/**
 * Photos a client texts to Lead Genisys's GHL line, put on their website after a person's Yes (Alex,
 * 2026-11-28: contractors rush through the onboarding form and forget their photos, then text them
 * in). Which texts count, whose they are, when a client's photos are asked about, what the question
 * says and what an answer does. Photos they email (./photo-emails.ts) join in as records of the same
 * kind, already kept in Media Storage. Pure (tests load it): ./photo-texts.ts reads GHL, keeps the photos
 * and adds them to the client's Recent Work feed (./work-photos.ts), which their website shows.
 *
 * One HlRecord per photo (kind photo_text, ghlId "<GHL message id>:<n>") on the client's Genisys OS
 * sub-account. Its name is its status, so a claim is one conditional update:
 * waiting → queued (a Yes) → adding → added | failed; waiting → declined (a No, or left out).
 */

export const PHOTO_TEXT_KIND = 'photo_text'

export const PHOTO_STATUSES = ['waiting', 'queued', 'adding', 'added', 'declined', 'failed'] as const
export type PhotoStatus = (typeof PHOTO_STATUSES)[number]

/** A client's photos are asked about once none has come in for this long: they send them in bursts. */
export const QUIET_MS = 10 * 60_000
/** How far back a scan looks (and never before the Hub first read the line: photo-texts.ts START_KEY). */
export const LOOKBACK_MS = 2 * 86_400_000
/** Photos in one question; any more are asked about next. */
export const PHOTOS_PER_ASK = 60

/** A picture in a client's text, as GHL lists it. `index` is its place among the message's attachments. */
export type FoundPhoto = { messageId: string; index: number; url: string; at: string }

export const photoKey = (messageId: string, index: number) => `${messageId}:${index}`

/** GHL dates come as ISO strings in some places and Unix milliseconds in others. */
export function ghlTime(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v)) return v
  if (typeof v !== 'string' || !v.trim()) return null
  const s = v.trim()
  if (/^\d{12,}$/.test(s)) return Number(s)
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : t
}

/** GHL has shipped attachments as link strings and as { url } objects. Only https links count. */
export function attachmentUrls(val: unknown): string[] {
  if (!Array.isArray(val)) return []
  const out: string[] = []
  for (const item of val) {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : null
    const raw = typeof item === 'string' ? item : (o?.url ?? o?.fileUrl ?? o?.link)
    if (typeof raw !== 'string') continue
    const url = raw.trim()
    if (/^https:\/\/\S+$/i.test(url) && !out.includes(url)) out.push(url)
  }
  return out
}

const PICTURE = /\.(jpe?g|png|webp)$/i
/** Anything else with an extension isn't one: video, audio, contact cards, GIFs, HEIC (no browser shows it), documents. */
const EXTENSION = /\.[a-z0-9]{2,5}$/i

/** A link to a JPEG, PNG or WebP. One with no extension is let through: its bytes are checked before it's put up. */
export function isPictureUrl(url: string): boolean {
  let path: string
  try {
    path = decodeURIComponent(new URL(url).pathname)
  } catch {
    return false
  }
  return PICTURE.test(path) || !EXTENSION.test(path)
}

/** The messages out of GHL's /conversations/{id}/messages answer, which nests them two ways. */
export function messagesOf(payload: unknown): unknown[] {
  const nested = (payload as { messages?: unknown } | null)?.messages
  if (Array.isArray(nested)) return nested
  const inner = (nested as { messages?: unknown } | null | undefined)?.messages
  return Array.isArray(inner) ? inner : []
}

/** A page of messages, and the id to ask for the older page after it (GHL's lastMessageId, while nextPage is true). */
export function messagePage(payload: unknown): { messages: unknown[]; next: string | null } {
  const nested = (payload as { messages?: unknown } | null)?.messages
  const meta = nested && typeof nested === 'object' && !Array.isArray(nested) ? (nested as { lastMessageId?: unknown; nextPage?: unknown }) : null
  const next = meta?.nextPage === true && typeof meta.lastMessageId === 'string' && meta.lastMessageId ? meta.lastMessageId : null
  return { messages: messagesOf(payload), next }
}

/** The oldest message time on a page (GHL lists newest first; not relied on). */
export function oldestAt(messages: unknown[]): number | null {
  const times = messages.map((m) => ghlTime((m as { dateAdded?: unknown } | null)?.dateAdded)).filter((t): t is number => t !== null)
  return times.length ? Math.min(...times) : null
}

/** A text (SMS or MMS): calls, voicemail, email, Facebook, Instagram and chat aren't. GHL's older shape numbers SMS 2. */
const isText = (m: Record<string, unknown>) => /^TYPE_(SMS|MMS)$/i.test(String(m.messageType ?? '')) || m.type === 2

/** The pictures in a page of messages: the client's own texts (never ours), sent since `since`, oldest first. */
export function photosInMessages(messages: unknown[], since: number): FoundPhoto[] {
  const out: FoundPhoto[] = []
  for (const raw of messages) {
    if (!raw || typeof raw !== 'object') continue
    const m = raw as Record<string, unknown>
    const id = typeof m.id === 'string' ? m.id.trim() : ''
    if (!id || m.direction !== 'inbound' || !isText(m)) continue
    const at = ghlTime(m.dateAdded)
    if (at === null || at < since) continue
    attachmentUrls(m.attachments).forEach((url, index) => {
      if (isPictureUrl(url)) out.push({ messageId: id, index, url, at: new Date(at).toISOString() })
    })
  }
  return out.sort((a, b) => a.at.localeCompare(b.at) || a.messageId.localeCompare(b.messageId) || a.index - b.index)
}

/** A conversation from GHL's search: whose phone, and when its last message came. */
export type ConversationIn = { id: string; phone: string | null; lastAt: number | null }

export function readConversation(raw: unknown): ConversationIn | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Record<string, unknown>
  const id = typeof c.id === 'string' ? c.id.trim() : ''
  if (!id) return null
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return { id, phone: s(c.phone) ?? s(c.contactPhone), lastAt: ghlTime(c.lastMessageDate) ?? ghlTime(c.dateUpdated) }
}

/** A phone as ten digits, however it was typed ("(603) 555-1234", "+16035551234"); '' when it isn't one. */
export function phoneKey(raw: string | null | undefined): string {
  const d = (raw ?? '').replace(/\D/g, '')
  const ten = d.length === 11 && d.startsWith('1') ? d.slice(1) : d
  return ten.length === 10 ? ten : ''
}

/** Fields that can hold several numbers ("571-276-7875 and 301-928-2611", "603-555-1234 / 603-555-9876"). */
const splitPhones = (raw: string | null | undefined): string[] =>
  (raw ?? '')
    .split(/\s*(?:,|;|\/|&|\n|\band\b|\bor\b)\s*/i)
    .map(phoneKey)
    .filter(Boolean)

/** A client sub-account and the phones its owner texts from (alert phone, business phone, the form's, the Clients record's). */
export type PhoneOwner = { accountId: string; phones: (string | null | undefined)[] }

/** Phone → the client sub-accounts it's on. `notOwner` (the team's phones, the Hub's own numbers) never count. */
export function phoneIndex(owners: PhoneOwner[], notOwner: (string | null | undefined)[]): Map<string, string[]> {
  const skip = new Set(notOwner.flatMap(splitPhones))
  const out = new Map<string, string[]>()
  for (const o of owners) {
    for (const raw of o.phones) {
      for (const key of splitPhones(raw)) {
        if (skip.has(key)) continue
        const list = out.get(key) ?? []
        if (!list.includes(o.accountId)) list.push(o.accountId)
        out.set(key, list)
      }
    }
  }
  return out
}

/** The one client sub-account a phone is on. Null when it's no client's, or on two clients' records: never guessed. */
export function ownerOf(index: Map<string, string[]>, phone: string | null | undefined): string | null {
  const list = index.get(phoneKey(phone))
  return list?.length === 1 ? list[0] : null
}

/** When each conversation was last read: its last message's time then. */
export type SeenMap = Record<string, number>

export function readSeen(raw: string | null | undefined): SeenMap {
  try {
    const v = JSON.parse(raw ?? '') as unknown
    if (!v || typeof v !== 'object' || Array.isArray(v)) return {}
    return Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1])))
  } catch {
    return {}
  }
}

/** Only conversations still inside the lookback are kept, so the map stays small. */
export const pruneSeen = (seen: SeenMap, now: number): SeenMap => Object.fromEntries(Object.entries(seen).filter(([, at]) => at >= now - LOOKBACK_MS))

/** The conversations to read now: a client's, with a message inside the lookback that came after the last read. */
export function conversationsToRead(convs: ConversationIn[], seen: SeenMap, index: Map<string, string[]>, now: number): { conv: ConversationIn; accountId: string }[] {
  const out: { conv: ConversationIn; accountId: string }[] = []
  for (const conv of convs) {
    if (conv.lastAt === null || conv.lastAt < now - LOOKBACK_MS) continue
    if (seen[conv.id] !== undefined && seen[conv.id] >= conv.lastAt) continue
    const accountId = ownerOf(index, conv.phone)
    if (accountId) out.push({ conv, accountId })
  }
  return out
}

/**
 * What a photo's record keeps. `tries` counts downloads that failed for a while (GHL down, a timeout) and
 * restarts mid-add; `retryAt` is when a queued photo may be tried again. An emailed photo (`via`) is in Media
 * Storage from the start (`mediaId`, and `url` is its link there); `said` is what the email said,
 * and `newAddress` that it came from an address we don't have for them (matched by their name).
 */
export type PhotoData = { conversationId: string; messageId: string; index: number; url: string; at: string; from: string | null; decidedBy?: string; decidedAt?: string; mediaId?: string; addedAt?: string; detail?: string; tries?: number; retryAt?: string; via?: 'email'; said?: string; newAddress?: boolean }

export function readPhotoData(raw: unknown): PhotoData | null {
  const d = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const str = (v: unknown) => (typeof v === 'string' && v ? v : null)
  const messageId = str(d.messageId)
  const url = str(d.url)
  const at = str(d.at)
  if (!messageId || !url || !at || typeof d.index !== 'number') return null
  return {
    conversationId: str(d.conversationId) ?? '',
    messageId,
    index: d.index,
    url,
    at,
    from: str(d.from),
    ...(str(d.decidedBy) ? { decidedBy: str(d.decidedBy)! } : {}),
    ...(str(d.decidedAt) ? { decidedAt: str(d.decidedAt)! } : {}),
    ...(str(d.mediaId) ? { mediaId: str(d.mediaId)! } : {}),
    ...(str(d.addedAt) ? { addedAt: str(d.addedAt)! } : {}),
    ...(str(d.detail) ? { detail: str(d.detail)! } : {}),
    ...(typeof d.tries === 'number' ? { tries: d.tries } : {}),
    ...(str(d.retryAt) ? { retryAt: str(d.retryAt)! } : {}),
    ...(d.via === 'email' ? { via: 'email' as const } : {}),
    ...(str(d.said) ? { said: str(d.said)! } : {}),
    ...(d.newAddress === true ? { newAddress: true } : {}),
  }
}

export type WaitingPhoto = { id: string; accountId: string; url: string; at: string; from: string | null; said?: string; newAddress?: boolean }
/**
 * One question at a time per client: the photos of their oldest burst (the first PHOTOS_PER_ASK), once that
 * burst is QUIET_MS old. `id` names this burst, so hiding it never hides a later one; `more` is how many
 * other photos of theirs wait.
 */
export type PhotoAsk = { id: string; accountId: string; photos: WaitingPhoto[]; more: number; last: string; from: string | null }

/** A question's id: the client's sub-account and the burst's first photo. */
export const askId = (accountId: string, firstPhotoId: string) => `${accountId}:${firstPhotoId}`
/** The client's sub-account, from a question's id (or from a bare sub-account id). */
export const accountOfAsk = (id: string) => id.split(':')[0]?.trim() ?? ''

/**
 * A client's photos in bursts: one QUIET_MS or more after the one before starts a new burst. Once a burst is
 * asked about, a photo texted later can only start the next one, so the question in front of a person never
 * changes under them (nor forgets the photos they tapped out).
 */
export function bursts(sorted: WaitingPhoto[]): WaitingPhoto[][] {
  const out: WaitingPhoto[][] = []
  for (const p of sorted) {
    const cur = out[out.length - 1]
    const prev = cur?.[cur.length - 1]
    if (cur && prev && Date.parse(p.at) - Date.parse(prev.at) < QUIET_MS) cur.push(p)
    else out.push([p])
  }
  return out
}

export function photoAsks(waiting: WaitingPhoto[], now: number): PhotoAsk[] {
  const by = new Map<string, WaitingPhoto[]>()
  for (const p of waiting) by.set(p.accountId, [...(by.get(p.accountId) ?? []), p])
  const out: PhotoAsk[] = []
  for (const [accountId, list] of by) {
    const sorted = [...list].sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id))
    const [first] = bursts(sorted)
    const last = first[first.length - 1]
    // Still coming in: asked about once they've stopped.
    if (now - Date.parse(last.at) < QUIET_MS) continue
    const photos = first.slice(0, PHOTOS_PER_ASK)
    out.push({ id: askId(accountId, photos[0].id), accountId, photos, more: sorted.length - photos.length, last: photos[photos.length - 1].at, from: last.from })
  }
  return out.sort((a, b) => a.last.localeCompare(b.last))
}

/** An answer: the photos the question showed, and (for a Yes) the ones the person left out. */
export type PhotoDecision = { decision: 'add' | 'no'; photos: string[]; skip?: string[] }

/** What an answer does: only to photos still waiting; any that came in after the question are asked about next. */
export function planDecision(waitingIds: string[], d: PhotoDecision): { add: string[]; decline: string[] } | { error: string } {
  const waiting = new Set(waitingIds)
  const shown = [...new Set(d.photos)].filter((id) => waiting.has(id))
  if (!shown.length) return { error: 'That question has already been answered.' }
  if (d.decision === 'no') return { add: [], decline: shown }
  const skip = new Set(d.skip ?? [])
  const add = shown.filter((id) => !skip.has(id))
  if (!add.length) return { error: 'Every photo is left out. Answer No instead.' }
  return { add, decline: shown.filter((id) => skip.has(id)) }
}

const hostOf = (url: string | null | undefined): string | null => {
  const s = (url ?? '').trim()
  if (!s) return null
  try {
    return new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

/**
 * The question, in Alex's words ("Contractor Sent Service Photos -- Update the website? Yes/No"), and
 * what a Yes does. `site` is their live website (Clients' site link), `showsFeed` whether it loaded
 * the Recent Work feed this week.
 */
export function photoAskWords(o: { business: string; person: string | null; count: number; more: number; site: string | null; showsFeed: boolean; said?: string | null; newAddress?: string | null }): { question: string; note: string } {
  const n = o.count
  const photos = `${n} service photo${n === 1 ? '' : 's'}`
  const them = n === 1 ? 'it' : 'them'
  const person = o.person?.trim() || null
  const question = person && person.toLowerCase() !== o.business.trim().toLowerCase() ? `${person} sent ${photos}. Update ${o.business}’s website?` : `${o.business} sent ${photos}. Update their website?`
  const host = hostOf(o.site)
  const what = !host
    ? `Their website isn’t live yet. Yes keeps ${them} in their Recent Work feed, which shows on the site once it has the feed (new builds do).`
    : o.showsFeed
      ? `Yes puts ${them} in the Recent Work section on ${host} within a minute, resized and with the phone’s location data taken out.`
      : `${host} hasn’t shown the Recent Work feed this week. Yes keeps ${them} on their Hub photo page, and the site shows ${them} once it gets the one-time Lovable prompt (their Genisys OS → Sites).`
  const more = o.more ? ` ${o.more} more are asked about next.` : ''
  const said = o.said?.trim() ? `Their email said: “${o.said.trim()}” ` : ''
  const who = o.newAddress ? `Sent from ${o.newAddress}, which isn’t an address we have for them: check they look like this client’s work. ` : ''
  return { question, note: `${who}${said}${what}${more}` }
}

/** The Office card's own hint (its photos can be tapped; the Slack bot's can't). */
export const LEAVE_OUT_HINT = 'Tap a photo to leave it out.'

/** How an answer went, for the Office feed: one line per answer. */
export type PhotoResult = { accountId: string; at: string; added: number; declined: number; failed: number; adding: number; detail: string | null }

export function photoResults(rows: { accountId: string; status: string; data: PhotoData | null; updatedAt: Date }[]): PhotoResult[] {
  const by = new Map<string, PhotoResult>()
  for (const r of rows) {
    if (r.status === 'waiting') continue
    const at = r.data?.decidedAt ?? r.updatedAt.toISOString()
    const key = `${r.accountId}|${at}`
    const res = by.get(key) ?? { accountId: r.accountId, at, added: 0, declined: 0, failed: 0, adding: 0, detail: null }
    if (r.status === 'added') res.added++
    else if (r.status === 'declined') res.declined++
    else if (r.status === 'failed') {
      res.failed++
      res.detail = res.detail ?? r.data?.detail ?? null
    } else res.adding++
    by.set(key, res)
  }
  return [...by.values()].sort((a, b) => b.at.localeCompare(a.at))
}
