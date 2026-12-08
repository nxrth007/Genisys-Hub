/**
 * The onboarding uploads, zipped: the Files section's Extract on the Clients
 * page (GET /api/clients/:id/uploads). What goes in the zip and under what
 * names is decided here, without the database; the route only reads the
 * intake and streams the result (src/lib/zip-stream.ts).
 *
 * The uploads live in the onboarding form's storage (Lovable Cloud / Supabase)
 * behind signed links that the intake holds. The Hub fetches each one as the
 * zip reaches it, so the whole zip is never in memory at once.
 */
import type { ZipEntry } from './zip-stream'

/** One upload to zip: where it is, and its name inside the zip. */
export type UploadFile = { url: string; name: string }

/** How long one upload may take to arrive. The form's storage answers in seconds. */
export const FETCH_TIMEOUT_MS = 2 * 60_000

/** Characters a file name can't hold on Windows or macOS, and control characters. */
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f\u007f]+/g

/**
 * A name any desktop can unzip: no path separators or reserved characters, no
 * leading or trailing dots or spaces, at most 120 characters with the extension
 * kept. Empty when nothing usable is left.
 */
export function safeFileName(name: string): string {
  const clean = name.replace(UNSAFE, '_').replace(/^[\s.]+|[\s.]+$/g, '')
  if (clean.length <= 120) return clean
  const dot = clean.lastIndexOf('.')
  const ext = dot > 0 && clean.length - dot <= 10 ? clean.slice(dot) : ''
  return clean.slice(0, 120 - ext.length).replace(/[\s.]+$/g, '') + ext
}

/** "photo.jpg", 2 → "photo (2).jpg"; "notes", 3 → "notes (3)". */
function numbered(name: string, n: number): string {
  const dot = name.lastIndexOf('.')
  return dot > 0 ? `${name.slice(0, dot)} (${n})${name.slice(dot)}` : `${name} (${n})`
}

/** "…/intake-uploads/1794-ab/IMG%200265.jpeg?token=…" → "IMG 0265.jpeg"; empty when the link has no file part. */
function lastPathPart(url: string): string {
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop() ?? ''
    try {
      return decodeURIComponent(last)
    } catch {
      return last
    }
  } catch {
    return ''
  }
}

/**
 * The uploads to zip: every https link on the intake, once each, in the order
 * they were uploaded, named as the file was named (the last part of the link),
 * with " (2)", " (3)" added where two uploads share a name: a zip can't hold
 * two files called the same thing, and Windows won't tell them apart by case.
 */
export function uploadZipFiles(files: string[]): UploadFile[] {
  const out: UploadFile[] = []
  const seenUrls = new Set<string>()
  const taken = new Set<string>()
  for (const raw of files) {
    const url = raw.trim()
    if (!/^https:\/\//i.test(url) || seenUrls.has(url)) continue
    seenUrls.add(url)
    const base = safeFileName(lastPathPart(url)) || `upload-${out.length + 1}`
    let name = base
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = numbered(base, n)
    taken.add(name.toLowerCase())
    out.push({ url, name })
  }
  return out
}

/** "North Country Coating LLC" → "north-country-coating-llc-uploads.zip". */
export function uploadZipName(business: string): string {
  const slug =
    business
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'client'
  return `${slug}-uploads.zip`
}

/** A response body, piece by piece. The reader is let go whatever happens, so a cancelled download stops the fetch. */
async function* bodyChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<Uint8Array, void, undefined> {
  const reader = body.getReader()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      yield value
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
}

/**
 * The uploads as zip entries, each fetched as the zip reaches it. One that
 * can't be fetched is left out, and the zip ends with missing.txt naming it
 * and why: the download has started by then, so it can't fail as a whole, and
 * a note in the zip is plainer than a photo quietly not there.
 */
export async function* uploadZipEntries(files: UploadFile[], fetchImpl: typeof fetch = fetch): AsyncGenerator<ZipEntry, void, undefined> {
  const missing: string[] = []
  for (const f of files) {
    let res: Response
    try {
      res = await fetchImpl(f.url, { cache: 'no-store', signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) })
    } catch (err) {
      missing.push(`${f.name}: ${err instanceof Error ? err.message : String(err)}`)
      continue
    }
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined)
      missing.push(`${f.name}: the file host answered ${res.status}`)
      continue
    }
    const modified = new Date(res.headers.get('last-modified') ?? '')
    yield { name: f.name, data: bodyChunks(res.body), mtime: Number.isNaN(modified.getTime()) ? undefined : modified }
  }
  if (missing.length) {
    const note = `These uploads couldn’t be fetched, so they aren’t in this zip:\n\n${missing.join('\n')}\n`
    yield { name: 'missing.txt', data: [new TextEncoder().encode(note)] }
  }
}
