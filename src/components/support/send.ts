import { useRef } from 'react'
import { FORM_PHOTOS_KEY } from '@/lib/hl/form-photo-limits'
import type { PickedPhoto } from '@/components/genisys-os/photo-field'

const newKey = (): string => (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join(''))

/**
 * The key a send carries: the same one while the same message is tried again, so it's never kept twice, and a
 * new one once it's been changed, so the change is never lost.
 */
export function useSendKey(): (body: string, photos: PickedPhoto[]) => string {
  const last = useRef<{ of: string; key: string } | null>(null)
  return (body, photos) => {
    const of = JSON.stringify([body, photos.map((p) => p.id)])
    if (last.current?.of !== of) last.current = { of, key: newKey() }
    return last.current.key
  }
}

/** Post a support message with its photos; the answer, or an Error in words for the person (src/lib/support/request.ts). */
export async function sendMessage<T>(url: string, fields: Record<string, string>, photos: PickedPhoto[]): Promise<T> {
  const body = new FormData()
  for (const [k, v] of Object.entries(fields)) body.append(k, v)
  photos.forEach((p, i) => body.append(FORM_PHOTOS_KEY, p.blob, `photo-${i + 1}.jpg`))
  let res: Response
  try {
    res = await fetch(url, { method: 'POST', body })
  } catch {
    throw new Error('No connection, so it wasn’t sent. Your message is still here: try again.')
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error || `It didn’t send (${res.status}). Your message is still here: try again.`)
  return data
}
