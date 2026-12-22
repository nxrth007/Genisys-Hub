import { prisma } from '@/lib/prisma'
import { driveFolderImages, driveImage } from '@/lib/drive'
import { listConnectedAccounts, listMailIds, readMailAttachment, readMailBody, readMailHead } from '@/lib/gmail'
import { clientForEmail, clip, emailIndex, emailKey, htmlToText, isTeamEmail, newPart } from '@/lib/site-changes/plan'
import { readProfile } from './accounts'
import { saveMedia } from './media'
import { clientForName, driveLinks, isPaperwork, isPhotoFile, lockedCard, MAIL_LOOKBACK_MS, mailPhotoKey, mailSaid, mailToRead, PHOTOS_PER_EMAIL, pruneMailSeen, readMailSeen } from './photo-emails-plan'
import { PHOTO_TEXT_KIND, type PhotoData, type PhotoStatus } from './photo-texts-plan'
import { webPhoto } from './work-photos'

/**
 * Photos a client emails to alex@leadgenisys.com, put on their website after a person's Yes.
 * ./photo-emails-plan.ts has the rules. Every 5 minutes the live Hub looks for new mail from a client's
 * own address (or, from an address we don't have, a client's own name), and keeps its photos: the attached ones, and the ones behind Google Drive links (phones
 * send big photos that way), read with alex@'s Drive. Each is resized and stripped of its metadata at
 * once and kept in the client's Media Storage beside a photo_text record, so from there it's a texted
 * photo: Forge asks in the Office, and a Yes puts it in their Recent Work feed (./photo-texts.ts), live
 * on their website with no Lovable credits and no publish. A No deletes the kept copies.
 *
 * Drive links that aren't shared with us become one card on Sites → Changes Board, and are tried again
 * every hour for two weeks. Nothing is sent to anyone, and nothing in Gmail is marked or moved.
 */

const MAILBOX = 'alex@leadgenisys.com'
/** v2: mail set aside before senders were also matched by name is looked at once more. */
const SEEN_KEY = 'hl.photoEmails.seen.v2'
/** Clients that have left aren't asked about. */
const GONE = ['churned', 'denied']
/** Emails listed at most per scan (two weeks of the mailbox). */
const MAX_LISTED = 2000
const MAX_FILE_BYTES = 25 * 1024 * 1024
/** Bigger than any phone's photo; unpacking one takes 4 bytes a pixel. */
const MAX_PIXELS = 60_000_000

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Who sent a photo in, on its media row. */
export const PHOTO_EMAIL_BY = (email: string) => `photo-email:${email}`

/** Each live client sub-account's email addresses (and site domain), and whose photos they'd be. */
async function senders() {
  const accounts = await prisma.hlAccount.findMany({
    where: { archivedAt: null, client: { is: { archivedAt: null, lifecycle: { notIn: GONE } } } },
    select: { id: true, name: true, profile: true, client: { select: { id: true, contactName: true, contactEmail: true, siteUrl: true, intakes: { select: { leadEmail: true } } } } },
  })
  return {
    byId: new Map(accounts.map((a) => [a.id, a])),
    people: accounts.map((a) => ({ id: a.id, person: a.client?.contactName })),
    index: emailIndex(
      accounts.map((a) => ({
        clientId: a.id,
        emails: [a.client?.contactEmail, readProfile(a.profile).notifyEmail, ...(a.client?.intakes ?? []).map((i) => i.leadEmail)],
        siteUrl: a.client?.siteUrl ?? null,
      })),
    ),
  }
}

type Source = { part: string; bytes: () => Promise<Uint8Array | null> }

export type MailPhotoScan = { emails: number; read: number; kept: number; locked: number; failed: number }

/** Read the mailbox once: new photos from clients are kept, waiting for a person's answer. */
export async function scanPhotoEmails(now = new Date()): Promise<MailPhotoScan> {
  const t = now.getTime()
  const out: MailPhotoScan = { emails: 0, read: 0, kept: 0, locked: 0, failed: 0 }
  if (!(await listConnectedAccounts()).some((a) => a.email.toLowerCase() === MAILBOX)) return out
  const seen = readMailSeen((await prisma.appSetting.findUnique({ where: { key: SEEN_KEY } }))?.value)
  const listed = await listMailIds(MAILBOX, `after:${Math.floor((t - MAIL_LOOKBACK_MS) / 1000)} -from:me -in:spam -in:trash -in:chats`, MAX_LISTED)
  out.emails = listed.length
  const due = mailToRead(listed.map((m) => m.id), seen, t)
  if (!due.length) return out
  const { byId, index, people } = await senders()
  // Oldest first, one at a time: photos are unpacked in memory.
  for (const id of due.reverse()) {
    try {
      const head = await readMailHead(MAILBOX, id)
      const known = clientForEmail(index, head.from)
      const accountId = known ?? (isTeamEmail(emailKey(head.from)) ? null : clientForName(people, head.from))
      const account = accountId ? byId.get(accountId) : undefined
      if (!account) {
        seen.done[id] = t
        continue
      }
      const r = await keepFrom(id, { id: account.id, clientId: account.client?.id ?? null, person: account.client?.contactName?.trim() || account.name, newAddress: !known }, head)
      out.read++
      out.kept += r.kept
      out.locked += r.locked
      if (r.locked) seen.waiting[id] = t
      else {
        seen.done[id] = t
        delete seen.waiting[id]
      }
    } catch (err) {
      // Google down, or a file that wouldn't come: tried again within the hour.
      out.failed++
      seen.waiting[id] = t
      console.warn(`[photo emails] email ${id} couldn’t be read (tried again in an hour): ${message(err)}`)
    }
  }
  const value = JSON.stringify(pruneMailSeen(seen, t))
  await prisma.appSetting.upsert({ where: { key: SEEN_KEY }, create: { key: SEEN_KEY, value }, update: { value } })
  return out
}

async function keepFrom(id: string, client: { id: string; clientId: string | null; person: string; newAddress: boolean }, head: { from: string; subject: string; date: Date; threadId: string | null }): Promise<{ kept: number; locked: number }> {
  const body = await readMailBody(MAILBOX, id)
  const words = newPart(body.text || htmlToText(body.html))
  if (isPaperwork(head.subject, words)) return { kept: 0, locked: 0 }
  const sources: Source[] = body.files.flatMap((f, n) => (isPhotoFile(f) && f.size <= MAX_FILE_BYTES ? [{ part: `f${n}`, bytes: () => readMailAttachment(MAILBOX, id, f.attachmentId) }] : []))
  // Links in the new part only: a reply quotes the ones before it.
  const inText = driveLinks(words)
  let locked = 0
  for (const link of inText.length ? inText : driveLinks(body.html.split(/class="?gmail_quote/i)[0])) {
    if (link.kind === 'file') {
      sources.push({ part: `d${link.id}`, bytes: async () => {
        const got = await driveImage(MAILBOX, link.id, MAX_FILE_BYTES)
        if (got === 'locked') locked++
        return got === 'locked' || got === 'not_a_photo' ? null : got
      } })
      continue
    }
    const files = await driveFolderImages(MAILBOX, link.id, PHOTOS_PER_EMAIL)
    if (files === 'locked') locked++
    else for (const fileId of files) sources.push({ part: `d${fileId}`, bytes: async () => {
      const got = await driveImage(MAILBOX, fileId, MAX_FILE_BYTES)
      return typeof got === 'string' ? null : got
    } })
  }

  const wanted = sources.slice(0, PHOTOS_PER_EMAIL)
  const have = new Set((await prisma.hlRecord.findMany({ where: { accountId: client.id, kind: PHOTO_TEXT_KIND, ghlId: { in: wanted.map((s) => mailPhotoKey(id, s.part)) } }, select: { ghlId: true } })).map((r) => r.ghlId))
  const from = emailKey(head.from)
  // The words that aren't links or file names: "here is my logo" tells the person answering what these are.
  const said = clip([head.subject.replace(/^((re|fwd?):\s*)+/i, '').trim(), mailSaid(words)].filter(Boolean).join(': '), 160)
  const status: PhotoStatus = 'waiting'
  let kept = 0
  for (const [index, s] of wanted.entries()) {
    const ghlId = mailPhotoKey(id, s.part)
    if (have.has(ghlId)) continue
    const bytes = await s.bytes()
    const photo = bytes && (await webPhoto(bytes, { maxPixels: MAX_PIXELS }))
    if (!photo) continue
    const media = await saveMedia({ accountId: client.id, bytes: photo.bytes, name: `job-photo-${head.date.toISOString().slice(0, 10)}`, by: PHOTO_EMAIL_BY(from) })
    const data: PhotoData = { conversationId: head.threadId ?? '', messageId: id, index, url: media.url, at: head.date.toISOString(), from, via: 'email', mediaId: media.id, ...(said ? { said } : {}), ...(client.newAddress ? { newAddress: true } : {}) }
    try {
      await prisma.hlRecord.create({ data: { accountId: client.id, kind: PHOTO_TEXT_KIND, ghlId, name: status, data } })
      kept++
    } catch (err) {
      // Another process (a deploy overlap) kept it first: this copy goes.
      await prisma.hlMedia.delete({ where: { id: media.id } }).catch(() => undefined)
      if ((err as { code?: string } | null)?.code !== 'P2002') throw err
    }
  }

  if (locked && client.clientId) {
    await prisma.siteChangeTicket.createMany({
      data: [{
        clientId: client.clientId,
        status: 'new',
        ...lockedCard({ person: client.person, locked, kept: kept + have.size }),
        page: 'Gallery',
        kind: 'photos',
        original: clip(words) || null,
        source: 'email',
        // One card per email, however often its links are tried.
        sourceKey: `email:${id}:photos`,
        threadRef: head.threadId,
        fromLabel: head.from.trim() || from,
        receivedAt: head.date,
        attachments: [],
        createdBy: 'scan',
        history: [{ at: new Date().toISOString(), by: 'scan', what: `photo links in an email from ${from} that aren’t shared with us` }],
      }],
      skipDuplicates: true,
    })
  }
  return { kept, locked }
}

const SCAN_EVERY_MS = 5 * 60_000
let nextScanAt = 0
let scanning = false

/** Every minute: the mailbox is read every 5 (the live Hub only; it reads, and sends nothing). */
export async function maybeRunPhotoEmails(nowMs = Date.now()): Promise<void> {
  if (process.env.NODE_ENV !== 'production' || scanning || nowMs < nextScanAt) return
  nextScanAt = nowMs + SCAN_EVERY_MS
  scanning = true
  try {
    const r = await scanPhotoEmails(new Date(nowMs))
    if (r.kept || r.locked || r.failed) console.log(`[photo emails] ${r.kept} new photo(s), ${r.locked} link(s) not shared with us, ${r.failed} email(s) to try again`)
  } catch (err) {
    console.warn(`[photo emails] reading ${MAILBOX} failed (tried again in 5 minutes): ${message(err)}`)
  } finally {
    scanning = false
  }
}
