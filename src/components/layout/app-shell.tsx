'use client'

import { useState } from 'react'
import { usePathname } from 'next/navigation'
import { Menu, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Sidebar, openSearch } from './sidebar'
import { MobileSidebar } from './mobile-sidebar'

/**
 * Desktop: fixed sidebar on the left, content on the right. No top header
 * — each page renders its own title + actions row.
 *
 * Phone (under 768px): a top bar with the menu button and search, and the
 * sidebar in a drawer. The frame is the dynamic viewport (h-dvh), so the
 * bottom of a page stays reachable while Safari's toolbar comes and goes,
 * and the page padding tightens so content gets the width.
 *
 * Home and Office are full-bleed: the globe / the isometric office own the
 * whole canvas, so the content padding every other page relies on is
 * dropped there.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const [mobileOpen, setMobileOpen] = useState(false)
  const pathname = usePathname()
  const fullBleed = pathname === '/home' || pathname === '/office'

  return (
    <div className="flex h-dvh overflow-hidden bg-background text-foreground">
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Phone-only top bar. Desktop chrome lives in the sidebar. */}
        <header className="flex-shrink-0 border-b border-border-soft bg-sidebar pt-[env(safe-area-inset-top)] md:hidden">
          <div className="flex h-12 items-center gap-1 px-2">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="grid h-10 w-10 place-items-center rounded-md hover:bg-muted active:bg-muted"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="flex-1 px-1 font-mono text-[12px] font-semibold uppercase tracking-[0.18em]">
              Genisys
            </span>
            {/* ⌘K has no key on a phone: the search gets a button instead. */}
            <button
              type="button"
              onClick={openSearch}
              aria-label="Search"
              className="grid h-10 w-10 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground active:bg-muted"
            >
              <Search className="h-[18px] w-[18px]" />
            </button>
          </div>
        </header>
        <main
          className={cn(
            'min-w-0 flex-1 overflow-y-auto overscroll-y-contain',
            fullBleed
              ? 'p-0'
              : 'px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-5 sm:px-6 sm:py-6 lg:px-10 lg:py-8',
          )}
        >
          {children}
        </main>
      </div>
      {mobileOpen && <MobileSidebar onClose={() => setMobileOpen(false)} />}
    </div>
  )
}
