'use client'

import { usePathname } from 'next/navigation'
import { AppShell } from './app-shell'
import { AgentShell } from './agent-shell'

/**
 * Picks the right shell based on the current pathname.
 *
 * - /agent/*  → AgentShell (minimal, no Hub sidebar)
 * - /client/* → no chrome; the client portal renders its own header
 * - /signin/* → no chrome; the signin pages render their own centered card
 * - /login/*  → no chrome; contractors' Genisys OS sign-in is full-screen
 * - everything else → AppShell (full Hub with sidebar + header)
 */
export function RootShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname()

  if (pathname === '/signin' || pathname.startsWith('/signin/')) {
    // Signin flow renders full-bleed with its own layout; no wrapper chrome.
    return <>{children}</>
  }

  if (pathname === '/client' || pathname.startsWith('/client/')) {
    // Client portal renders its own minimal header; no Hub sidebar /
    // admin nav should leak through.
    return <>{children}</>
  }

  if (pathname.startsWith('/hl/')) {
    // Genisys OS's public forms, chat widget and legal pages, embedded on client websites.
    return <>{children}</>
  }

  if (pathname === '/login' || pathname.startsWith('/login/')) {
    // Contractors' sign-in to Genisys OS: full-screen, the entrance's white fire.
    return <>{children}</>
  }

  if (pathname === '/genisys-os' || pathname.startsWith('/genisys-os/')) {
    // Genisys OS draws its own GoHighLevel-style shell (src/app/genisys-os/layout.tsx).
    return <>{children}</>
  }

  if (pathname.startsWith('/status/')) {
    // A client's public read-only onboarding status page: no Hub chrome.
    return <>{children}</>
  }

  if (pathname.startsWith('/gbp-setup/')) {
    // A client's public Google Business Profile setup page: no Hub chrome.
    return <>{children}</>
  }

  if (pathname.startsWith('/keep/')) {
    // A client's private "keep your site" page: no Hub chrome.
    return <>{children}</>
  }

  if (pathname.startsWith('/invoice/')) {
    // A client's $297 invoice page: no Hub chrome.
    return <>{children}</>
  }

  if (pathname === '/os') {
    // The public page about Genisys OS (leadgenisys.com/os): no Hub chrome.
    return <>{children}</>
  }

  if (pathname === '/agent' || pathname.startsWith('/agent/')) {
    return <AgentShell>{children}</AgentShell>
  }

  return <AppShell>{children}</AppShell>
}
