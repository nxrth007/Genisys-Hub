'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { MessageSquare, ArrowLeft, AlertCircle, ChevronRight, RefreshCw } from 'lucide-react'
import { BILLING_LABEL, SERVICING, type BillingStatus } from '@/lib/client-messages-plan'

/**
 * /crm/clients
 *
 * "Client Messages": one row per client, with their threads on the Genisys
 * GHL sub-account (every thread, not just the newest 100) and their Whop
 * billing status. Defaults to everyone not canceled; the filters narrow it
 * to paying, not on Whop, or canceled. Clients with no thread are listed in their own section so
 * nobody silently disappears. Reminder threads are excluded server-side.
 *
 * Per Alex: "I want to easily see what my clients are saying without having
 * the reminder threads cluttering the view." Clicking a thread opens the
 * usual /crm thread view, so replies just work.
 */

type Thread = {
  id: string
  contactId: string | null
  contactName: string | null
  phone: string | null
  email: string | null
  lastMessageBody: string | null
  lastMessageDate: string | null
  lastMessageType: string | null
  lastMessageDirection: string | null
  unreadCount: number
  matchedOn: 'phone' | 'email' | 'name' | 'contact'
}

type Row = {
  client: { id: string; name: string; state: string | null; color: string; contactName: string | null }
  billingStatus: BillingStatus | null
  threads: Thread[]
}

type ApiResponse = {
  rows: Row[]
  diagnostics: {
    ghlFetched: number
    ghlPages: number
    ghlTruncated: boolean
    scannedAt: string
    remindersExcluded: number
    clients: number
    withThread: number
    lookupsPending: number
    billingSyncedAt: string | null
    billingSyncing: boolean
  }
}

type Filter = 'current' | 'servicing' | 'none' | 'canceled' | 'all'

/*
 * Default: everyone not canceled. On 2026-12-29 only 25 of 124 clients had a
 * Whop membership (most came in on Stripe and haven't paid on Whop yet), so a
 * paying-only default would have hidden most clients, open issues included.
 */
const FILTERS: Array<{ key: Filter; label: string; test: (s: BillingStatus | null) => boolean }> = [
  { key: 'current', label: 'Not canceled', test: (s) => s !== 'canceled' },
  { key: 'servicing', label: 'Paying & servicing', test: (s) => !!s && SERVICING.includes(s) },
  { key: 'none', label: 'Not on Whop', test: (s) => s === 'none' || s === null },
  { key: 'canceled', label: 'Canceled', test: (s) => s === 'canceled' },
  { key: 'all', label: 'All', test: () => true },
]

const VAULT_ENTRY_NAME = 'GHL Genisys Token'

const MATCHED_ON: Record<Thread['matchedOn'], string> = {
  phone: 'phone match',
  email: 'email match',
  name: 'name match',
  contact: 'GHL contact match',
}

export default function ClientMessagesPage() {
  const [filter, setFilter] = useState<Filter>('current')
  const qc = useQueryClient()

  const { data, isLoading, isFetching, error, refetch } = useQuery<ApiResponse>({
    queryKey: ['crm-client-conversations'],
    queryFn: async () => {
      const res = await fetch('/api/crm/client-conversations')
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to load client conversations')
      }
      return res.json()
    },
    refetchInterval: 2 * 60_000,
  })

  const sync = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/crm/client-billing/sync', { method: 'POST' })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.ok) throw new Error(d.error || 'Billing sync failed')
      return d
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['crm-client-conversations'] }),
  })

  const rows = data?.rows ?? []
  const diag = data?.diagnostics
  const test = FILTERS.find((f) => f.key === filter)!.test
  const shown = rows.filter((r) => test(r.billingStatus))
  const withThread = shown.filter((r) => r.threads.length > 0)
  const noThread = shown.filter((r) => r.threads.length === 0)

  return (
    <div className="max-w-5xl space-y-5">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-muted p-2.5">
            <MessageSquare className="h-6 w-6 text-foreground/80" />
          </div>
          <div>
            <h2 className="text-2xl font-bold tracking-tight">Client Messages</h2>
            <p className="text-sm text-muted-foreground">
              Every client&apos;s threads on the Genisys sub-account, with their Whop billing. Reminder threads live on{' '}
              <Link href="/crm/messages" className="text-primary hover:underline">
                Reminder threads
              </Link>
              .
            </p>
          </div>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => sync.mutate()}
            disabled={sync.isPending}
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground/85 transition hover:bg-muted disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${sync.isPending ? 'animate-spin' : ''}`} />
            {sync.isPending ? 'Syncing billing…' : 'Sync billing'}
          </button>
          <Link
            href="/crm"
            className="inline-flex items-center gap-1.5 rounded-md border border-border bg-card px-3 py-1.5 text-xs font-medium text-foreground/85 transition hover:bg-muted"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            All conversations
          </Link>
        </div>
      </div>

      {sync.error && <p className="text-xs text-warning">{(sync.error as Error).message}</p>}

      {diag && !isLoading && (
        <div className="space-y-1 text-[11px] text-muted-foreground">
          <div>
            <span className="font-semibold text-foreground/85">
              {diag.withThread} of {diag.clients} clients
            </span>{' '}
            on the roster have a thread · {diag.ghlFetched.toLocaleString('en-US')} threads read from Genisys
            {diag.remindersExcluded > 0 && ` (${diag.remindersExcluded} reminder threads left out)`}
            {' · '}read {formatRelative(new Date(diag.scannedAt))} ago
            {diag.ghlTruncated && ' · stopped at the page limit, older threads looked up per client'}
          </div>
          <div>
            Billing from Whop:{' '}
            {diag.billingSyncedAt
              ? `synced ${formatRelative(new Date(diag.billingSyncedAt))} ago`
              : diag.billingSyncing
                ? 'first sync running, reload in a minute'
                : 'not synced yet'}
            {diag.lookupsPending > 0 && ` · looking up GHL contacts for ${diag.lookupsPending} clients with no thread`}
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((f) => {
          const n = rows.filter((r) => f.test(r.billingStatus)).length
          const on = filter === f.key
          return (
            <button
              key={f.key}
              type="button"
              onClick={() => setFilter(f.key)}
              className={`rounded-md border px-2.5 py-1 text-xs transition ${
                on ? 'border-foreground/40 bg-foreground text-background' : 'border-border bg-card text-foreground/80 hover:bg-muted'
              }`}
            >
              {f.label} <span className="tabular-nums opacity-70">{n}</span>
            </button>
          )
        })}
        <button
          type="button"
          onClick={() => refetch()}
          className="ml-auto text-[11px] text-muted-foreground hover:text-foreground"
          disabled={isFetching}
        >
          {isFetching ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>

      {isLoading ? (
        <div className="rounded-xl border border-border bg-card px-6 py-12 text-center text-sm text-muted-foreground">
          Loading client conversations… The first load reads every thread on the sub-account and can take a minute.
        </div>
      ) : error ? (
        <div className="rounded-xl border border-warning/30 bg-warning/15 p-6">
          <div className="flex items-start gap-3 text-sm text-warning">
            <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
            <div>
              <div className="font-medium">Couldn&apos;t load</div>
              <div className="mt-1 text-xs">{(error as Error).message}</div>
              <div className="mt-1 text-xs text-warning">
                Confirm the &ldquo;GHL Genisys Token&rdquo; vault entry exists and the GHL Private Integration scopes include{' '}
                <code>conversations.readonly</code>.
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <section className="overflow-hidden rounded-xl border border-border bg-card">
            {withThread.length === 0 ? (
              <p className="px-5 py-10 text-center text-sm text-muted-foreground">No threads for these clients.</p>
            ) : (
              <ul className="divide-y divide-border">
                {withThread.map((r) => (
                  <ClientRow key={r.client.id} row={r} />
                ))}
              </ul>
            )}
          </section>

          {noThread.length > 0 && (
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                No conversation found · {noThread.length}
              </h3>
              <p className="text-[11px] text-muted-foreground">
                No thread on the Genisys sub-account matches their phone, email or name. Check their contact details under{' '}
                <Link href="/clients" className="text-primary hover:underline">
                  Clients
                </Link>
                .
              </p>
              <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
                {noThread.map((r) => (
                  <li key={r.client.id} className="flex items-center gap-3 px-5 py-2 text-sm">
                    <ClientName row={r} />
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  )
}

function ClientName({ row }: { row: Row }) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full" style={{ backgroundColor: row.client.color }} aria-hidden />
      <span className="truncate font-semibold">{row.client.name}</span>
      {row.client.contactName && <span className="truncate text-xs text-muted-foreground">{row.client.contactName}</span>}
      <BillingBadge status={row.billingStatus} />
    </div>
  )
}

function BillingBadge({ status }: { status: BillingStatus | null }) {
  const tone =
    status === 'paying' || status === 'trialing'
      ? 'border-success/30 text-success'
      : status === 'past_due'
        ? 'border-destructive/40 text-destructive'
        : status === 'canceling' || status === 'paused'
          ? 'border-warning/40 text-warning'
          : 'border-border text-muted-foreground'
  return (
    <span className={`flex-shrink-0 rounded border px-1.5 py-px text-[10px] font-medium ${tone}`}>
      {status ? BILLING_LABEL[status] : 'Billing not synced'}
    </span>
  )
}

function threadHref(t: Thread) {
  return `/crm/${encodeURIComponent(VAULT_ENTRY_NAME)}/${t.id}`
}

function ClientRow({ row }: { row: Row }) {
  const [t, ...others] = row.threads
  const unread = row.threads.reduce((n, x) => n + x.unreadCount, 0)
  const lastDate = t.lastMessageDate ? new Date(t.lastMessageDate) : null
  return (
    <li>
      <Link href={threadHref(t)} className="flex items-start gap-4 px-5 py-3 transition-colors hover:bg-muted/50">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <ClientName row={row} />
            {unread > 0 && (
              <span className="flex-shrink-0 rounded-lg bg-foreground px-1.5 text-[10px] font-bold text-background">{unread}</span>
            )}
          </div>
          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground" title={`${t.contactName ?? t.phone ?? t.email ?? ''} · ${MATCHED_ON[t.matchedOn]}`}>
            {t.lastMessageDirection === 'outbound' ? 'You: ' : ''}
            {t.lastMessageBody || '(no message body)'}
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-1.5 text-[11px] text-muted-foreground">
          {lastDate && (
            <span className="tabular-nums" title={lastDate.toLocaleString('en-US')}>
              {formatRelative(lastDate)}
            </span>
          )}
          <ChevronRight className="h-3.5 w-3.5 text-muted-foreground/50" />
        </div>
      </Link>
      {others.length > 0 && (
        <div className="flex flex-wrap gap-x-3 px-5 pb-2 text-[11px] text-muted-foreground">
          <span>
            {others.length} other thread{others.length === 1 ? '' : 's'}:
          </span>
          {others.map((o) => (
            <Link key={o.id} href={threadHref(o)} className="text-primary hover:underline">
              {o.contactName || o.phone || o.email || 'thread'}
              {o.lastMessageDate ? ` · ${formatRelative(new Date(o.lastMessageDate))}` : ''}
            </Link>
          ))}
        </div>
      )}
    </li>
  )
}

/** Compact relative time — "2h" / "3d" / "Apr 15". */
function formatRelative(d: Date): string {
  const diff = Date.now() - d.getTime()
  const sec = Math.max(0, Math.floor(diff / 1000))
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  if (min < 60) return `${min}m`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h`
  const day = Math.floor(hr / 24)
  if (day < 7) return `${day}d`
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
