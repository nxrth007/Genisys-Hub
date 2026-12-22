import { prisma } from '@/lib/prisma'
import { getConversationMessage, getConversationMessages, getConversations } from '@/lib/ghl'
import { TEAM_ALERT_PHONES } from '@/lib/team-sms'
import { readProfile } from './accounts'
import { imageKind } from './image-bytes'
import { privateHost, saveMedia } from './media'
import { toE164 } from './phone'
import { randomUUID } from 'node:crypto'
import {
  attachmentUrls,
  conversationsToRead,
  LOOKBACK_MS,
  messagePage,
  oldestAt,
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
 * anyone, and nothing is put up without the Yes. Photos clients email are kept by ./photo-emails.ts as the
 * same records, and are asked about and added here.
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
export async function phoneOwners(): Promise<{ owners: PhoneOwner[]; notOwner: string[] }> {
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

/** Pages read at most per scan, of conversations (100 each) and of one conversation's messages (50 each). */
const PAGES = 5
/** Up to when the last scan read everything: the next one pages back at least this far. */
const SCANNED_KEY = 'hl.photoTexts.scannedAt'

/** The line's conversations, most recently active first, paged back to `until` (a burst of activity can push one past the first page). */
async function recentConversations(until: number): Promise<ConversationIn[]> {
  const out = new Map<string, ConversationIn>()
  let cursor: string | undefined
  for (let page = 0; page < PAGES; page++) {
    const res = (await getConversations(SMS_VAULT_ENTRY, { limit: 100, cursor })) as { conversations?: unknown[] }
    const list = (res.conversations ?? []).map(readConversation).filter((c): c is ConversationIn => !!c)
    for (const c of list) if (!out.has(c.id)) out.set(c.id, c)
    const oldest = Math.min(...list.map((c) => c.lastAt ?? -Infinity))
    if (list.length < 100 || !(oldest > until)) break
    cursor = String(oldest)
  }
  return [...out.values()]
}

/** A conversation's messages back to `stopAt` (its newest when last read, or the start line), 50 a page. */
async function messagesSince(conversationId: string, stopAt: number): Promise<unknown[]> {
  const out: unknown[] = []
  let before: string | undefined
  for (let page = 0; page < PAGES; page++) {
    const { messages, next } = messagePage(await getConversationMessages(conversationId, SMS_VAULT_ENTRY, 50, before))
    out.push(...messages)
    const oldest = oldestAt(messages)
    if (!next || oldest === null || oldest <= stopAt) return out
    before = next
  }
  logOnce(`pages:${conversationId}`, `[photo texts] GHL conversation ${conversationId} had more than ${PAGES * 50} new messages since it was last read; only the newest ${PAGES * 50} were looked at.`)
  return out
}

/** What failed, logged once an hour, so a conversation GHL keeps refusing doesn't fill the logs every 2 minutes. */
const logged = new Map<string, number>()
function logOnce(key: string, text: string): void {
  const now = Date.now()
  if (now - (logged.get(key) ?? 0) < 3_600_000) return
  if (logged.size > 500) logged.clear()
  logged.set(key, now)
  console.warn(text)
}

/** Read the line once: new pictures in clients' own texts are kept, waiting for a person's answer. */
export async function scanPhotoTexts(now = new Date()): Promise<PhotoScan> {
  const t = now.getTime()
  const since = Math.max(t - LOOKBACK_MS, await startLine(now))
  const { owners, notOwner } = await phoneOwners()
  const index = phoneIndex(owners, notOwner)
  const [seenRow, scannedRow] = await Promise.all([prisma.appSetting.findUnique({ where: { key: SEEN_KEY } }), prisma.appSetting.findUnique({ where: { key: SCANNED_KEY } })])
  const scannedAt = Date.parse(scannedRow?.value ?? '')
  const convs = await recentConversations(Number.isNaN(scannedAt) ? since : Math.max(since, scannedAt))
  const seen = readSeen(seenRow?.value)
  const due = conversationsToRead(convs, seen, index, t)
  let read = 0
  let kept = 0
  let failed = 0
  /** The oldest conversation that couldn't be read: the next scan pages back to it. */
  let unread = Infinity
  for (const { conv, accountId } of due) {
    try {
      const found = photosInMessages(await messagesSince(conv.id, Math.max(since, seen[conv.id] ?? -Infinity)), since)
      if (found.length) kept += await keepPhotos(accountId, conv, found)
      seen[conv.id] = conv.lastAt!
      read++
    } catch (err) {
      // Not marked read: it's read again next time.
      failed++
      unread = Math.min(unread, conv.lastAt ?? t)
      logOnce(`read:${conv.id}`, `[photo texts] couldn’t read GHL conversation ${conv.id} (tried again every 2 minutes; logged hourly): ${message(err)}`)
    }
  }
  const writes = [prisma.appSetting.upsert({ where: { key: SCANNED_KEY }, create: { key: SCANNED_KEY, value: new Date(Math.min(t, unread - 1)).toISOString() }, update: { value: new Date(Math.min(t, unread - 1)).toISOString() } })]
  if (read) {
    const value = JSON.stringify(pruneSeen(seen, t))
    writes.push(prisma.appSetting.upsert({ where: { key: SEEN_KEY }, create: { key: SEEN_KEY, value }, update: { value } }))
  }
  await Promise.all(writes)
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
  /** The question: "<sub-account id>:<its first photo's id>" (photo-texts-plan.ts askId). Answers send it back. */
  id: string
  /** The client's Genisys OS sub-account. */
  accountId: string
  clientId: string | null
  clientName: string
  person: string | null
  /** The phone they texted from (E.164). */
  from: string | null
  photos: { id: string; url: string; at: string }[]
  /** Their other waiting photos, asked about next. */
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
    // Newest first: past the cap, it's the oldest unanswered photos that are left out, never new ones.
    orderBy: { createdAt: 'desc' },
    take: 2000,
    select: { id: true, accountId: true, name: true, data: true, updatedAt: true },
  })
  if (!rows.length) return { asks: [], results: [] }
  const accountIds = [...new Set(rows.map((r) => r.accountId))]
  const accounts = new Map(
    (
      await prisma.hlAccount.findMany({
        where: { id: { in: accountIds } },
        select: { id: true, name: true, profile: true, archivedAt: true, client: { select: { id: true, name: true, contactName: true, siteUrl: true, archivedAt: true, lifecycle: true } } },
      })
    ).map((a) => [a.id, a]),
  )
  /** A client still with us: archived, churned and denied clients' photos aren't asked about. */
  const live = (id: string) => {
    const a = accounts.get(id)
    return a && !a.archivedAt && a.client && !a.client.archivedAt && !GONE.includes(a.client.lifecycle) ? a : null
  }
  const parsed = rows.map((r) => ({ ...r, d: readPhotoData(r.data) }))
  const waiting = parsed.flatMap((r) => (r.name === WAITING && r.d && live(r.accountId) ? [{ id: r.id, accountId: r.accountId, url: r.d.url, at: r.d.at, from: r.d.from, said: r.d.said, newAddress: r.d.newAddress }] : []))
  const asks: PhotoTextAsk[] = []
  for (const ask of photoAsks(waiting, now.getTime())) {
    const a = live(ask.accountId)!
    const p = readProfile(a.profile)
    const business = p.businessName?.trim() || a.client?.name || a.name
    const person = a.client?.contactName?.trim() || p.ownerName?.trim() || null
    const website = a.client?.siteUrl?.trim() || null
    const showsFeed = website ? await siteShowsWork(a.id).catch(() => false) : false
    const words = photoAskWords({ business, person, count: ask.photos.length, more: ask.more, site: website, showsFeed, said: ask.photos.find((x) => x.said)?.said, newAddress: ask.photos.find((x) => x.newAddress)?.from })
    asks.push({
      id: ask.id,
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

/** A photo an answer is acting on: taken from "waiting" under that answer's own mark, so no one else can. */
const DECIDING = 'deciding:'
/** A mark a crash left behind this long is lifted: the photos wait again. */
const DECIDING_STALE_MS = 5 * 60_000

/**
 * A person's answer to a client's photo question. Only photos still waiting are touched. The answer takes
 * every photo it showed in one conditional update, under a mark of its own, or takes none: two answers at
 * once (the Office and the Slack bot) can't each act on part of a question.
 */
export async function decidePhotoTexts(accountId: string, d: PhotoDecision, by: string): Promise<PhotoAnswer> {
  const shown = [...new Set(d.photos)].slice(0, 500)
  const waiting = await prisma.hlRecord.findMany({ where: { accountId, kind: PHOTO_TEXT_KIND, name: WAITING, id: { in: shown } }, select: { id: true } })
  const plan = planDecision(
    waiting.map((w) => w.id),
    { ...d, photos: shown },
  )
  if ('error' in plan) return { ok: false, reason: plan.error }
  const ids = [...plan.add, ...plan.decline]
  const mark = `${DECIDING}${randomUUID()}`
  const took = (await prisma.hlRecord.updateMany({ where: { id: { in: ids }, accountId, kind: PHOTO_TEXT_KIND, name: WAITING }, data: { name: mark } })).count
  if (took < ids.length) {
    // Another answer took some of them at the same moment: give back what this one took.
    if (took) await prisma.hlRecord.updateMany({ where: { id: { in: ids }, accountId, kind: PHOTO_TEXT_KIND, name: mark }, data: { name: WAITING } })
    return { ok: false, reason: took ? 'Someone answered this at the same moment. Look at it again.' : 'That question has already been answered.' }
  }
  // Each photo to its answer, with who answered and when (the Office feed groups by it). Only this answer's mark is matched.
  const at = new Date().toISOString()
  const adding = new Set(plan.add)
  const rows = await prisma.hlRecord.findMany({ where: { id: { in: ids }, accountId, kind: PHOTO_TEXT_KIND, name: mark }, select: { id: true, data: true } })
  for (const r of rows) {
    const status: PhotoStatus = adding.has(r.id) ? 'queued' : 'declined'
    await prisma.hlRecord.updateMany({ where: { id: r.id, name: mark }, data: { name: status, data: { ...(readPhotoData(r.data) ?? {}), decidedBy: by, decidedAt: at } } })
  }
  await dropDeclined(accountId, plan.decline).catch((err) => console.error('[photo texts] deleting declined emailed photos:', message(err)))
  const added = plan.add.length
  const declined = plan.decline.length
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

/** An emailed photo is in their Media Storage while it waits: a No takes it out again. */
async function dropDeclined(accountId: string, ids: string[]): Promise<void> {
  if (!ids.length) return
  const rows = await prisma.hlRecord.findMany({ where: { id: { in: ids }, accountId, kind: PHOTO_TEXT_KIND, name: 'declined' }, select: { data: true } })
  const mediaIds = rows.map((r) => readPhotoData(r.data)).flatMap((d) => (d?.via === 'email' && d.mediaId ? [d.mediaId] : []))
  if (mediaIds.length) await prisma.hlMedia.deleteMany({ where: { accountId, id: { in: mediaIds } } })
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

/** A download that failed for a while (GHL down, a timeout) is tried again this much later, this many times in all. */
const RETRY_MS = 5 * 60_000
const MAX_TRIES = 3

async function runQueue(): Promise<number> {
  await recoverStale()
  let done = 0
  for (let round = 0; round < 20; round++) {
    const rows = await prisma.hlRecord.findMany({ where: { kind: PHOTO_TEXT_KIND, name: 'queued' }, take: 100, select: { id: true, accountId: true, data: true } })
    const now = Date.now()
    // In the order they were texted, so the feed (newest first) ends with the last one sent on top; one waiting to be tried again waits.
    const queue = rows
      .map((r) => ({ ...r, d: readPhotoData(r.data) }))
      .filter((r) => !r.d?.retryAt || Date.parse(r.d.retryAt) <= now)
      .sort((a, b) => (a.d?.at ?? '').localeCompare(b.d?.at ?? '') || (a.d?.index ?? 0) - (b.d?.index ?? 0))
    if (!queue.length) break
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

/**
 * What a restart cut off: a photo half-added goes back in the queue (MAX_TRIES in all), and photos an
 * answer had marked but not finished wait for an answer again.
 */
async function recoverStale(now = Date.now()): Promise<void> {
  await prisma.hlRecord.updateMany({ where: { kind: PHOTO_TEXT_KIND, name: { startsWith: DECIDING }, updatedAt: { lt: new Date(now - DECIDING_STALE_MS) } }, data: { name: WAITING } })
  const stale = await prisma.hlRecord.findMany({ where: { kind: PHOTO_TEXT_KIND, name: 'adding', updatedAt: { lt: new Date(now - STALE_MS) } }, select: { id: true, data: true } })
  for (const r of stale) {
    const d = readPhotoData(r.data)
    const tries = (d?.tries ?? 0) + 1
    if (!d || tries >= MAX_TRIES) {
      await prisma.hlRecord.updateMany({ where: { id: r.id, name: 'adding' }, data: { name: 'failed', data: { ...(d ?? {}), detail: 'The Hub restarted while adding it, more than once.' } } })
      continue
    }
    await prisma.hlRecord.updateMany({ where: { id: r.id, name: 'adding' }, data: { name: 'queued', data: { ...d, tries } } })
  }
}

async function fail(id: string, d: PhotoData | null, detail: string): Promise<void> {
  await prisma.hlRecord.update({ where: { id }, data: { name: 'failed', data: { ...(d ?? {}), detail } } })
}

/** Not a photo after all (a PDF, a contact card): left out, not an error anyone can fix. */
async function notAPhoto(id: string, d: PhotoData, detail: string): Promise<void> {
  await prisma.hlRecord.update({ where: { id }, data: { name: 'declined', data: { ...d, detail } } })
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
  if (d.via === 'email') {
    // Resized and cleaned when it came in: only the feed record is left to write.
    const media = d.mediaId ? await prisma.hlMedia.findFirst({ where: { id: d.mediaId, accountId }, select: { id: true } }) : null
    if (!media) return fail(id, d, 'It was deleted from their Media Storage before it was put up.')
    await prisma.hlRecord.createMany({ data: [{ accountId, kind: WORK_PHOTO_KIND, ghlId: feedKey(id), name: '', data: { mediaId: media.id, caption: '', from: d.from, at: d.at, shown: true } }], skipDuplicates: true })
    await prisma.hlRecord.update({ where: { id }, data: { name: 'added', data: { ...d, addedAt: new Date().toISOString() } } })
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
  if (!got.ok) {
    const tries = (d.tries ?? 0) + 1
    const detail = `Couldn’t download it from GHL (${got.why}).`
    // GHL down or slow for a while: tried again in a few minutes, not given up on.
    if (got.again && tries < MAX_TRIES) {
      await prisma.hlRecord.update({ where: { id }, data: { name: 'queued', data: { ...d, url, tries, detail, retryAt: new Date(Date.now() + RETRY_MS).toISOString() } } })
      return
    }
    return fail(id, { ...d, url, tries }, detail)
  }
  if (!imageKind(got.bytes)) return notAPhoto(id, { ...d, url }, 'It isn’t a JPEG, PNG or WebP photo, so it wasn’t put up.')
  const photo = await webPhoto(got.bytes)
  if (!photo) return fail(id, { ...d, url }, 'It couldn’t be resized and cleaned of its location data, so it wasn’t put up.')
  const media = await saveMedia({ accountId, bytes: photo.bytes, name: `job-photo-${d.at.slice(0, 10)}`, by: PHOTO_TEXT_BY(d.from) })
  let mediaId = media.id
  try {
    await prisma.hlRecord.create({ data: { accountId, kind: WORK_PHOTO_KIND, ghlId: feedKey(id), name: '', data: { mediaId: media.id, caption: '', from: d.from, at: d.at, shown: true } } })
  } catch (err) {
    if ((err as { code?: string } | null)?.code !== 'P2002') throw err
    // Another run put it up first: keep theirs, and drop this copy from their Media Storage.
    await prisma.hlMedia.delete({ where: { id: media.id } }).catch(() => undefined)
    const theirs = (await prisma.hlRecord.findUnique({ where: key, select: { data: true } }))?.data as { mediaId?: unknown } | null
    if (typeof theirs?.mediaId === 'string') mediaId = theirs.mediaId
  }
  await prisma.hlRecord.update({ where: { id }, data: { name: 'added', data: { ...d, url, mediaId, addedAt: new Date().toISOString(), detail: undefined, retryAt: undefined } } })
}

/** The photo's bytes, from an https link on the web, no more than MAX_DOWNLOAD_BYTES. `again`: worth another try later. */
async function download(url: string): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; why: string; again: boolean }> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return { ok: false, why: 'not a link', again: false }
  }
  if (u.protocol !== 'https:' || privateHost(u.hostname)) return { ok: false, why: 'not a link on the web', again: false }
  let res: Response
  try {
    res = await fetch(u, { redirect: 'follow', signal: AbortSignal.timeout(20_000), headers: { accept: 'image/*' } })
  } catch (err) {
    return { ok: false, why: message(err).slice(0, 120), again: true }
  }
  if (!res.ok || !res.body) return { ok: false, why: `it answered ${res.status}`, again: res.status >= 500 || res.status === 429 || res.status === 408 }
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_DOWNLOAD_BYTES) {
      await reader.cancel().catch(() => undefined)
      return { ok: false, why: 'over 15 MB', again: false }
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
    if (r.kept) console.log(`[photo texts] ${r.kept} new photo(s) in ${r.read} client conversation(s)`)
  } catch (err) {
    logOnce('scan', `[photo texts] reading the GHL line failed (tried again every 2 minutes; logged hourly): ${message(err)}`)
  } finally {
    scanning = false
  }
}
