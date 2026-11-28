import { prisma } from '@/lib/prisma'
import { getConversationMessage, getConversationMessages, getConversations } from '@/lib/ghl'
import { TEAM_ALERT_PHONES } from '@/lib/team-sms'
import { readProfile } from './accounts'
import { imageKind } from './image-bytes'
import { privateHost, saveMedia } from './media'
import { toE164 } from './phone'
import {
  attachmentUrls,
  conversationsToRead,
  LOOKBACK_MS,
  messagesOf,
  phoneIndex,
  photoAsks,
  photoAskWords,
  photoKey,
  photoResults,
  photosInMessages,
  PHOTO_TEXT_KIND,
  planDecision,
  pruneSeen,
  readConversation,
  readPhotoData,
  readSeen,
  type ConversationIn,
  type FoundPhoto,
  type PhotoData,
  type PhotoDecision,
  type PhotoResult,
  type PhotoStatus,
  type PhoneOwner,
} from './photo-texts-plan'
import { siteShowsWork, webPhoto, workPageUrl, WORK_PHOTO_KIND } from './work-photos'

/**
 * Photos a client texts to Lead Genisys's GHL line (the line Send Site Update and the team's own
 * client texts go out on), put on their website after a person's Yes. ./photo-texts-plan.ts has the
 * rules. Every 2 minutes the live Hub reads the line's recent conversations, keeps the pictures in a
 * client's own texts as photo_text records, and once a client has stopped sending for 10 minutes
 * Forge asks in the Office (src/lib/office/state.ts), as the external API does for the Slack bot
 * (/api/external/v1/photo-texts). A Yes downloads each photo from GHL, resizes it and strips its
 * metadata (a phone photo carries the GPS position of the job), and adds it to the client's Recent
 * Work feed (./work-photos.ts), which their website shows through /hl/work.js. Nothing is sent to
 * anyone, and nothing is put up without the Yes.
 */

/** Lead Genisys's GHL sub-account: where clients' replies to the team's texts land. */
const SMS_VAULT_ENTRY = 'GHL Genisys Token'
/** When each conversation was last read (./photo-texts-plan.ts SeenMap). */
const SEEN_KEY = 'hl.photoTexts.seen'
/**
 * When the live Hub first read the line. Photos texted before it aren't asked about (Alex, 2026-11-28:
 * the ones already texted in had been put up by hand).
 */
const START_KEY = 'hl.photoTexts.since'
/** Clients that have left aren't asked about. */
const GONE = ['churned', 'denied']
/** A download bigger than this isn't a texted photo. */
const MAX_DOWNLOAD_BYTES = 15 * 1024 * 1024
/** A photo left "adding" this long was cut off by a restart. */
const STALE_MS = 10 * 60_000
/** Answers shown in the Office feed this long. */
const RESULTS_MS = 3 * 86_400_000

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const WAITING: PhotoStatus = 'waiting'

/** Who sent a photo in, on its media row: "photo-text:+1603…". */
export const PHOTO_TEXT_BY = (phone: string | null) => `photo-text:${phone ?? 'unknown'}`
/** The feed record a photo becomes (one per photo, so a retry never adds it twice). */
const feedKey = (recordId: string) => `${PHOTO_TEXT_KIND}:${recordId}`

// ---------------------------------------------------------------------------
// Reading the line
// ---------------------------------------------------------------------------

/** Each live client sub-account with the phones its owner texts from, and the phones that are never an owner's. */
async function phoneOwners(): Promise<{ owners: PhoneOwner[]; notOwner: string[] }> {
  const [accounts, numbers, config] = await Promise.all([
    prisma.hlAccount.findMany({
      where: { archivedAt: null, client: { is: { archivedAt: null, lifecycle: { notIn: GONE } } } },
      select: {
        id: true,
        profile: true,
        numbers: { where: { status: 'active' }, select: { forwardTo: true, forwardTextsTo: true } },
        client: { select: { contactPhone: true, intakes: { orderBy: { receivedAt: 'desc' }, take: 1, select: { customerPhone: true } } } },
      },
    }),
    // Every number the Hub runs (Genisys's own and each client's business line) is never an owner's phone.
    prisma.hlPhoneNumber.findMany({ select: { number: true } }),
    prisma.remindersConfig.findUnique({ where: { id: 'singleton' }, select: { senderPhone: true } }).catch(() => null),
  ])
  const owners = accounts.map((a) => {
    const p = readProfile(a.profile)
    return {
      accountId: a.id,
      phones: [p.notifyPhone, p.businessPhone, a.client?.contactPhone, a.client?.intakes[0]?.customerPhone, ...a.numbers.flatMap((n) => [n.forwardTo, n.forwardTextsTo])],
    }
  })
  return { owners, notOwner: [...TEAM_ALERT_PHONES.map((t) => t.phone), ...numbers.map((n) => n.number), config?.senderPhone ?? null].filter((p): p is string => !!p) }
}

export type PhotoScan = { conversations: number; read: number; kept: number; failed: number }

/** START_KEY's time: set by the first scan ever (both processes of a deploy overlap agree on the first one written). */
async function startLine(now: Date): Promise<number> {
  const row = await prisma.appSetting.upsert({ where: { key: START_KEY }, create: { key: START_KEY, value: now.toISOString() }, update: {} })
  const at = Date.parse(row?.value ?? '')
  return Number.isNaN(at) ? now.getTime() : at
}

/** Read the line once: new pictures in clients' own texts are kept, waiting for a person's answer. */
export async function scanPhotoTexts(now = new Date()): Promise<PhotoScan> {
  const t = now.getTime()
  const since = Math.max(t - LOOKBACK_MS, await startLine(now))
  const { owners, notOwner } = await phoneOwners()
  const index = phoneIndex(owners, notOwner)
  const res = (await getConversations(SMS_VAULT_ENTRY, { limit: 100 })) as { conversations?: unknown[] }
  const convs = (res.conversations ?? []).map(readConversation).filter((c): c is ConversationIn => !!c)
  const row = await prisma.appSetting.findUnique({ where: { key: SEEN_KEY } })
  const seen = readSeen(row?.value)
  const due = conversationsToRead(convs, seen, index, t)
  let read = 0
  let kept = 0
  let failed = 0
  for (const { conv, accountId } of due) {
    try {
      // The newest 50 (the page size the Hub's other GHL reads use): a burst of photos fits, and earlier ones were read 2 minutes ago.
      const page = await getConversationMessages(conv.id, SMS_VAULT_ENTRY, 50)
      const found = photosInMessages(messagesOf(page), since)
      if (found.length) kept += await keepPhotos(accountId, conv, found)
      seen[conv.id] = conv.lastAt!
      read++
    } catch (err) {
      // Not marked read: it's read again next time.
      failed++
      console.warn(`[photo texts] couldn’t read GHL conversation ${conv.id}:`, message(err))
    }
  }
  if (read) {
    const value = JSON.stringify(pruneSeen(seen, t))
    await prisma.appSetting.upsert({ where: { key: SEEN_KEY }, create: { key: SEEN_KEY, value }, update: { value } })
  }
  return { conversations: convs.length, read, kept, failed }
}

/** Each picture once: one already kept (asked about, added or declined) is never kept again. */
async function keepPhotos(accountId: string, conv: ConversationIn, found: FoundPhoto[]): Promise<number> {
  const from = toE164(conv.phone) ?? conv.phone
  const r = await prisma.hlRecord.createMany({
    data: found.map((p) => ({
      accountId,
      kind: PHOTO_TEXT_KIND,
      ghlId: photoKey(p.messageId, p.index),
      name: WAITING,
      data: { conversationId: conv.id, messageId: p.messageId, index: p.index, url: p.url, at: p.at, from } satisfies PhotoData,
    })),
    skipDuplicates: true,
  })
  return r.count
}

// ---------------------------------------------------------------------------
// The question (Office and external API)
// ---------------------------------------------------------------------------

export type PhotoTextAsk = {
  /** The client's Genisys OS sub-account: the question's id. */
  accountId: string
  clientId: string | null
  clientName: string
  person: string | null
  /** The phone they texted from (E.164). */
  from: string | null
  photos: { id: string; url: string; at: string }[]
  /** Waiting photos past this question's PHOTOS_PER_ASK. */
  more: number
  /** When the newest photo came. */
  last: string
  website: string | null
  showsFeed: boolean
  /** Their Hub photo page (/hl/w/<account>), which shows the same feed. */
  feedPage: string
  question: string
  note: string
}

export type PhotoTextResult = PhotoResult & { clientName: string; clientId: string | null }

/** The clients whose texted photos wait for an answer, and how the last few days' answers went. */
export async function photoTextOffice(now = new Date()): Promise<{ asks: PhotoTextAsk[]; results: PhotoTextResult[] }> {
  const rows = await prisma.hlRecord.findMany({
    where: { kind: PHOTO_TEXT_KIND, OR: [{ name: WAITING }, { updatedAt: { gte: new Date(now.getTime() - RESULTS_MS) } }] },
    orderBy: { createdAt: 'asc' },
    take: 2000,
    select: { id: true, accountId: true, name: true, data: true, updatedAt: true },
  })
  if (!rows.length) return { asks: [], results: [] }
  const accountIds = [...new Set(rows.map((r) => r.accountId))]
  const accounts = new Map(
    (
      await prisma.hlAccount.findMany({
        where: { id: { in: accountIds } },
        select: { id: true, name: true, profile: true, archivedAt: true, client: { select: { id: true, name: true, contactName: true, siteUrl: true, archivedAt: true } } },
      })
    ).map((a) => [a.id, a]),
  )
  const live = (id: string) => {
    const a = accounts.get(id)
    return a && !a.archivedAt && !a.client?.archivedAt ? a : null
  }
  const parsed = rows.map((r) => ({ ...r, d: readPhotoData(r.data) }))
  const waiting = parsed.flatMap((r) => (r.name === WAITING && r.d && live(r.accountId) ? [{ id: r.id, accountId: r.accountId, url: r.d.url, at: r.d.at, from: r.d.from }] : []))
  const asks: PhotoTextAsk[] = []
  for (const ask of photoAsks(waiting, now.getTime())) {
    const a = live(ask.accountId)!
    const p = readProfile(a.profile)
    const business = p.businessName?.trim() || a.client?.name || a.name
    const person = a.client?.contactName?.trim() || p.ownerName?.trim() || null
    const website = a.client?.siteUrl?.trim() || null
    const showsFeed = website ? await siteShowsWork(a.id).catch(() => false) : false
    const words = photoAskWords({ business, person, count: ask.photos.length, more: ask.more, site: website, showsFeed })
    asks.push({
      accountId: a.id,
      clientId: a.client?.id ?? null,
      clientName: business,
      person,
      from: ask.from,
      photos: ask.photos.map((x) => ({ id: x.id, url: x.url, at: x.at })),
      more: ask.more,
      last: ask.last,
      website,
      showsFeed,
      feedPage: workPageUrl(a.id),
      ...words,
    })
  }
  const results = photoResults(parsed.filter((r) => r.name !== WAITING).map((r) => ({ accountId: r.accountId, status: r.name, data: r.d, updatedAt: r.updatedAt }))).flatMap((r) => {
    const a = accounts.get(r.accountId)
    if (!a) return []
    return [{ ...r, clientName: readProfile(a.profile).businessName?.trim() || a.client?.name || a.name, clientId: a.client?.id ?? null }]
  })
  return { asks, results }
}

// ---------------------------------------------------------------------------
// The answer
// ---------------------------------------------------------------------------

export type PhotoAnswer = { ok: true; detail: string; added: number; declined: number } | { ok: false; reason: string }

/**
 * A person's answer to a client's photo question. Only photos still waiting are touched, each claimed
 * with one conditional update, so two answers at once (the Office and the Slack bot) can't both act.
 */
export async function decidePhotoTexts(accountId: string, d: PhotoDecision, by: string): Promise<PhotoAnswer> {
  const shown = [...new Set(d.photos)].slice(0, 500)
  const waiting = await prisma.hlRecord.findMany({ where: { accountId, kind: PHOTO_TEXT_KIND, name: WAITING, id: { in: shown } }, select: { id: true } })
  const plan = planDecision(
    waiting.map((w) => w.id),
    { ...d, photos: shown },
  )
  if ('error' in plan) return { ok: false, reason: plan.error }
  const claim = async (ids: string[], to: PhotoStatus) => (ids.length ? (await prisma.hlRecord.updateMany({ where: { id: { in: ids }, accountId, kind: PHOTO_TEXT_KIND, name: WAITING }, data: { name: to } })).count : 0)
  const added = await claim(plan.add, 'queued')
  const declined = await claim(plan.decline, 'declined')
  if (!added && !declined) return { ok: false, reason: 'That question has already been answered.' }
  // Who answered, and when, on each photo it took (the Office feed groups by it).
  const at = new Date().toISOString()
  const mine = await prisma.hlRecord.findMany({ where: { id: { in: [...plan.add, ...plan.decline] }, accountId, kind: PHOTO_TEXT_KIND }, select: { id: true, name: true, data: true } })
  for (const r of mine) {
    const data = readPhotoData(r.data)
    if (!data || data.decidedAt || (r.name !== 'queued' && r.name !== 'declined')) continue
    await prisma.hlRecord.update({ where: { id: r.id }, data: { data: { ...data, decidedBy: by, decidedAt: at } } }).catch(() => undefined)
  }
  if (added) void addQueuedPhotos().catch((err) => console.error('[photo texts] adding:', message(err)))
  const s = (n: number) => (n === 1 ? '' : 's')
  const left = declined ? ` ${declined} left out.` : ''
  return {
    ok: true,
    added,
    declined,
    detail: added ? `Adding ${added} photo${s(added)} to their Recent Work feed. ${added === 1 ? 'It shows' : 'They show'} within a minute.${left}` : `Not adding ${declined === 1 ? 'it' : 'them'}.`,
  }
}

// ---------------------------------------------------------------------------
// Adding the photos
// ---------------------------------------------------------------------------

let running: Promise<number> | null = null
let again = false

/** Add every photo a person said Yes to: one run at a time; a Yes during a run gets a run after it. */
export function addQueuedPhotos(): Promise<number> {
  if (running) {
    again = true
    return running
  }
  running = runQueue().finally(() => {
    running = null
    if (again) {
      again = false
      void addQueuedPhotos().catch((err) => console.error('[photo texts] adding:', message(err)))
    }
  })
  return running
}

async function runQueue(): Promise<number> {
  await recoverStale()
  let done = 0
  for (let round = 0; round < 20; round++) {
    const rows = await prisma.hlRecord.findMany({ where: { kind: PHOTO_TEXT_KIND, name: 'queued' }, take: 100, select: { id: true, accountId: true, data: true } })
    if (!rows.length) break
    // In the order they were texted, so the feed (newest first) ends with the last one sent on top.
    const queue = rows.map((r) => ({ ...r, d: readPhotoData(r.data) })).sort((a, b) => (a.d?.at ?? '').localeCompare(b.d?.at ?? '') || (a.d?.index ?? 0) - (b.d?.index ?? 0))
    for (const r of queue) {
      const claimed = await prisma.hlRecord.updateMany({ where: { id: r.id, kind: PHOTO_TEXT_KIND, name: 'queued' }, data: { name: 'adding' } })
      if (!claimed.count) continue
      try {
        if (!r.d) await fail(r.id, null, 'Its record is unreadable.')
        else await addOne(r.id, r.accountId, r.d)
      } catch (err) {
        await fail(r.id, r.d, `Something went wrong adding it (${message(err).slice(0, 160)}).`).catch(() => undefined)
      }
      done++
    }
  }
  return done
}

/** A photo a restart cut off goes back in the queue, twice at most. */
async function recoverStale(now = Date.now()): Promise<void> {
  const stale = await prisma.hlRecord.findMany({ where: { kind: PHOTO_TEXT_KIND, name: 'adding', updatedAt: { lt: new Date(now - STALE_MS) } }, select: { id: true, data: true } })
  for (const r of stale) {
    const d = readPhotoData(r.data)
    const tries = (d?.tries ?? 0) + 1
    if (!d || tries > 2) {
      await prisma.hlRecord.updateMany({ where: { id: r.id, name: 'adding' }, data: { name: 'failed', data: { ...(d ?? {}), detail: 'The Hub restarted while adding it, more than once.' } } })
      continue
    }
    await prisma.hlRecord.updateMany({ where: { id: r.id, name: 'adding' }, data: { name: 'queued', data: { ...d, tries } } })
  }
}

async function fail(id: string, d: PhotoData | null, detail: string): Promise<void> {
  await prisma.hlRecord.update({ where: { id }, data: { name: 'failed', data: { ...(d ?? {}), detail } } })
}

async function addOne(id: string, accountId: string, d: PhotoData): Promise<void> {
  const key = { accountId_kind_ghlId: { accountId, kind: WORK_PHOTO_KIND, ghlId: feedKey(id) } }
  // Already in the feed (a restart came between the two writes below): only the status is left.
  const already = await prisma.hlRecord.findUnique({ where: key, select: { data: true } })
  if (already) {
    const mediaId = (already.data as { mediaId?: unknown } | null)?.mediaId
    await prisma.hlRecord.update({ where: { id }, data: { name: 'added', data: { ...d, ...(typeof mediaId === 'string' ? { mediaId } : {}), addedAt: new Date().toISOString() } } })
    return
  }
  let url = d.url
  let got = await download(url)
  if (!got.ok) {
    // GHL's links can be signed and run out: ask GHL for the message again.
    const fresh = await freshUrl(d).catch(() => null)
    if (fresh && fresh !== url) {
      url = fresh
      got = await download(url)
    }
  }
  if (!got.ok) return fail(id, { ...d, url }, `Couldn’t download it from GHL (${got.why}).`)
  if (!imageKind(got.bytes)) return fail(id, { ...d, url }, 'It isn’t a JPEG, PNG or WebP photo.')
  const photo = await webPhoto(got.bytes)
  if (!photo) return fail(id, { ...d, url }, 'It couldn’t be resized and cleaned of its location data, so it wasn’t put up.')
  const media = await saveMedia({ accountId, bytes: photo.bytes, name: `job-photo-${d.at.slice(0, 10)}`, by: PHOTO_TEXT_BY(d.from) })
  try {
    await prisma.hlRecord.create({ data: { accountId, kind: WORK_PHOTO_KIND, ghlId: feedKey(id), name: '', data: { mediaId: media.id, caption: '', from: d.from, at: d.at, shown: true } } })
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== 'P2002') throw err
  }
  await prisma.hlRecord.update({ where: { id }, data: { name: 'added', data: { ...d, url, mediaId: media.id, addedAt: new Date().toISOString() } } })
}

/** The photo's bytes, from an https link on the web, no more than MAX_DOWNLOAD_BYTES. */
async function download(url: string): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; why: string }> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return { ok: false, why: 'not a link' }
  }
  if (u.protocol !== 'https:' || privateHost(u.hostname)) return { ok: false, why: 'not a link on the web' }
  let res: Response
  try {
    res = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(20_000), headers: { accept: 'image/*' } })
  } catch (err) {
    return { ok: false, why: message(err).slice(0, 120) }
  }
  if (!res.ok || !res.body) return { ok: false, why: `it answered ${res.status}` }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_DOWNLOAD_BYTES) {
      await reader.cancel().catch(() => undefined)
      return { ok: false, why: 'over 15 MB' }
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    bytes.set(c, at)
    at += c.length
  }
  return { ok: true, bytes }
}

/** The photo's link as GHL gives it now. */
async function freshUrl(d: PhotoData): Promise<string | null> {
  const res = (await getConversationMessage(d.messageId, SMS_VAULT_ENTRY)) as Record<string, unknown>
  const m = (res.message && typeof res.message === 'object' ? res.message : res) as Record<string, unknown>
  return attachmentUrls(m.attachments)[d.index] ?? null
}

// ---------------------------------------------------------------------------
// Scheduler
// ---------------------------------------------------------------------------

const SCAN_EVERY_MS = 2 * 60_000
const SWEEP_EVERY_MS = 10 * 60_000
let nextScanAt = 0
let nextSweepAt = 0
let scanning = false

/**
 * Every minute: the line is read every 2 minutes (the live Hub only; it reads, and sends nothing),
 * and every 10 the queue is swept for photos a restart left half-added.
 */
export async function maybeRunPhotoTexts(nowMs = Date.now()): Promise<void> {
  if (nowMs >= nextSweepAt) {
    nextSweepAt = nowMs + SWEEP_EVERY_MS
    void addQueuedPhotos().catch((err) => console.error('[photo texts] adding:', message(err)))
  }
  if (process.env.NODE_ENV !== 'production' || scanning || nowMs < nextScanAt) return
  nextScanAt = nowMs + SCAN_EVERY_MS
  scanning = true
  try {
    const r = await scanPhotoTexts(new Date(nowMs))
    if (r.kept || r.failed) console.log(`[photo texts] ${r.kept} new photo(s) in ${r.read} client conversation(s)${r.failed ? `; ${r.failed} couldn’t be read` : ''}`)
  } catch (err) {
    console.error('[photo texts] reading the GHL line failed:', message(err))
  } finally {
    scanning = false
  }
}
