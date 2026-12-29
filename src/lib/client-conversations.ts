/**
 * Every conversation on the Genisys GHL sub-account, for /crm/clients.
 *
 * GHL hands out conversations 100 at a time, newest first, and the line is
 * busy enough that the newest 100 only reach back a few days; the old view
 * stopped there and most clients never showed. This pages back with GHL's
 * startAfterDate cursor until the list runs out.
 *
 * Cost and pacing: a full scan runs at most every FULL_EVERY_MS; in between,
 * a refresh only pages until it reaches threads it already has (usually one
 * request). Requests are spaced PACE_MS apart, because this sub-account's GHL
 * rate limit is shared with the Hub's own texts. Clients still without a
 * thread after a full scan are looked up directly (contact search by phone or
 * email), at most once per LOOKUP_EVERY_MS each.
 *
 * Kept in memory: one Render instance, a few MB of trimmed rows.
 */
import { getConversations, searchContacts } from '@/lib/ghl'
import { digitsOnly, normEmail, toMs, type ClientIdentity, type Thread } from './client-messages-plan'

export const GENISYS_VAULT = 'GHL Genisys Token'

const PAGE = 100
/** 150 pages = 15,000 threads: far past today's count, and a stop if the cursor ever loops. */
const MAX_PAGES = 150
const PACE_MS = 250
const FRESH_MS = 2 * 60_000
const FULL_EVERY_MS = 6 * 60 * 60_000
const LOOKUP_EVERY_MS = 6 * 60 * 60_000
const MAX_LOOKUPS_PER_RUN = 150

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

type Scan = {
  threads: Map<string, Thread>
  /** When the last refresh finished. */
  at: number
  /** When the last full scan finished. */
  fullAt: number
  pages: number
  /** The page ceiling stopped the last full scan before the list ran out. */
  truncated: boolean
}

let scan: Scan | null = null
let scanning: Promise<Scan> | null = null

function trim(c: Record<string, unknown>): Thread | null {
  const id = typeof c.id === 'string' ? c.id : null
  if (!id) return null
  const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  const body = s(c.lastMessageBody)
  return {
    id,
    contactId: s(c.contactId),
    contactName: s(c.fullName) ?? s(c.contactName),
    phone: s(c.phone) ?? s(c.contactPhone),
    email: s(c.email) ?? s(c.contactEmail),
    lastMessageBody: body && body.length > 400 ? `${body.slice(0, 400)}…` : body,
    lastMessageAt: toMs(c.lastMessageDate) ?? toMs(c.dateUpdated),
    lastMessageType: s(c.lastMessageType),
    lastMessageDirection: s(c.lastMessageDirection),
    unreadCount: typeof c.unreadCount === 'number' ? c.unreadCount : 0,
  }
}

/**
 * Page back from the newest thread. `stopAt` (epoch ms) ends an incremental
 * refresh once a page reaches threads no newer than the last scan saw.
 */
async function pageBack(stopAt: number | null): Promise<{ threads: Thread[]; pages: number; truncated: boolean }> {
  const out: Thread[] = []
  let cursor: string | undefined
  let pages = 0
  let lastCursor: string | undefined
  while (pages < MAX_PAGES) {
    if (pages > 0) await sleep(PACE_MS)
    const raw = (await getConversations(GENISYS_VAULT, { limit: PAGE, cursor })) as { conversations?: Record<string, unknown>[] }
    pages++
    const batch = (raw.conversations ?? []).map(trim).filter((t): t is Thread => !!t)
    out.push(...batch)
    if (batch.length === 0) return { threads: out, pages, truncated: false }
    const oldest = Math.min(...batch.map((t) => t.lastMessageAt ?? Infinity))
    if (stopAt !== null && oldest <= stopAt) return { threads: out, pages, truncated: false }
    // GHL's startAfterDate takes the oldest date on the page (proven by /crm's Load more).
    if (!Number.isFinite(oldest)) return { threads: out, pages, truncated: false }
    cursor = new Date(oldest).toISOString()
    // A cursor that doesn't move would page the same 100 forever.
    if (cursor === lastCursor) return { threads: out, pages, truncated: false }
    lastCursor = cursor
  }
  return { threads: out, pages, truncated: true }
}

async function refresh(force: boolean): Promise<Scan> {
  const now = Date.now()
  const full = force || !scan || now - scan.fullAt > FULL_EVERY_MS
  if (full) {
    const r = await pageBack(null)
    scan = { threads: new Map(r.threads.map((t) => [t.id, t])), at: Date.now(), fullAt: Date.now(), pages: r.pages, truncated: r.truncated }
    // Threads fetched by contact (past the ceiling) aren't in a fresh scan: look those clients up again.
    if (r.truncated) lookups.clear()
    return scan
  }
  const prev = scan!
  const newest = Math.max(0, ...[...prev.threads.values()].map((t) => t.lastMessageAt ?? 0))
  const r = await pageBack(newest)
  const threads = new Map(prev.threads)
  for (const t of r.threads) threads.set(t.id, t)
  scan = { ...prev, threads, at: Date.now() }
  return scan
}

/**
 * Every thread on the sub-account. Fresh for FRESH_MS; after that the next
 * caller refreshes it (one refresh at a time; callers share it).
 */
export async function allGenisysThreads(opts: { force?: boolean } = {}): Promise<Scan> {
  if (!opts.force && scan && Date.now() - scan.at < FRESH_MS) return scan
  scanning ??= refresh(!!opts.force).finally(() => {
    scanning = null
  })
  return scanning
}

// ---------------------------------------------------------------------------
// Direct lookups for clients the scan didn't match
// ---------------------------------------------------------------------------

type Lookup = { at: number; contactIds: string[] }
const lookups = new Map<string, Lookup>()
let lookingUp: Promise<void> | null = null

/** GHL contact ids found for each client by searching their phone and email. */
export function knownContactIds(): Map<string, string[]> {
  return new Map([...lookups].map(([id, l]) => [id, l.contactIds]))
}

/**
 * Search GHL's contacts for clients with no thread yet, so a thread whose
 * contact has a different name or a second phone still finds its client.
 * Runs in the background, paced, and each client at most every LOOKUP_EVERY_MS.
 */
export function lookUpMissing(clients: ClientIdentity[]): Promise<void> {
  lookingUp ??= (async () => {
    const due = clients.filter((c) => {
      const l = lookups.get(c.id)
      return (!l || Date.now() - l.at > LOOKUP_EVERY_MS) && (c.phones.length || c.emails.length)
    })
    for (const c of due.slice(0, MAX_LOOKUPS_PER_RUN)) {
      const ids = new Set<string>()
      const phones = new Set(c.phones.map(digitsOnly).filter((p): p is string => !!p))
      const emails = new Set(c.emails.map(normEmail).filter((e): e is string => !!e))
      try {
        for (const q of [...phones, ...emails]) {
          await sleep(PACE_MS)
          // GHL's search matches parts of any field: keep only exact phone or email hits.
          for (const hit of await searchContacts(GENISYS_VAULT, q)) {
            const p = digitsOnly(hit.phone)
            const e = normEmail(hit.email)
            if ((p && phones.has(p)) || (e && emails.has(e))) ids.add(hit.id)
          }
        }
        // A contact whose thread the scan doesn't hold (older than its page ceiling): ask for it by contact.
        const held = new Set([...(scan?.threads.values() ?? [])].map((t) => t.contactId))
        for (const contactId of ids) {
          if (held.has(contactId)) continue
          await sleep(PACE_MS)
          const raw = (await getConversations(GENISYS_VAULT, { limit: 20, contactId })) as { conversations?: Record<string, unknown>[] }
          for (const t of (raw.conversations ?? []).map(trim)) if (t && scan) scan.threads.set(t.id, t)
        }
        lookups.set(c.id, { at: Date.now(), contactIds: [...ids] })
      } catch (err) {
        console.warn('[client-conversations] contact lookup failed:', err instanceof Error ? err.message : err)
        // Leave it unrecorded so the next run tries again; stop this run (GHL is likely busy).
        break
      }
    }
  })().finally(() => {
    lookingUp = null
  })
  return lookingUp
}
