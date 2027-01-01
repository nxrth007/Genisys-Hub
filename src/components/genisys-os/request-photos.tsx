'use client'

import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button, Modal } from './ui'

/** Photos are only for people signed in to the sub-account, so this isn't a link to share. */
const photoSrc = (accountId: string, from: 'form-photos' | 'support/photos', id: string) => `/api/hl/accounts/${accountId}/${from}/${id}`

/** The photo ids on a conversation's form or chat card (deliverSubmission in src/lib/hl/forms.ts). */
export const photoIds = (meta: Record<string, unknown> | null | undefined): string[] => (Array.isArray(meta?.photos) ? meta.photos.filter((p): p is string => typeof p === 'string') : [])

/**
 * The photos a lead sent with a website form or chat: thumbnails that open full size right here, since the
 * phone app would lose its sign-in opening them in the phone's own browser.
 */
export function RequestPhotos({ accountId, ids, className, from = 'form-photos' }: { accountId: string; ids: string[]; className?: string; /** A support ticket's photos are kept apart from a form's. */ from?: 'form-photos' | 'support/photos' }) {
  const [open, setOpen] = useState<number | null>(null)
  const many = ids.length > 1
  useEffect(() => {
    if (open === null || !many) return
    const onKey = (e: KeyboardEvent) => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
      if (d) setOpen((i) => (i === null ? i : (i + d + ids.length) % ids.length))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, many, ids.length])
  if (!ids.length) return null
  const step = (d: 1 | -1) => setOpen((i) => (i === null ? i : (i + d + ids.length) % ids.length))
  return (
    <>
      <div className={cn('flex flex-wrap gap-2', className)}>
        {ids.map((id, i) => (
          <button key={id} type="button" onClick={() => setOpen(i)} aria-label={`Open photo ${i + 1} of ${ids.length}`} className="h-20 w-20 overflow-hidden rounded-lg border border-border bg-muted transition hover:opacity-85">
            {/* eslint-disable-next-line @next/next/no-img-element -- behind the sign-in, so not Next's image optimizer */}
            <img src={photoSrc(accountId, from, id)} alt={`Photo ${i + 1}`} loading="lazy" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      {open !== null && ids[open] && (
        <Modal
          open
          onClose={() => setOpen(null)}
          title={many ? `Photo ${open + 1} of ${ids.length}` : 'Photo'}
          width="max-w-3xl"
          footer={
            many ? (
              <>
                <Button icon={<ChevronLeft className="h-4 w-4" />} onClick={() => step(-1)}>
                  Previous
                </Button>
                <Button icon={<ChevronRight className="h-4 w-4" />} onClick={() => step(1)}>
                  Next
                </Button>
              </>
            ) : undefined
          }
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- behind the sign-in, so not Next's image optimizer */}
          <img src={photoSrc(accountId, from, ids[open])} alt={`Photo ${open + 1}`} className="mx-auto max-h-[68vh] w-auto max-w-full rounded-lg object-contain" />
        </Modal>
      )}
    </>
  )
}
