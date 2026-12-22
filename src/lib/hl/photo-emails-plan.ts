/**
 * Photos a client emails to alex@leadgenisys.com, as attachments or as links to Google Drive (Alex,
 * 2026-12-21: "there's a bunch of random scattered photos from clients in my email"). Which files in an
 * email are photos, and which links lead to them. Pure (tests load it): ./photo-emails.ts reads the
 * mailbox and keeps the photos, and from there they're asked about and put up like the texted ones
 * (./photo-texts.ts).
 */

/** How far back the mailbox is read. An email whose links aren't open to us is tried again this long. */
export const MAIL_LOOKBACK_MS = 14 * 86_400_000
/** Photos kept from one email. */
export const PHOTOS_PER_EMAIL = 60
/** An attached picture smaller than this is a signature's icon, not a job photo. */
export const MIN_PHOTO_BYTES = 25_000

const PICTURE_NAME = /\.(jpe?g|png|webp)$/i
const PICTURE_MIME = /^image\/(jpe?g|png|webp)$/i
/** Pictures mail programs and signatures put in by themselves: "image001.png", "Outlook-abc.png", "logo.png". */
const FURNITURE = /^(image\d{3}\.|outlook-|logo\b|signature|screenshot)/i
const PAPERWORK = /\b(e\.?i\.?n|irs|cp[- ]?575\w?|147-?c|w-?9|sosid|secretary of state|articles of (organization|incorporation)|social security|driver[’']?s? licen[cs]e|documents)\b/i

/**
 * An email about registration or tax papers: its pictures are never copied or asked about (Walkers
 * Modifications, 2026-12-16: the IRS letter with their EIN). A reply's subject is ours, so it isn't read.
 */
export const isPaperwork = (subject: string, words: string): boolean => PAPERWORK.test(`${/^\s*re:/i.test(subject) ? '' : subject}\n${words}`)

/** An attached file that can be a job photo. The bytes are checked again before it's kept. */
export function isPhotoFile(f: { name: string; mime: string; size: number }): boolean {
  if (f.size < MIN_PHOTO_BYTES || FURNITURE.test(f.name.trim())) return false
  return PICTURE_MIME.test(f.mime) || (/^(application\/octet-stream|image\/\*)$/i.test(f.mime) && PICTURE_NAME.test(f.name))
}

export type DriveLink = { kind: 'file' | 'folder'; id: string }

/** The Google Drive files and folders a message links to, in order, each once. */
export function driveLinks(text: string): DriveLink[] {
  const out: DriveLink[] = []
  const re = /https:\/\/(?:drive|docs)\.google\.com\/(?:(?:a\/[\w.-]+\/)?(file)\/(?:u\/\d+\/)?d\/([\w-]{15,})|drive\/(?:u\/\d+\/)?(folders)\/([\w-]{15,})|(?:open|uc)\?(?:[\w=&;-]*?[&;])?id=([\w-]{15,}))/gi
  for (const m of text.matchAll(re)) {
    const link: DriveLink = m[3] ? { kind: 'folder', id: m[4] } : { kind: 'file', id: m[2] ?? m[5] }
    if (!out.some((l) => l.id === link.id)) out.push(link)
  }
  return out
}

const nameKey = (s: string | null | undefined) => (s ?? '').toLowerCase().replace(/["“”]/g, '').replace(/\s+/g, ' ').trim()

/**
 * The one client whose contact has the sender's name, for mail from an address we don't have (Bulls Moving,
 * 2026-12-17: the owner wrote from their own Gmail). First and last name both; a name two clients share is nobody's.
 */
export function clientForName(clients: { id: string; person: string | null | undefined }[], from: string): string | null {
  const name = nameKey(/^([^<]+)</.exec(from)?.[1])
  if (!name.includes(' ') || name.includes('@')) return null
  const hits = clients.filter((c) => nameKey(c.person) === name)
  return hits.length === 1 ? hits[0].id : null
}

/** What the email said, for the person answering: not its links, file names, or what mail apps put in place of a picture. */
export const mailSaid = (words: string): string =>
  words
    .replace(/\[(?:image|cid):[^\]]*\]/gi, ' ')
    .replace(/<?https?:\/\/\S+>?/g, ' ')
    .replace(/\S+\.(jpe?g|png|webp|heic)\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** The key of an emailed photo's record: one per attachment or Drive file, so an email read twice adds nothing twice. */
export const mailPhotoKey = (messageId: string, part: string) => `email:${messageId}:${part}`

/** Which emails were dealt with (`done`), and which wait for their links to be shared (`waiting`: when last tried). */
export type MailSeen = { done: Record<string, number>; waiting: Record<string, number> }

export function readMailSeen(raw: string | null | undefined): MailSeen {
  const times = (v: unknown): Record<string, number> =>
    v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]))) : {}
  try {
    const v = JSON.parse(raw ?? '') as { done?: unknown; waiting?: unknown } | null
    return { done: times(v?.done), waiting: times(v?.waiting) }
  } catch {
    return { done: {}, waiting: {} }
  }
}

/** Unshared links are tried again this often. */
export const RETRY_LINKS_MS = 60 * 60_000

/** The emails to read now: not dealt with, and not one whose links were tried within the hour. */
export const mailToRead = (ids: string[], seen: MailSeen, now: number): string[] => ids.filter((id) => seen.done[id] === undefined && !(now - (seen.waiting[id] ?? -Infinity) < RETRY_LINKS_MS))

/** Only emails still inside the lookback (and a day over) can come up again. */
export function pruneMailSeen(seen: MailSeen, now: number): MailSeen {
  const keep = (m: Record<string, number>) => Object.fromEntries(Object.entries(m).filter(([, at]) => at >= now - MAIL_LOOKBACK_MS - 86_400_000))
  return { done: keep(seen.done), waiting: keep(seen.waiting) }
}

/** The Changes Board card for photos the Hub can't open: what happened, and what to ask the client. */
export function lockedCard(o: { person: string; locked: number; kept: number }): { summary: string; details: string } {
  const n = o.locked
  const s = n === 1 ? '' : 's'
  return {
    summary: `Get ${n} photo${s} ${o.person} emailed as Drive link${s} we can’t open`.slice(0, 140),
    details: [
      `${o.person} emailed ${n} Google Drive link${s} that ${n === 1 ? 'isn’t' : 'aren’t'} shared with us, so nobody here can open ${n === 1 ? 'it' : 'them'}.${o.kept ? ` The other ${o.kept} photo${o.kept === 1 ? '' : 's'} in the email came through.` : ''}`,
      'Ask them to text the photos, attach them to an email, or set the links to “Anyone with the link”.',
      'If they share the links within two weeks, the Hub picks the photos up by itself and asks about them in the Office.',
    ].join('\n'),
  }
}
