'use client'

import { useEffect, useRef, useState } from 'react'
import { DEFAULT_PHOTO_LABEL, FORM_PHOTOS_KEY, MAX_FORM_PHOTOS, PHOTO_ACCEPT, PHOTO_SIDE } from '@/lib/hl/form-photo-limits'
import type { HlFormSettings } from '@/lib/hl/types'

/**
 * "Add photos" on a website form or the chat widget, when the form has it switched on. Each photo is shrunk
 * in the visitor's browser as it's picked, so a phone's 5 MB photos send in seconds on a weak signal, and
 * shows as a thumbnail they can take off again.
 */

export type PickedPhoto = { id: number; blob: Blob; url: string }

/** Web size, as a JPEG; null when the browser can't open it. */
async function shrink(file: File): Promise<Blob | null> {
  const src = URL.createObjectURL(file)
  try {
    const img = new Image()
    img.src = src
    await img.decode()
    const scale = Math.min(1, PHOTO_SIDE / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    // A see-through PNG goes on white, not the black a JPEG would give it.
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
    return await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.85))
  } catch {
    return null
  } finally {
    URL.revokeObjectURL(src)
  }
}

export type PhotoPicker = { photos: PickedPhoto[]; adding: boolean; problem: string | null; add: (files: File[]) => Promise<void>; remove: (id: number) => void }

export function usePhotoPicker(): PhotoPicker {
  const [photos, setPhotos] = useState<PickedPhoto[]>([])
  const [adding, setAdding] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const nextId = useRef(1)
  const made = useRef<string[]>([])
  // The thumbnails' links are freed when the form goes away: the chat still shows them once sent.
  useEffect(() => {
    const urls = made.current
    return () => urls.forEach((u) => URL.revokeObjectURL(u))
  }, [])

  async function add(files: File[]) {
    const room = MAX_FORM_PHOTOS - photos.length
    setAdding(true)
    setProblem(null)
    let unread = 0
    // One at a time: a phone can run out of memory opening six big photos at once.
    for (const file of files.slice(0, room)) {
      const blob = await shrink(file)
      if (!blob) {
        unread++
        continue
      }
      const photo = { id: nextId.current++, blob, url: URL.createObjectURL(blob) }
      made.current.push(photo.url)
      setPhotos((p) => [...p, photo])
    }
    setAdding(false)
    if (unread) setProblem(unread === 1 ? 'One photo couldn’t be opened. Try a JPEG or PNG.' : `${unread} photos couldn’t be opened. Try JPEG or PNG.`)
    else if (files.length > room) setProblem(`You can add up to ${MAX_FORM_PHOTOS} photos.`)
  }

  return {
    photos,
    adding,
    problem,
    add,
    remove: (id) => {
      setPhotos((p) => p.filter((x) => x.id !== id))
      setProblem(null)
    },
  }
}

/** Send a form: as JSON, or with its photos as a file upload. */
export function postForm(formId: string, answers: Record<string, string | boolean>, photos: PickedPhoto[]): Promise<Response> {
  const url = `/api/hl/public/forms/${formId}`
  if (!photos.length) return fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(answers) })
  const body = new FormData()
  for (const [k, v] of Object.entries(answers)) body.append(k, String(v))
  photos.forEach((p, i) => body.append(FORM_PHOTOS_KEY, p.blob, `photo-${i + 1}.jpg`))
  return fetch(url, { method: 'POST', body })
}

/** What the thank-you adds when the Hub couldn't keep some of them. */
export const photosFailedText = (n: number | undefined) => (!n ? null : n === 1 ? 'One of your photos didn’t come through.' : `${n} of your photos didn’t come through.`)

/** The picker. It takes the form's own colours (--hl-*), and the chat panel's where a form sets none. */
export function PhotoField({ picker, settings, disabled }: { picker: PhotoPicker; settings: HlFormSettings; disabled?: boolean }) {
  const { photos, adding, problem } = picker
  const label = settings.photoLabel?.trim() || DEFAULT_PHOTO_LABEL
  const full = photos.length >= MAX_FORM_PHOTOS
  const off = disabled || adding
  const text = 'var(--hl-text, #101828)'
  const tile = 'relative h-[72px] w-[72px] overflow-hidden rounded-lg border border-[var(--hl-input-border,#E4E7EC)] bg-[var(--hl-input-bg,#FCFCFD)]'
  return (
    <div role="group" aria-label={label} className="flex flex-col gap-1.5">
      <span className="text-[13px] font-medium" style={{ color: `color-mix(in srgb, ${text} 85%, transparent)` }}>
        {label}
      </span>
      <div className="flex flex-wrap gap-2">
        {photos.map((p, i) => (
          <span key={p.id} className={tile}>
            {/* eslint-disable-next-line @next/next/no-img-element -- a photo on the visitor's own device */}
            <img src={p.url} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />
            <button
              type="button"
              disabled={disabled}
              onClick={() => picker.remove(p.id)}
              aria-label={`Remove photo ${i + 1}`}
              className="absolute right-0 top-0 grid h-7 w-7 place-items-center rounded-bl-lg bg-black/60 text-white transition hover:bg-black/80"
            >
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" aria-hidden>
                <path d="M18 6 6 18M6 6l12 12" />
              </svg>
            </button>
          </span>
        ))}
        {!full && (
          <label
            className={`flex cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-[var(--hl-input-border,#D0D5DD)] bg-[var(--hl-input-bg,#FCFCFD)] text-[13.5px] font-medium text-[var(--hl-input-text,#344054)] transition hover:border-[var(--hl-c)] has-[:focus-visible]:border-[var(--hl-c)] has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-[color-mix(in_srgb,var(--hl-c)_15%,transparent)] ${photos.length ? 'h-[72px] w-[72px]' : 'h-11 w-full'} ${off ? 'pointer-events-none opacity-60' : ''}`}
          >
            <input
              type="file"
              multiple
              accept={PHOTO_ACCEPT}
              disabled={off}
              aria-label="Add photos"
              className="sr-only"
              onChange={(e) => {
                const files = [...(e.target.files ?? [])]
                e.target.value = ''
                if (files.length) void picker.add(files)
              }}
            />
            {adding ? (
              <svg className="animate-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
                <path d="M21 12a9 9 0 1 1-6.2-8.6" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z" />
                <circle cx="12" cy="13" r="3" />
              </svg>
            )}
            {!photos.length && (adding ? 'Adding…' : `Add up to ${MAX_FORM_PHOTOS} photos`)}
          </label>
        )}
      </div>
      {problem && (
        <p role="alert" className="text-[12px] text-[#B42318]">
          {problem}
        </p>
      )}
    </div>
  )
}
