'use client'

import { useEffect } from 'react'
import { X } from 'lucide-react'
import { Sidebar } from './sidebar'

/**
 * Drawer wrapper that renders the same Sidebar on a phone. Reusing the
 * Sidebar component keeps the nav single-source-of-truth — no duplicated
 * menu arrays.
 *
 * The drawer is as tall as the screen and the Sidebar fills it, so the
 * menu scrolls inside and the foot (Settings, Help, palette, sign out)
 * is always reachable. Escape, the backdrop, the X and a tap on any of
 * its links close it (a link that opens a new tab, like Help, keeps it).
 */
export function MobileSidebar({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="fixed inset-0 z-50 md:hidden">
      <div
        className="absolute inset-0 bg-black/60"
        onClick={onClose}
        aria-hidden
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        onClickCapture={(e) => {
          const link = (e.target as Element).closest<HTMLAnchorElement>('a[href]')
          if (link && link.target !== '_blank') onClose()
        }}
        className="hub-drawer absolute inset-y-0 left-0 flex w-[86vw] max-w-[320px] flex-col overflow-hidden bg-sidebar pb-[env(safe-area-inset-bottom)] pl-[env(safe-area-inset-left)] pt-[env(safe-area-inset-top)] shadow-pop"
      >
        <button
          type="button"
          onClick={onClose}
          aria-label="Close menu"
          className="absolute right-2 top-[calc(0.5rem+env(safe-area-inset-top))] z-10 grid h-9 w-9 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="h-4 w-4" />
        </button>
        {/* Reuse Sidebar directly; its `md:flex` makes it hidden on mobile
            by default — force show with a wrapper override, and give it
            the drawer's full height so its own nav scrolls. */}
        <div className="min-h-0 flex-1 [&>aside]:flex [&>aside]:h-full [&>aside]:w-full">
          <Sidebar drawer onRequestClose={onClose} />
        </div>
      </div>
    </div>
  )
}
