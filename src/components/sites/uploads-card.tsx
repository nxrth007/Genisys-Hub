'use client'

import { useState } from 'react'
import { Download, FileText, Loader2 } from 'lucide-react'
import type { SiteDetail } from '@/lib/sites'

const IMAGE = /\.(jpe?g|png|gif|webp|avif|bmp|svg|heic|heif)$/i
// Browsers other than Safari can't draw HEIC: those get a file row, not a broken thumbnail.
const DRAWABLE = /\.(jpe?g|png|gif|webp|avif|bmp|svg)$/i

/** The file name a Content-Disposition header gives (`attachment; filename="x.zip"`), or null. */
function attachmentName(disposition: string | null): string | null {
  const m = /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition ?? '')
  return m ? decodeURIComponent(m[1]) : null
}

/** Every upload in one zip (GET /api/clients/:id/uploads), as the Clients page's Files section's Extract. */
function ZipButton({ clientId }: { clientId: string }) {
  const [zipping, setZipping] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function extract() {
    setZipping(true)
    setError(null)
    try {
      const res = await fetch(`/api/clients/${clientId}/uploads`, { cache: 'no-store' })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null
        throw new Error(body?.error ?? `The Hub answered ${res.status}.`)
      }
      const url = URL.createObjectURL(await res.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = attachmentName(res.headers.get('content-disposition')) ?? 'uploads.zip'
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setZipping(false)
    }
  }

  return (
    <span className="inline-flex items-center gap-2">
      {error && <span className="text-[11px] text-destructive">{error}</span>}
      <button
        type="button"
        onClick={extract}
        disabled={zipping}
        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-2 py-1 text-[11.5px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground disabled:opacity-50"
        title="Download every upload in one zip"
      >
        {zipping ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
        {zipping ? 'Zipping…' : 'Download all'}
      </button>
    </span>
  )
}

/**
 * The folder's "Onboarding uploads", under Website build: what the client attached on their
 * onboarding form (logo, job photos, documents), so the build doesn't need a trip to Clients.
 * Photos show as thumbnails; anything else as a named link. Each opens in a new tab.
 */
export function UploadsCard({ clientId, uploads }: { clientId: string; uploads: SiteDetail['uploads'] }) {
  const files = uploads?.files ?? []
  const photos = files.filter((f) => DRAWABLE.test(f.name))
  const others = files.filter((f) => !DRAWABLE.test(f.name))
  const when = uploads ? new Date(uploads.at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : null

  return (
    <section id="onboarding-uploads" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-foreground">
          Onboarding uploads
          {files.length > 0 && <span className="ml-2 text-[12px] font-normal text-muted-foreground">{files.length} file{files.length === 1 ? '' : 's'} · form of {when}</span>}
        </h2>
        {files.length > 0 && <ZipButton clientId={clientId} />}
      </div>

      {!uploads ? (
        <p className="text-[13px] text-muted-foreground">No onboarding form on file for this client.</p>
      ) : files.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">They didn’t attach anything on their onboarding form.</p>
      ) : (
        <>
          {photos.length > 0 && (
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(120px,1fr))] gap-2">
              {photos.map((f) => (
                <li key={f.url}>
                  <a
                    href={f.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={f.name}
                    className="group flex flex-col gap-1 overflow-hidden rounded-lg border border-border bg-muted/40 transition hover:border-foreground/30"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element -- the form's own storage, signed links: not for next/image */}
                    <img src={f.url} alt={f.name} loading="lazy" className="aspect-square w-full object-cover" />
                    <span className="truncate px-2 pb-1.5 text-[11px] text-muted-foreground group-hover:text-foreground">{f.name}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
          {others.length > 0 && (
            <ul className="flex flex-col gap-1.5">
              {others.map((f) => (
                <li key={f.url}>
                  <a href={f.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-[12.5px] text-foreground hover:underline">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    {f.name}
                    {IMAGE.test(f.name) && <span className="text-[11px] text-muted-foreground">(photo)</span>}
                  </a>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
