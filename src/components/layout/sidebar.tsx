'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { useQuery } from '@tanstack/react-query'
import { signOut } from 'next-auth/react'
import {
  Settings,
  HelpCircle,
  CheckSquare,
  Building2,
  ClipboardCopy,
  MapPin,
  Globe,
  Inbox,
  Send,
  MessageSquare,
  Calendar,
  HardDrive,
  FolderOpen,
  Hash,
  Key,
  Headphones,
  BookOpen,
  Wallet,
  TrendingUp,
  CheckCircle2,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  LogOut,
  Flame,
  Bot,
  ListChecks,
  AppWindow,
  RotateCcw,
  LifeBuoy,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { canAccessPayments } from '@/lib/payments-access'
import { canAccessSeo } from '@/lib/seo/access'
import { canAccessHellLevel } from '@/lib/hl/access'
import { Avatar } from '../ui/avatar'
import { SearchDialog } from './search-dialog'
import { PaletteSwitch } from './theme-toggle'

/**
 * Sidebar — a 216px instrument column (56px collapsed):
 *  - Brand mark + collapse
 *  - Search pill (opens ⌘K)
 *  - Main menu (role-based: alex sees the full Hub, everyone else
 *    including Ethan sees the curated set)
 *  - Footer: Settings, Help, the palette switch (Obsidian · Graphite · Chalk), profile
 *
 * Nav labels are mono; the active item gets a 2px accent bar on its
 * left edge and a faint fill rather than a coloured pill, so the column
 * reads as a rail of controls instead of a list of buttons.
 */

type NavItem = {
  href: string
  label: string
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>
  /** Optional prefix used for the active-state highlight. Defaults to
   *  `href`. Lets a nav item link to a deep route (e.g. Call Center →
   *  /call-center/master-tracker) while still highlighting whenever
   *  the user is anywhere under the parent (/call-center/...). */
  match?: string
  /** How many wait for someone (Tickets). None shows nothing. */
  badge?: number
}

/** Email of the agency owner — sees the full Hub. Anyone else (Ethan
 *  + future staff additions) gets the simplified curated view. Easier
 *  to expand to a list later than to add a per-user feature flag. */
const FULL_VIEW_EMAILS = new Set(['alex@leadgenisys.com'])

// Simplified set Ethan asked for. Tasks routes to /today — that's
// where the embedded TaskBoard + meetings + booking stats live, i.e.
// the agent's "what do I do right now" view. /notion exists too for
// Alex's full nav as the broader task-DB browser.
//
// CRM lives here too: with the reminder system creating GHL contacts
// automatically, conversation threads pile up fast and Ethan needs to
// see them himself rather than asking Alex every time. The CRM page's
// own filter chips (Sales / Reminder line) keep the noise managed.
const SIMPLIFIED_NAV: NavItem[] = [
  { href: '/home', label: 'Home', icon: Globe },
  { href: '/today', label: 'Tasks', icon: CheckSquare },
  // Call Center and Call Center 2 were retired 2026-09-26: appointment
  // booking is no longer what the agency does. The routes still exist
  // for history; they just aren't in the nav.
  { href: '/crm', label: 'CRM', icon: MessageSquare },
  { href: '/clients', label: 'Clients', icon: Building2 },
  { href: '/tracker', label: 'Tracker', icon: ListChecks },
  { href: '/automation-copy', label: 'Automation Copy', icon: ClipboardCopy },
  { href: '/google-profiles', label: 'Google Profiles', icon: MapPin },
  // Documents — Ethan needs the pinned financials + Mary client
  // sheets at the top of the page just like Alex does. There's
  // no path-level admin gate on /documents, so just exposing the
  // nav link makes it reachable.
  { href: '/documents', label: 'Documents', icon: FolderOpen },
  { href: '/knowledge', label: 'Knowledge Base', icon: BookOpen },
]

// Full nav Alex sees. /home is the landing page (the root `/`
// redirects there); /notion stays separate as the broader Notion DB
// browser for power users.
const FULL_NAV: NavItem[] = [
  { href: '/home', label: 'Home', icon: Globe },
  { href: '/today', label: 'Today', icon: CheckCircle2 },
  { href: '/inbox', label: 'Inbox', icon: Inbox },
  { href: '/outbox', label: 'Outbox', icon: Send },
  { href: '/crm', label: 'CRM', icon: MessageSquare },
  { href: '/calendar', label: 'Calendar', icon: Calendar },
  // Call Center and Call Center 2 retired 2026-09-26 (see SIMPLIFIED_NAV).
  { href: '/clients', label: 'Clients', icon: Building2 },
  { href: '/tracker', label: 'Tracker', icon: ListChecks },
  { href: '/automation-copy', label: 'Automation Copy', icon: ClipboardCopy },
  { href: '/google-profiles', label: 'Google Profiles', icon: MapPin },
  { href: '/notion', label: 'Notion', icon: CheckSquare },
  { href: '/drive', label: 'Drive', icon: HardDrive },
  { href: '/documents', label: 'Documents', icon: FolderOpen },
  { href: '/knowledge', label: 'Knowledge Base', icon: BookOpen },
  { href: '/slack', label: 'Slack', icon: Hash },
  { href: '/vault', label: 'Vault', icon: Key },
  { href: '/agents', label: 'Agents', icon: Headphones },
]

// Collapsed mode — narrows the column to icons only. Persisted in
// localStorage and read as an external store, so the first client
// render already knows the answer (the server renders expanded) and
// the mobile drawer's copy of the sidebar stays in step with desktop.
const COLLAPSED_KEY = 'sidebar-collapsed'
const COLLAPSED_EVENT = 'sidebar-collapsed-change'

// Opens the ⌘K search from anywhere (the phone's top bar, the drawer):
// the one Sidebar that owns the dialog listens for it.
const SEARCH_EVENT = 'hub-search-open'
export function openSearch() {
  window.dispatchEvent(new Event(SEARCH_EVENT))
}

function subscribeCollapsed(onChange: () => void) {
  window.addEventListener(COLLAPSED_EVENT, onChange)
  window.addEventListener('storage', onChange)
  return () => {
    window.removeEventListener(COLLAPSED_EVENT, onChange)
    window.removeEventListener('storage', onChange)
  }
}
function readCollapsed() {
  try {
    return localStorage.getItem(COLLAPSED_KEY) === 'true'
  } catch {
    return false
  }
}
const serverCollapsed = () => false

export function Sidebar({
  drawer,
  onRequestClose,
}: {
  /** The phone's drawer: always expanded, roomier rows, no collapse
   *  button, and the search opens through the shell's own dialog. */
  drawer?: boolean
  onRequestClose?: () => void
} = {}) {
  const pathname = usePathname()
  const [searchOpen, setSearchOpen] = useState(false)
  const storedCollapsed = useSyncExternalStore(subscribeCollapsed, readCollapsed, serverCollapsed)
  const collapsed = !drawer && storedCollapsed
  function openPalette() {
    if (drawer) {
      onRequestClose?.()
      openSearch()
    } else {
      setSearchOpen(true)
    }
  }
  function toggleCollapsed() {
    try {
      localStorage.setItem(COLLAPSED_KEY, String(!readCollapsed()))
    } catch {
      // localStorage may be disabled in strict-privacy modes — non-fatal.
    }
    window.dispatchEvent(new Event(COLLAPSED_EVENT))
  }

  const { data: session } = useQuery<{
    user?: { name?: string | null; email?: string | null; role?: string }
  }>({
    queryKey: ['session'],
    queryFn: async () => {
      const res = await fetch('/api/auth/session')
      if (!res.ok) return {}
      return res.json()
    },
  })

  const email = (session?.user?.email || '').toLowerCase()
  const role = session?.user?.role
  const staff = role === 'admin' || role === 'member'
  // Tickets: how many clients wait for an answer (src/lib/support).
  const { data: tickets } = useQuery<{ waiting: number }>({
    queryKey: ['tickets-waiting'],
    queryFn: async () => {
      const res = await fetch('/api/tickets/count')
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    },
    enabled: staff,
    refetchInterval: 60_000,
  })
  const fullView = FULL_VIEW_EMAILS.has(email)
  const baseNav = fullView ? FULL_NAV : SIMPLIFIED_NAV
  // SEO and Payments — tight email allowlists (owner + Ethan), NOT
  // role=admin, so Mary/Hannah (admins) don't get them. Appended to
  // whichever base nav the viewer sees, SEO just before Payments.
  const nav: NavItem[] = [
    // Tickets, right under CRM: what clients send from Support in Genisys OS (staff only).
    ...baseNav.flatMap((i) => (staff && i.href === '/crm' ? [i, { href: '/tickets', label: 'Tickets', icon: LifeBuoy, badge: tickets?.waiting }] : [i])),
    // Genisys OS: the agency's own GoHighLevel (same allowlist as Payments).
    // Opens on its entrance screen (src/components/genisys-os/enter-splash.tsx).
    // Sites: every client's website as a folder (staff only).
    ...(role === 'admin' || role === 'member' ? [{ href: '/sites', label: 'Sites', icon: AppWindow }] : []),
    // Office: live isometric view of the pipeline bots (staff only).
    ...(role === 'admin' || role === 'member' ? [{ href: '/office', label: 'Office', icon: Bot }] : []),
    ...(canAccessHellLevel(email) ? [{ href: '/genisys-os?enter=1', match: '/genisys-os', label: 'Genisys OS', icon: Flame }] : []),
    ...(canAccessSeo(email) ? [{ href: '/seo', label: 'SEO', icon: TrendingUp }] : []),
    ...(canAccessPayments(email) ? [{ href: '/payments', label: 'Payments', icon: Wallet }] : []),
    // Win-back: failed trial-end charges and the recovery sequences (same allowlist as Payments).
    ...(canAccessPayments(email) ? [{ href: '/winback', label: 'Win-back', icon: RotateCcw }] : []),
  ]

  // ⌘K (or Ctrl+K) toggles the global search anywhere in the Hub. The
  // drawer's copy of the sidebar leaves this to the main one, so the
  // dialog never opens twice.
  useEffect(() => {
    if (drawer) return
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearchOpen((s) => !s)
      }
    }
    const onOpen = () => setSearchOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener(SEARCH_EVENT, onOpen)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(SEARCH_EVENT, onOpen)
    }
  }, [drawer])

  const displayName = session?.user?.name || session?.user?.email || 'Signed in'
  const roleLabel =
    role === 'admin' ? 'Admin' : role === 'member' ? 'Member' : 'Signed in'
  const isMac =
    typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

  return (
    <>
      <aside
        className={cn(
          'hidden h-full shrink-0 flex-col border-r border-sidebar-border bg-sidebar py-4 transition-[width] duration-200 md:flex',
          collapsed ? 'w-[56px] px-1.5' : 'w-[216px] px-3',
          drawer && 'border-r-0',
        )}
      >
        {/* ---- Brand + collapse ---- */}
        <div
          className={cn(
            'mb-3 flex items-center',
            collapsed ? 'flex-col gap-1.5' : 'justify-between px-1',
          )}
        >
          <Link href="/home" className="flex items-center gap-2.5" title="Home">
            <span className="grid h-7 w-7 place-items-center rounded-md border border-border bg-surface font-mono text-[12px] font-semibold text-foreground">
              G
            </span>
            {!collapsed && (
              <span className="font-mono text-[12px] font-semibold uppercase tracking-[0.18em] text-sidebar-foreground">
                Genisys
              </span>
            )}
          </Link>
          {/* The drawer has its own close button where this sits. */}
          {!drawer && (
            <button
              type="button"
              onClick={toggleCollapsed}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-3.5 w-3.5" />
              ) : (
                <PanelLeftClose className="h-3.5 w-3.5" />
              )}
            </button>
          )}
        </div>

        {/* ---- Search ---- */}
        {collapsed ? (
          // Collapsed: icon-only square that opens the same palette.
          <button
            type="button"
            onClick={openPalette}
            aria-label="Search"
            title={`Search · ${isMac ? '⌘K' : 'Ctrl+K'}`}
            className="grid h-8 w-full place-items-center rounded-md border border-border bg-surface text-muted-foreground transition hover:bg-muted hover:text-foreground"
          >
            <Search className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={openPalette}
            className={cn(
              'flex w-full items-center gap-2 rounded-md border border-border bg-surface px-2.5 text-left font-mono text-[12px] text-muted-foreground transition hover:border-border hover:bg-muted hover:text-foreground',
              drawer ? 'h-10' : 'h-8',
            )}
          >
            <Search className="h-3.5 w-3.5" />
            <span className="flex-1">Search</span>
            {!drawer && (
              <kbd className="rounded border border-border px-1 py-px text-[10px] text-muted-foreground">
                {isMac ? '⌘K' : 'Ctrl K'}
              </kbd>
            )}
          </button>
        )}

        {!collapsed && <p className="eyebrow mb-1 mt-5 px-2 text-muted-foreground/70">Menu</p>}
        {collapsed && <div className="mb-1 mt-4 h-px w-full bg-border-soft" />}

        {/* ---- Main nav ---- */}
        <nav className="flex flex-1 flex-col gap-px overflow-y-auto">
          {nav.map((item) => (
            <NavLink
              key={item.href}
              item={item}
              pathname={pathname}
              collapsed={collapsed}
              roomy={drawer}
            />
          ))}
        </nav>

        {/* ---- Footer: settings, help, profile ---- */}
        <div className="mt-auto flex flex-col gap-px pt-3">
          <div className="mb-2 h-px w-full bg-border-soft" />
          <NavLink
            item={{ href: '/settings', label: 'Settings', icon: Settings }}
            pathname={pathname}
            collapsed={collapsed}
            roomy={drawer}
          />
          <a
            href="https://github.com/nxrth007/Genisys-Hub/issues/new"
            target="_blank"
            rel="noopener noreferrer"
            title="Help & Support"
            className={cn(
              'flex items-center gap-2.5 rounded-md font-mono text-foreground/70 transition hover:bg-muted hover:text-foreground',
              drawer ? 'h-10 text-[13.5px]' : 'h-8 text-[12.5px]',
              collapsed ? 'justify-center px-0' : 'px-2.5',
            )}
          >
            <HelpCircle className="h-[15px] w-[15px] flex-shrink-0" strokeWidth={1.75} />
            {!collapsed && 'Help'}
          </a>

          {/* ---- Palette: Obsidian · Graphite · Chalk ---- */}
          <div
            className={cn(
              'mt-2 flex items-center',
              collapsed ? 'justify-center' : 'justify-between px-2.5',
            )}
          >
            {!collapsed && <span className="eyebrow text-muted-foreground/70">Palette</span>}
            <PaletteSwitch vertical={collapsed} />
          </div>

          {session?.user &&
            (collapsed ? (
              // Collapsed profile — avatar-only with sign-out tooltip.
              // Single click signs out (a floating menu is heavy in a
              // 56px column; we'd rather click than juggle popovers).
              <button
                onClick={() => signOut({ callbackUrl: '/signin' })}
                title={`${displayName} · Click to sign out`}
                className="mt-2 grid h-9 w-full place-items-center rounded-md border border-border bg-surface hover:bg-muted"
              >
                <Avatar name={displayName} email={email} size="sm" />
              </button>
            ) : (
              <div className="mt-2 flex items-center gap-2.5 rounded-md border border-border bg-surface px-2.5 py-2">
                <Avatar name={displayName} email={email} size="sm" />
                <div className="min-w-0 flex-1 text-left">
                  <p className="truncate text-[13px] font-medium leading-tight">
                    {displayName}
                  </p>
                  <p className="eyebrow mt-0.5 truncate text-muted-foreground">
                    {roleLabel}
                  </p>
                </div>
                <button
                  onClick={() => signOut({ callbackUrl: '/signin' })}
                  title="Sign out"
                  className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground transition hover:bg-muted hover:text-foreground"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
        </div>
      </aside>

      {!drawer && <SearchDialog open={searchOpen} onOpenChange={setSearchOpen} />}
    </>
  )
}

function NavLink({
  item,
  pathname,
  collapsed,
  roomy,
}: {
  item: NavItem
  pathname: string
  collapsed?: boolean
  /** The phone's drawer: a row a thumb can hit. */
  roomy?: boolean
}) {
  // Use item.match (when present) for the active-state prefix — lets
  // an item link to a deep route while still highlighting for any
  // page under the parent path. Falls back to href for items that
  // don't need that decoupling.
  const matchPrefix = item.match ?? item.href
  const active =
    matchPrefix === '/' ? pathname === '/' : pathname.startsWith(matchPrefix)
  const Icon = item.icon

  return (
    <Link
      href={item.href}
      title={collapsed ? (item.badge ? `${item.label} (${item.badge} waiting)` : item.label) : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={cn(
        'relative flex items-center gap-2.5 rounded-md font-mono transition',
        roomy ? 'h-10 text-[13.5px]' : 'h-8 text-[12.5px]',
        collapsed ? 'justify-center px-0' : 'px-2.5',
        active
          ? 'bg-foreground/[0.06] text-foreground before:absolute before:bottom-1.5 before:left-0 before:top-1.5 before:w-[2px] before:rounded-full before:bg-primary'
          : 'text-foreground/70 hover:bg-foreground/[0.04] hover:text-foreground',
      )}
    >
      <Icon
        className={cn('h-[15px] w-[15px] flex-shrink-0', active && 'text-primary')}
        strokeWidth={1.75}
      />
      {!collapsed && item.label}
      {!!item.badge &&
        (collapsed ? (
          <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-primary" aria-hidden />
        ) : (
          <span className="ml-auto rounded bg-primary px-1.5 text-[11px] leading-[17px] tabular-nums text-primary-foreground" aria-label={`${item.badge} waiting`}>
            {item.badge > 99 ? '99+' : item.badge}
          </span>
        ))}
    </Link>
  )
}
