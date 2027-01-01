import { HlInputError, str } from '@/lib/hl/http'
import { cappedFormData, keepableFormPhotos, type KeepablePhoto } from '@/lib/hl/form-photos'
import { FORM_PHOTOS_KEY } from '@/lib/hl/form-photo-limits'
import { checkBody, requestKey } from './plan'

/** What a send carries (components/support/send.ts): the words, the photos made safe, and the press's own key. */
export type Sent = { body: string; photos: KeepablePhoto[]; requestKey: string | null; field: (name: string) => string | null }

/** A message as posted, checked, or an HlInputError the person can act on. */
export async function readMessage(req: Request, o: { starting: boolean }): Promise<Sent> {
  const form = await cappedFormData(req).catch(() => {
    throw new HlInputError('That didn’t arrive in one piece. Try again.')
  })
  if (!form) throw new HlInputError('Those photos are too big to send together. Send fewer at a time.')
  const files = form.getAll(FORM_PHOTOS_KEY).filter((f): f is File => typeof f !== 'string' && f.size > 0)
  const checked = checkBody(form.get('body'), { photos: files.length, starting: o.starting })
  if ('error' in checked) throw new HlInputError(checked.error)
  const { photos, failed } = await keepableFormPhotos(files)
  // Nothing is kept with a photo missing: they'd think we have it.
  if (failed) throw new HlInputError(failed === 1 ? 'One of the photos couldn’t be read. Take it off and try again.' : `${failed} of the photos couldn’t be read. Take them off and try again.`)
  return { ...checked, photos, requestKey: requestKey(form.get('requestKey')), field: (name) => str(form.get(name)) }
}

/** A photo's bytes, for a signed-in viewer's browser only. */
export const photoResponse = (p: { mimeType: string; sizeBytes: number; content: Uint8Array }) =>
  new Response(new Uint8Array(p.content), {
    headers: {
      'content-type': p.mimeType,
      'content-length': String(p.sizeBytes),
      'cache-control': 'private, max-age=31536000, immutable',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
    },
  })
