import { prisma } from '@/lib/prisma'
import { MAX_FORM_PHOTOS } from './form-photo-limits'
import { webPhoto } from './work-photos'

/**
 * Photos sent in with a website form or chat (HlFormPhoto), on forms with photo upload switched on
 * (HlFormSettings.photoUpload, off by default). They come from anyone on the internet, so each one is
 * re-encoded to a plain web-size JPEG before it's kept: that drops anything hidden in the file and its
 * metadata (a phone photo carries the GPS position of the customer's home). They're served only to the
 * sub-account's own logins and Genisys (/api/hl/accounts/<id>/form-photos/<photo>), never at a public link.
 */

/** The whole post. The form's own page shrinks photos first, so six are normally 2 to 3 MB. */
export const MAX_FORM_BODY_BYTES = 25 * 1024 * 1024
/** One photo, as sent. */
const MAX_PHOTO_BYTES = 10 * 1024 * 1024
/** Bigger than any phone's usual photo; far under what would trouble the Hub's 2 GB to open. */
const MAX_PHOTO_PIXELS = 50_000_000

/** The form as posted, or null when it's over the cap: stopped while it arrives, whatever length it claimed. */
export async function cappedFormData(req: Request, max = MAX_FORM_BODY_BYTES): Promise<FormData | null> {
  if (Number(req.headers.get('content-length')) > max) return null
  const chunks: Uint8Array<ArrayBuffer>[] = []
  let total = 0
  const reader = req.body?.getReader()
  while (reader) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > max) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return new Response(new Blob(chunks), { headers: { 'content-type': req.headers.get('content-type') ?? '' } }).formData()
}

export type KeepablePhoto = { position: number; mimeType: string; sizeBytes: number; content: Uint8Array<ArrayBuffer> }

/** The photos worth keeping, made safe, one at a time (memory); `failed` counts the ones that couldn't be. */
export async function keepableFormPhotos(files: Blob[]): Promise<{ photos: KeepablePhoto[]; failed: number }> {
  const photos: KeepablePhoto[] = []
  for (const file of files.slice(0, MAX_FORM_PHOTOS)) {
    if (file.size > MAX_PHOTO_BYTES) continue
    const photo = await webPhoto(new Uint8Array(await file.arrayBuffer()), { maxPixels: MAX_PHOTO_PIXELS }).catch(() => null)
    if (photo) photos.push({ position: photos.length, mimeType: photo.mime, sizeBytes: photo.bytes.length, content: new Uint8Array(photo.bytes) })
  }
  return { photos, failed: files.length - photos.length }
}

/**
 * A photo's bytes for someone signed in to its sub-account; null when it isn't theirs. A contractor sees one
 * only once its submission has become a lead: what the spam screen is still checking or holds is Genisys's.
 */
export async function formPhotoFile(accountId: string, photoId: string, o: { admin: boolean }) {
  return prisma.hlFormPhoto.findFirst({
    where: { id: photoId, submission: { accountId, ...(o.admin ? {} : { contactId: { not: null } }) } },
    select: { mimeType: true, sizeBytes: true, content: true },
  })
}
