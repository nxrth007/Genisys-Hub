'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, CircleAlert, CircleCheck, CircleDashed, Loader2, RefreshCw, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui/page-header'
import type { PortfolioResponse, PortfolioSite, SweepKind, SweepState } from '@/lib/seo/portfolio'
import { btnSecondary, dayLabel, Delta, ErrorBlock, ExtLink, LoadingBlock, seoFetch, timeAgo, useNow } from '../ui'

/**
 * /seo/all — one quiet table of every client site: billing, the last 28 days on Google, pages
 * Google has indexed, the homepage verdict and the last SEO work. Google's numbers come from the
 * two sweep buttons (they read Search Console in the background; nothing runs on a schedule).
 */

type View = 'all' | 'paying' | 'unindexed' | 'nodata' | 'billing'
type SortKey = 'name' | 'clicks' | 'impressions' | 'position' | 'indexed' | 'work'

const KEY = ['seo-portfolio'] as const

const PAYING = new Set(['trialing', 'active'])
const paying = (s: PortfolioSite) => !!s.billing && PAYING.has(s.billing.state) && !s.billing.cancelAtPeriodEnd
const billingTrouble = (s: PortfolioSite) => !!s.billing && (s.billing.state === 'problem' || s.billing.state === 'ending' || s.billing.state === 'canceled' || s.billing.cancelAtPeriodEnd)
const unindexed = (s: PortfolioSite) => !!s.index && (s.index.notIndexed > 0 || s.index.foreign > 0 || !!s.index.error)
const noData = (s: PortfolioSite) => !s.search || s.search.totals.impressions === 0

export function AllSites() {
  const qc = useQueryClient()
  const now = useNow()
  const [view, setView] = useState<View>('paying')
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'impressions', dir: -1 })

  const q = useQuery({
    queryKey: KEY,
    queryFn: ({ signal }) => seoFetch<PortfolioResponse>('/api/seo/portfolio', { signal }),
    refetchInterval: (query) => (sweeping(query.state.data?.sweep ?? null) ? 4000 : false),
  })
  const sweep = useMutation({
    mutationFn: (kind: SweepKind) => seoFetch<{ sweep: SweepState }>('/api/seo/portfolio', { method: 'POST', body: { kind } }),
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  })

  const data = q.data
  const sites = useMemo(() => data?.sites ?? [], [data])
  const counts: Record<View, number> = {
    all: sites.length,
    paying: sites.filter(paying).length,
    unindexed: sites.filter(unindexed).length,
    nodata: sites.filter(noData).length,
    billing: sites.filter(billingTrouble).length,
  }
  const rows = useMemo(() => {
    const pick = sites.filter((s) =>
      view === 'paying' ? paying(s) : view === 'unindexed' ? unindexed(s) : view === 'nodata' ? noData(s) : view === 'billing' ? billingTrouble(s) : true,
    )
    const val = (s: PortfolioSite): number | string => {
      switch (sort.key) {
        case 'name': return s.name.toLowerCase()
        case 'clicks': return s.search?.totals.clicks ?? -1
        case 'impressions': return s.search?.totals.impressions ?? -1
        case 'position': return s.search?.totals.position || 999
        case 'indexed': return s.index && s.index.listed ? s.index.indexed / s.index.listed : -1
        case 'work': return s.lastWorkAt ? Date.parse(s.lastWorkAt) : 0
      }
    }
    return [...pick].sort((a, b) => {
      const x = val(a), y = val(b)
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir
    })
  }, [sites, view, sort])

  const running = sweeping(data?.sweep ?? null)
  const searchAt = newest(sites.map((s) => s.search?.checkedAt))
  const indexAt = newest(sites.map((s) => s.index?.checkedAt))

  return (
    <div className="mx-auto flex max-w-[1280px] flex-col gap-5">
      <PageHeader
        title="All sites"
        subtitle="Every client site: billing, the last 28 days on Google, the pages Google has indexed, and the last SEO work."
        breadcrumbs={[{ label: 'Genisys' }, { label: 'SEO', href: '/seo' }, { label: 'All sites' }]}
        actions={
          <div className="flex gap-2">
            <button type="button" className={btnSecondary} disabled={running || sweep.isPending} onClick={() => sweep.mutate('search')}>
              <Search className="h-4 w-4" /> Refresh search data
            </button>
            <button type="button" className={btnSecondary} disabled={running || sweep.isPending} onClick={() => sweep.mutate('index')}>
              <RefreshCw className="h-4 w-4" /> Check indexing
            </button>
          </div>
        }
      />

      {q.isLoading ? (
        <LoadingBlock />
      ) : q.isError || !data ? (
        <ErrorBlock message={q.error instanceof Error ? q.error.message : 'Couldn’t load the sites.'} onRetry={() => q.refetch()} />
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted-foreground">
            {running && data.sweep ? (
              <span className="inline-flex items-center gap-1.5 text-foreground">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                {data.sweep.kind === 'search' ? 'Reading search data' : 'Asking Google about each page'}: {data.sweep.done} of {data.sweep.total} sites
              </span>
            ) : (
              <>
                <span>Search data {searchAt ? timeAgo(searchAt, now) : 'not read yet'}</span>
                <span>Indexing {indexAt ? timeAgo(indexAt, now) : 'not checked yet'}</span>
              </>
            )}
            {sweep.error instanceof Error && <span className="text-destructive">{sweep.error.message}</span>}
            {data.billingError && <span className="text-destructive">Billing: {data.billingError}</span>}
            {!running && data.sweep && data.sweep.errors.length > 0 && (
              <span title={data.sweep.errors.join('\n')} className="cursor-help text-destructive">
                Last sweep: {data.sweep.errors.length} problem{data.sweep.errors.length === 1 ? '' : 's'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap gap-1.5">
            {(
              [
                ['paying', 'Paying'],
                ['all', 'All'],
                ['unindexed', 'Pages not indexed'],
                ['nodata', 'No search data'],
                ['billing', 'Billing trouble'],
              ] as [View, string][]
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setView(k)}
                className={cn(
                  'inline-flex h-7 items-center gap-1.5 rounded-full border px-3 text-[12px] transition',
                  view === k ? 'border-foreground/40 bg-muted text-foreground' : 'border-border text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
                <span className="font-mono text-[11px] tabular-nums opacity-70">{counts[k]}</span>
              </button>
            ))}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-[12.5px]">
              <thead>
                <tr className="border-b border-border text-left text-[11px] uppercase tracking-wide text-muted-foreground">
                  <Th k="name" sort={sort} setSort={setSort}>Site</Th>
                  <th className="px-2 py-2 font-medium">Billing</th>
                  <Th k="clicks" sort={sort} setSort={setSort} right>Clicks</Th>
                  <Th k="impressions" sort={sort} setSort={setSort} right>Impressions</Th>
                  <Th k="position" sort={sort} setSort={setSort} right>Avg pos</Th>
                  <Th k="indexed" sort={sort} setSort={setSort} right>Indexed</Th>
                  <th className="px-2 py-2 text-center font-medium">Home</th>
                  <Th k="work" sort={sort} setSort={setSort} right>SEO work</Th>
                </tr>
              </thead>
              <tbody>
                {rows.map((s) => (
                  <Row key={s.siteId} s={s} />
                ))}
                {!rows.length && (
                  <tr>
                    <td colSpan={8} className="px-2 py-8 text-center text-muted-foreground">No sites in this view.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  )
}

function Th({ k, sort, setSort, right, children }: { k: SortKey; sort: { key: SortKey; dir: 1 | -1 }; setSort: (s: { key: SortKey; dir: 1 | -1 }) => void; right?: boolean; children: React.ReactNode }) {
  const on = sort.key === k
  const Icon = sort.dir === 1 ? ArrowUp : ArrowDown
  return (
    <th className={cn('px-2 py-2 font-medium', right && 'text-right')}>
      <button
        type="button"
        onClick={() => setSort({ key: k, dir: on ? (sort.dir === 1 ? -1 : 1) : k === 'name' || k === 'position' ? 1 : -1 })}
        className={cn('inline-flex items-center gap-1 uppercase hover:text-foreground', on && 'text-foreground')}
      >
        {children}
        {on && <Icon className="h-3 w-3" />}
      </button>
    </th>
  )
}

function Row({ s }: { s: PortfolioSite }) {
  const t = s.search?.totals
  const p = s.search?.prior
  const pct = (a: number, b: number) => (b > 0 ? ((a - b) / b) * 100 : null)
  return (
    <tr className="border-b border-border/60 align-top hover:bg-muted/30">
      <td className="px-2 py-2">
        <Link href={`/seo/${s.siteId}`} className="font-medium hover:underline">{s.name}</Link>
        <div className="mt-0.5 text-[11.5px] text-muted-foreground">
          {s.liveUrl ? <ExtLink href={s.liveUrl} className="font-mono text-[11.5px]">{s.host}</ExtLink> : 'No site URL'}
        </div>
      </td>
      <td className="px-2 py-2"><Billing s={s} /></td>
      <td className="px-2 py-2 text-right font-mono tabular-nums">
        {t ? t.clicks : '—'} {t && p ? <Delta value={t.clicks - p.clicks} /> : null}
      </td>
      <td className="px-2 py-2 text-right font-mono tabular-nums">
        {t ? t.impressions.toLocaleString() : '—'} {t && p ? <Delta value={pct(t.impressions, p.impressions)} suffix="%" /> : null}
        {s.search?.error && <span title={s.search.error} className="ml-1 cursor-help text-destructive">!</span>}
      </td>
      <td className="px-2 py-2 text-right font-mono tabular-nums">
        {t && t.impressions ? t.position.toFixed(1) : '—'} {t && p && t.impressions && p.impressions ? <Delta value={t.position - p.position} digits={1} higherIsBetter={false} /> : null}
      </td>
      <td className="px-2 py-2 text-right"><Indexed s={s} /></td>
      <td className="px-2 py-2 text-center"><Home s={s} /></td>
      <td className="px-2 py-2 text-right text-muted-foreground">{s.lastWorkAt ? dayLabel(s.lastWorkAt) : '—'}</td>
    </tr>
  )
}

function Billing({ s }: { s: PortfolioSite }) {
  const b = s.billing
  if (!b) return <span className="text-muted-foreground">{s.client ? 'Not in Stripe' : 'No client'}</span>
  if (b.cancelAtPeriodEnd) return <span className="text-destructive">Ends {b.periodEnd ? dayLabel(b.periodEnd) : ''}</span>
  switch (b.state) {
    case 'trialing':
      return <span>Trial{b.trialEnd ? <span className="text-muted-foreground"> · {dayLabel(b.trialEnd)}</span> : null}</span>
    case 'active':
      return <span>Active</span>
    case 'problem':
      return <span className="text-destructive">{b.status === 'past_due' ? 'Past due' : (b.status ?? 'Problem')}</span>
    case 'ending':
      return <span className="text-destructive">Ending</span>
    case 'canceled':
      return <span className="text-muted-foreground line-through">Canceled</span>
    default:
      return <span className="text-muted-foreground">—</span>
  }
}

function Indexed({ s }: { s: PortfolioSite }) {
  const i = s.index
  if (!i) return <span className="text-muted-foreground">—</span>
  if (i.error && !i.listed) return <span title={i.error} className="cursor-help text-destructive">No sitemap</span>
  const breakdown = Object.entries(i.coverage).map(([k, n]) => `${n} · ${k}`).join('\n')
  const tip = [
    `${i.indexed} of ${i.listed} sitemap pages indexed (checked ${dayLabel(i.checkedAt)})`,
    breakdown,
    i.foreign ? `${i.foreign} sitemap URLs point at another domain` : '',
    i.error ? `Stopped: ${i.error}` : '',
  ].filter(Boolean).join('\n')
  return (
    <span title={tip} className={cn('cursor-help font-mono tabular-nums', i.notIndexed || i.foreign ? 'text-warning' : '')}>
      {i.foreign > 0 && !i.listed ? 'Wrong domain' : `${i.indexed}/${i.listed}`}
    </span>
  )
}

function Home({ s }: { s: PortfolioSite }) {
  const h = s.home
  if (!h) return <span className="text-muted-foreground">—</span>
  const Icon = h.state === 'indexed' ? CircleCheck : h.state === 'blocked' || h.state === 'elsewhere' ? CircleAlert : CircleDashed
  const tone = h.state === 'indexed' ? 'text-success' : h.state === 'blocked' || h.state === 'elsewhere' ? 'text-destructive' : 'text-muted-foreground'
  return (
    <span title={h.text} className="inline-flex cursor-help">
      <Icon className={cn('h-4 w-4', tone)} />
    </span>
  )
}

function sweeping(s: SweepState | null): boolean {
  return !!s && !s.finishedAt && Date.now() - Date.parse(s.startedAt) < 3 * 3_600_000
}

function newest(isos: (string | null | undefined)[]): string | null {
  let best: string | null = null
  for (const x of isos) if (x && (!best || x > best)) best = x
  return best
}
