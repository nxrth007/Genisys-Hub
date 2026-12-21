'use client'

import Link from 'next/link'
import { useState } from 'react'
import { Check, ClipboardList, Folder, Loader2, MessageSquareWarning, Phone, Search, SearchX } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui/page-header'
import type { SiteFolder } from '@/lib/sites'
import { flagLine } from '@/lib/seo/google-verdict'
import { RECENT_DAYS, folderHref, recentlyOnboarded, siteHost, sitesHref, type SiteStatus, type SiteView } from '@/lib/site-status'
import { useClientSubscriptions } from '@/components/clients/subscriptions-panel'
import { subscribedOnStripe, type ClientBilling } from '@/lib/stripe-billing-plan'

type Filter = SiteView

const FILTERS: { id: Filter; label: string; title?: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'recent', label: 'Most Recent', title: `Onboarded in the last ${RECENT_DAYS} days (when their onboarding form came in), newest first` },
  { id: 'needs', label: 'Need a site' },
  { id: 'live', label: 'Live' },
  { id: 'number', label: 'Need a number' },
  { id: 'texting', label: 'Can’t text yet' },
  { id: 'google', label: 'Not on Google' },
  {
    id: 'stripe',
    label: 'Stripe',
    title: 'Subscribed on Stripe: active or on a trial, matched the way the Billing column on Clients is. A client with no match in Stripe isn’t shown here, which doesn’t mean they aren’t paying.',
  },
]

/** Each client's Stripe standing, by client id; undefined while it loads or when Stripe couldn't be read. */
type Billing = Record<string, ClientBilling> | undefined

function matches(f: SiteFolder, filter: Filter, billing: Billing): boolean {
  // 'recent' is already narrowed to the last 7 days' onboardings (recentlyOnboarded), newest first.
  if (filter === 'all' || filter === 'recent') return true
  // GHL shows no number on their sub-account (the Hub reads it daily); Forte's is in Genisys OS.
  if (filter === 'number') return f.phone === 'needs'
  // Their GHL number shows "Verification Required": no texts go out, replies included.
  if (filter === 'texting') return f.cantText
  // Domain connected a week ago or more, and Google still hasn't indexed the site (src/lib/seo/google-verdict.ts).
  if (filter === 'google') return !!f.google?.flagged
  // A subscription Stripe still runs (src/lib/stripe-billing-plan.ts), read the way the Billing column on Clients is.
  if (filter === 'stripe') return subscribedOnStripe(billing?.[f.id])
  return (filter === 'live') === (f.status === 'live')
}

/** The portfolio: a folder per client, ✓ when their site is live, ! when they still need one. */
export function SitesGrid({ folders, now, view = 'all', changesNew = 0 }: { folders: SiteFolder[]; now: number; view?: SiteView; changesNew?: number }) {
  const [query, setQuery] = useState('')
  // Opens on the view in the URL (?view=), which a folder's "All sites" and the browser's Back carry.
  const [filter, setFilter] = useState<Filter>(view)
  const pick = (id: Filter) => {
    setFilter(id)
    // Into the URL without a reload, so Back from a folder lands on this view (Next keeps its router in step).
    window.history.replaceState(null, '', sitesHref(id))
  }
  // Who's subscribed on Stripe: the Clients page's own read (/api/clients/subscriptions, kept two minutes), not a call per site.
  const subs = useClientSubscriptions()
  const stripeError = subs.data ? subs.data.error : subs.isError ? 'the subscriptions didn’t load' : null
  const billing: Billing = stripeError ? undefined : subs.data?.byClient
  const live = folders.filter((f) => f.status === 'live').length
  const q = query.trim().toLowerCase()
  const needNumber = folders.filter((f) => f.phone === 'needs').length
  const cantText = folders.filter((f) => f.cantText).length
  const notOnGoogle = folders.filter((f) => f.google?.flagged).length
  const onStripe = billing ? folders.filter((f) => subscribedOnStripe(billing[f.id])).length : null
  // Their first onboarding form in the last 7 days, newest first (src/lib/site-status.ts).
  const recent = recentlyOnboarded(folders, now)
  const count = (id: Filter): string => {
    if (id === 'recent') return ` (${recent.length})`
    if (id === 'number') return ` (${needNumber})`
    if (id === 'texting') return ` (${cantText})`
    if (id === 'google') return ` (${notOnGoogle})`
    if (id === 'stripe') return onStripe !== null ? ` (${onStripe})` : subs.isLoading ? ' (…)' : ''
    return ''
  }
  const shown = (filter === 'recent' ? recent : folders).filter((f) => matches(f, filter, billing) && (!q || f.name.toLowerCase().includes(q) || !!f.person?.toLowerCase().includes(q) || siteHost(f.siteUrl).includes(q)))

  return (
    <div className="mx-auto flex max-w-[1280px] flex-col gap-6">
      <PageHeader
        title="Sites"
        subtitle={`Every client’s website: ${live} live, ${folders.length - live} still need one. Open a folder for their status, site link and the toll-free number that goes on the site.`}
        breadcrumbs={[{ label: 'Genisys' }, { label: 'Sites' }]}
        actions={
          // Sites → Changes Board (src/lib/site-changes): website changes clients asked for, with how many are new.
          <Link
            href="/sites/changes"
            className="inline-flex items-center gap-2.5 rounded-xl border border-foreground/20 bg-foreground px-5 py-3 text-[15px] font-semibold text-background shadow-sm transition hover:opacity-90"
          >
            <ClipboardList className="h-5 w-5" />
            Changes Board
            {changesNew > 0 && (
              <span className="rounded-full bg-primary px-2 py-0.5 text-[12px] font-semibold tabular-nums text-primary-foreground" aria-label={`${changesNew} new`}>
                {changesNew} new
              </span>
            )}
          </Link>
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative flex w-full max-w-xs items-center">
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a company, person or site"
            aria-label="Find a company, person or site"
            className="w-full rounded-lg border border-border bg-card py-2 pl-9 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </label>
        {/* Swipes sideways on a phone, where the eight filters don't fit in one row. */}
        <div role="radiogroup" aria-label="Show" className="no-scrollbar flex max-w-full overflow-x-auto rounded-lg border border-border bg-card p-0.5">
          {FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={filter === f.id}
              onClick={() => pick(f.id)}
              title={f.title}
              className={cn(
                'shrink-0 whitespace-nowrap rounded-md px-3 py-1.5 text-[12.5px] font-medium transition',
                filter === f.id ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {f.label}
              {count(f.id)}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 ? (
        <p className="rounded-xl border border-border bg-card px-4 py-6 text-center text-[13px] text-muted-foreground">
          {filter === 'stripe' && subs.isLoading ? (
            <span className="inline-flex items-center gap-1.5">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Asking Stripe…
            </span>
          ) : filter === 'stripe' && stripeError ? (
            `Stripe couldn’t be read (${stripeError}), so nobody shows here. Refresh the page to try again.`
          ) : filter === 'recent' && !q ? (
            `Nobody onboarded in the last ${RECENT_DAYS} days.`
          ) : (
            'No clients match.'
          )}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-x-2 gap-y-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {shown.map((f) => (
            <li key={f.id}>
              <FolderTile f={f} view={filter} />
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function FolderTile({ f, view }: { f: SiteFolder; view: SiteView }) {
  const live = f.status === 'live'
  const showOnboarded = view === 'recent'
  return (
    <Link
      href={folderHref(f.id, view)}
      className="group flex h-full flex-col items-center gap-1.5 rounded-xl p-3 text-center transition hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
    >
      <span className="relative">
        <Folder className="h-20 w-20 transition group-hover:-translate-y-0.5" style={{ color: f.color, fill: `${f.color}2e` }} strokeWidth={1.25} aria-hidden />
        {f.logoUrl && (
          // eslint-disable-next-line @next/next/no-img-element -- the client's own logo, found on their site
          <img
            src={f.logoUrl}
            alt=""
            loading="lazy"
            className="absolute left-1/2 top-[57%] h-7 w-7 -translate-x-1/2 -translate-y-1/2 rounded-sm object-contain"
            onError={(e) => {
              e.currentTarget.style.display = 'none'
            }}
          />
        )}
        <StatusBadge status={f.status} className="absolute -right-1 top-1.5" />
        {f.phone === 'needs' && (
          <span
            className="absolute -left-1 bottom-2 grid h-6 w-6 place-items-center rounded-full border-2 border-background bg-violet-500 text-white shadow-sm"
            role="img"
            aria-label="Needs a phone number"
            title="Needs a phone number (GHL shows none)"
          >
            <Phone className="h-3 w-3" strokeWidth={2.5} />
          </span>
        )}
        {f.google?.flagged && (
          <span
            className="absolute -left-1 top-1.5 grid h-6 w-6 place-items-center rounded-full border-2 border-background bg-red-500 text-white shadow-sm"
            role="img"
            aria-label="Not on Google"
            title={`${flagLine(f.google)}. ${f.google.text}`}
          >
            <SearchX className="h-3 w-3" strokeWidth={2.5} />
          </span>
        )}
        {f.cantText && (
          <span
            className="absolute -left-1 bottom-2 grid h-6 w-6 place-items-center rounded-full border-2 border-background bg-orange-500 text-white shadow-sm"
            role="img"
            aria-label="Can’t text yet"
            title="Can’t text yet: GHL shows “Verification Required” on their number"
          >
            <MessageSquareWarning className="h-3 w-3" strokeWidth={2.5} />
          </span>
        )}
      </span>
      <span className="line-clamp-2 text-[12.5px] font-medium leading-tight text-foreground">{f.name}</span>
      {f.person && (
        <span className="line-clamp-2 text-[11.5px] leading-tight text-foreground/70" title={f.person}>
          {f.person}
        </span>
      )}
      <span className={cn('max-w-full truncate text-[11px]', live ? 'text-muted-foreground' : f.status === 'blocked' ? 'text-destructive' : 'text-amber-600 dark:text-amber-400')}>
        {live ? siteHost(f.siteUrl) : f.status === 'building' ? 'Being built' : f.status === 'blocked' ? 'Build blocked' : 'Needs a site'}
      </span>
      {showOnboarded && f.onboardedAt && (
        <time dateTime={f.onboardedAt} className="text-[11px] tabular-nums text-muted-foreground" title="When their onboarding form came in">
          Onboarded {onboardedLabel(f.onboardedAt)}
        </time>
      )}
    </Link>
  )
}

/** "Dec 9, 3:42 PM" in the viewer's own time zone. Only drawn after a click on Most Recent, so the server never renders it. */
function onboardedLabel(iso: string): string {
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

/** ✓ on a finished site, ! on one that still needs building. */
export function StatusBadge({ status, className, size = 'sm' }: { status: SiteStatus; className?: string; size?: 'sm' | 'lg' }) {
  const live = status === 'live'
  return (
    <span
      className={cn(
        'grid place-items-center rounded-full border-2 border-background text-white shadow-sm',
        size === 'lg' ? 'h-8 w-8' : 'h-6 w-6',
        live ? 'bg-emerald-500' : status === 'blocked' ? 'bg-red-500' : 'bg-amber-500',
        className,
      )}
      role="img"
      aria-label={live ? 'Site finished' : 'Needs a site'}
      title={live ? 'Site finished' : 'Needs a site'}
    >
      {live ? <Check className={size === 'lg' ? 'h-[18px] w-[18px]' : 'h-3.5 w-3.5'} strokeWidth={3} /> : <span className={cn('font-black leading-none', size === 'lg' ? 'text-[17px]' : 'text-[13px]')}>!</span>}
    </span>
  )
}
