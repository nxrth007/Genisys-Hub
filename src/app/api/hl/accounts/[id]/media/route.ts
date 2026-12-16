import { NextResponse } from 'next/server'
import { hlAccountOr404, hlError, hlGuard, HlInputError, jsonBody, str } from '@/lib/hl/http'
import { copyMediaFromUrl, deleteMedia, listMedia, logoPrompt, MAX_MEDIA_BYTES, PEAKFINITY_STUDIO_URL, saveMedia, setLogo, type MediaItem } from '@/lib/hl/media'

type Ctx = { params: Promise<{ id: string }> }

/** A form field or JSON value that means yes: true, "1", "true", "yes". */
const isYes = (v: unknown) => v === true || (typeof v === 'string' && /^(1|true|yes)$/i.test(v.trim()))

/**
 * GET: the sub-account's own media (src/lib/hl/media.ts).
 * GET ?prompt=1: also the Peakfinity Studio logo prompt from the client's onboarding answers.
 */
export async function GET(req: Request, { params }: Ctx) {
  const guard = await hlGuard()
  if (guard instanceof NextResponse) return guard
  const { id } = await params
  const account = await hlAccountOr404(id)
  if (account instanceof NextResponse) return account
  try {
    const wantPrompt = new URL(req.url).searchParams.get('prompt') === '1'
    const [media, prompt] = await Promise.all([listMedia(id), wantPrompt ? logoPrompt(id) : null])
    return NextResponse.json({ media, ...(wantPrompt ? { prompt, studioUrl: PEAKFINITY_STUDIO_URL } : {}) })
  } catch (err) {
    return hlError(err, 'load media')
  }
}

/**
 * POST multipart { file, setLogo? }: upload an image.
 * POST { url, setLogo? }: copy the image at a link (Peakfinity Studio's and ChatGPT's expire).
 * POST { action: 'set-logo', mediaId }: make it the Business Profile logo.
 * With setLogo ("1" / true) the new image becomes the logo in the same call: every form
 * and the chat bubble show it (the form editor's Replace, `scripts/hub.mjs … --file`).
 */
export async function POST(req: Request, { params }: Ctx) {
  const guard = await hlGuard()
  if (guard instanceof NextResponse) return guard
  const { id } = await params
  const account = await hlAccountOr404(id)
  if (account instanceof NextResponse) return account
  try {
    const andLogo = async (media: MediaItem, wanted: boolean) => NextResponse.json({ media, ...(wanted ? { logoUrl: await setLogo(id, media.id) } : {}) })
    if ((req.headers.get('content-type') ?? '').startsWith('multipart/form-data')) {
      const form = await req.formData()
      const file = form.get('file')
      if (!(file instanceof File)) throw new HlInputError('Choose an image to upload.')
      if (file.size > MAX_MEDIA_BYTES) throw new HlInputError('That image is over 5 MB. A logo needs far less: export a smaller one.')
      const media = await saveMedia({ accountId: id, bytes: new Uint8Array(await file.arrayBuffer()), name: file.name, by: guard.email })
      return andLogo(media, isYes(form.get('setLogo')))
    }
    const body = await jsonBody(req)
    if (body.action === 'set-logo') {
      const mediaId = str(body.mediaId)
      if (!mediaId) throw new HlInputError('Which image?')
      return NextResponse.json({ logoUrl: await setLogo(id, mediaId) })
    }
    const url = str(body.url)
    if (!url) throw new HlInputError('Paste a link to the image, or upload the file.')
    return andLogo(await copyMediaFromUrl({ accountId: id, url, by: guard.email }), isYes(body.setLogo))
  } catch (err) {
    return hlError(err, 'save media')
  }
}

/** DELETE ?mediaId=: remove an image (not the one that's the logo). */
export async function DELETE(req: Request, { params }: Ctx) {
  const guard = await hlGuard()
  if (guard instanceof NextResponse) return guard
  const { id } = await params
  const account = await hlAccountOr404(id)
  if (account instanceof NextResponse) return account
  try {
    const mediaId = new URL(req.url).searchParams.get('mediaId')
    if (!mediaId) throw new HlInputError('Which image?')
    await deleteMedia(id, mediaId)
    return NextResponse.json({ ok: true })
  } catch (err) {
    return hlError(err, 'delete media')
  }
}
