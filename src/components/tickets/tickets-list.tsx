'use client'

import Link from 'next/link'
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui/page-header'
import { CATEGORIES, categoryLabel, isWaiting, STATUSES, TEAM_STATUS, waited, type Category, type Status } from '@/lib/support/plan'
import type { TeamList, TeamPerson, TeamTicketRow } from '@/lib/support/tickets'

/** The Hub's Tickets page: one quiet table, whoever has waited longest at the top. A row opens the ticket. */

export const TICKETS_KEY = ['tickets'] as const

const DOT: Record<Status, string> = { new: 'bg-primary', working: 'bg-amber-500', need_reply: 'bg-muted-foreground/40', done: 'bg-emerald-500' }

export function StatusTag({ status, className }: { status: Status; className?: string }) {
  return (
    <span className={cn('inline-flex items-center gap-1.5 whitespace-nowrap', className)}>
      <i className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT[status])} aria-hidden />
      {TEAM_STATUS[status]}
    </span>
  )
}

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
export const firstNameOf = (people: TeamPerson[], email: string | null) => (email ? (people.find((p) => p.email === email)?.name ?? email).split(/[\s@]/)[0] : null)

const select = 'h-9 min-w-0 max-w-full rounded-lg border border-border bg-card px-2.5 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40'

export function TicketsList({ initial, me }: { initial: TeamList; me: string }) {
  const q = useQuery<TeamList>({
    queryKey: TICKETS_KEY,
    queryFn: async () => {
      const res = await fetch('/api/tickets', { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    },
    initialData: initial,
    refetchInterval: 30_000,
  })
  const { tickets, people } = q.data
  const [tab, setTab] = useState<'open' | 'done'>('open')
  const [category, setCategory] = useState<Category | ''>('')
  const [status, setStatus] = useState<Status | ''>('')
  const [who, setWho] = useState('')
  const [find, setFind] = useState('')

  const matching = useMemo(() => {
    const s = find.trim().toLowerCase()
    return tickets.filter(
      (t) =>
        (!category || t.category === category) &&
        (!who || (who === 'none' ? !t.assignedTo : t.assignedTo === who)) &&
        (!s || [t.business, t.openedBy, t.snippet, t.latest, `#${t.number}`].some((v) => v?.toLowerCase().includes(s))),
    )
  }, [tickets, category, who, find])
  const open = matching.filter((t) => t.status !== 'done' && (tab === 'done' || !status || t.status === status))
  const done = matching.filter((t) => t.status === 'done')
  const shown = tab === 'open' ? open : done
  const waiting = tickets.filter(isWaiting).length

  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-5">
      <PageHeader
        title="Tickets"
        subtitle={`Questions and requests clients send from Support in Genisys OS. ${waiting ? `${waiting} ${waiting === 1 ? 'is' : 'are'} waiting for an answer from us.` : 'Nobody is waiting for an answer.'}`}
        breadcrumbs={[{ label: 'Genisys' }, { label: 'Tickets' }]}
      />

      <div className="flex flex-wrap items-center gap-2.5">
        <div role="group" aria-label="Show" className="flex items-center gap-1 rounded-lg border border-border bg-card p-0.5">
          {([['open', 'Open', matching.filter((t) => t.status !== 'done').length], ['done', 'Done', done.length]] as const).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
              className={cn('inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition', tab === key ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {label} <span className="text-[12px] font-normal tabular-nums text-muted-foreground">{count}</span>
            </button>
          ))}
        </div>
        <select value={category} onChange={(e) => setCategory(e.target.value as Category | '')} aria-label="Category" className={select}>
          <option value="">Every category</option>
          {CATEGORIES.map((c) => (
            <option key={c.key} value={c.key}>
              {c.label}
            </option>
          ))}
        </select>
        {tab === 'open' && (
          <select value={status} onChange={(e) => setStatus(e.target.value as Status | '')} aria-label="Status" className={select}>
            <option value="">Every status</option>
            {STATUSES.filter((s) => s !== 'done').map((s) => (
              <option key={s} value={s}>
                {TEAM_STATUS[s]}
              </option>
            ))}
          </select>
        )}
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Handled by" className={select}>
          <option value="">Anyone’s</option>
          {people.some((p) => p.email === me) && <option value={me}>Mine</option>}
          <option value="none">Nobody’s yet</option>
          {people
            .filter((p) => p.email !== me)
            .map((p) => (
              <option key={p.email} value={p.email}>
                {p.name}
              </option>
            ))}
        </select>
        <label className="relative flex w-full items-center sm:w-64">
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground" />
          <input
            value={find}
            onChange={(e) => setFind(e.target.value)}
            placeholder="Find a client or #number"
            aria-label="Find a client, a word or a ticket number"
            className="h-9 w-full rounded-lg border border-border bg-card pl-9 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </label>
      </div>

      {q.error && <p className="text-[12.5px] text-muted-foreground">The list couldn’t be refreshed just now. It tries again every 30 seconds.</p>}

      {shown.length === 0 ? (
        <p className="border-t border-border py-10 text-center text-[13px] text-muted-foreground">{tickets.length === 0 ? 'No tickets yet. They show up here as soon as a client sends one.' : tab === 'open' ? 'Nothing open here.' : 'Nothing finished here in the last 90 days.'}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-border text-[12px] text-muted-foreground">
                <th className="py-2 pr-4 font-medium">Ticket</th>
                <th className="hidden py-2 pr-4 font-medium md:table-cell">Category</th>
                <th className="hidden py-2 pr-4 font-medium sm:table-cell">Status</th>
                <th className="hidden py-2 pr-4 font-medium lg:table-cell">Handled by</th>
                <th className="py-2 text-right font-medium">{tab === 'open' ? 'Waiting' : 'Last word'}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((t) => (
                <Row key={t.number} t={t} people={people} />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Row({ t, people }: { t: TeamTicketRow; people: TeamPerson[] }) {
  return (
    <tr className="relative border-b border-border-soft transition hover:bg-muted/50">
      <td className="max-w-0 py-3 pr-4 sm:w-[52%]">
        {/* The link covers the whole row. */}
        <Link href={`/tickets/${t.number}`} className="block after:absolute after:inset-0">
          <span className="flex items-baseline gap-2">
            <span className="truncate font-medium text-foreground">{t.business}</span>
            <span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">#{t.number}</span>
          </span>
          <span className="mt-0.5 block truncate text-[12.5px] text-muted-foreground">{t.latest ?? t.snippet}</span>
          <span className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-muted-foreground md:hidden">
            <span>{categoryLabel(t.category)}</span>
            <StatusTag status={t.status} className="sm:hidden" />
          </span>
        </Link>
      </td>
      <td className="hidden whitespace-nowrap py-3 pr-4 text-foreground/80 md:table-cell">{categoryLabel(t.category)}</td>
      <td className="hidden py-3 pr-4 text-foreground/80 sm:table-cell">
        <StatusTag status={t.status} />
      </td>
      <td className="hidden whitespace-nowrap py-3 pr-4 text-foreground/80 lg:table-cell">{firstNameOf(people, t.assignedTo) ?? <span className="text-muted-foreground">Nobody yet</span>}</td>
      {/* "12 min" is worked out in the browser: the server's minute is a different one. */}
      <td className="whitespace-nowrap py-3 text-right tabular-nums text-foreground/80" suppressHydrationWarning>
        {t.status === 'done' ? day(t.updatedAt) : t.waitingSince ? waited(t.waitingSince) : <span className="text-muted-foreground">Answered</span>}
      </td>
    </tr>
  )
}
