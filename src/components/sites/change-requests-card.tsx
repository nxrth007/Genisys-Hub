'use client'

import Link from 'next/link'
import { useQuery } from '@tanstack/react-query'
import { ClipboardList, Mail, MessageSquare, PenLine } from 'lucide-react'
import type { BoardData } from '@/lib/site-changes/board'
import { COLUMNS } from '@/lib/site-changes/plan'

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
const OPEN = new Set(['new', 'todo', 'working', 'review'])

/**
 * A client's folder: the website changes they asked for that aren't done yet, from the Changes
 * Board (src/lib/site-changes). Each opens on the board. Hidden when they've asked for nothing.
 */
export function ChangeRequestsCard({ clientId }: { clientId: string }) {
  const q = useQuery<BoardData>({
    queryKey: ['site-changes', 'client', clientId],
    queryFn: async () => {
      const res = await fetch(`/api/sites/changes?clientId=${encodeURIComponent(clientId)}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    },
    staleTime: 30_000,
    retry: false,
  })
  const tickets = q.data?.tickets ?? []
  if (!tickets.length) return null
  const open = tickets.filter((t) => OPEN.has(t.status))
  const done = tickets.filter((t) => t.status === 'done').length
  return (
    <section id="change-requests" className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold text-foreground">Changes they asked for</h2>
        <Link href={`/sites/changes?client=${encodeURIComponent(clientId)}`} className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground hover:text-foreground">
          <ClipboardList className="h-3.5 w-3.5" /> Changes Board
        </Link>
      </header>
      {open.length === 0 ? (
        <p className="text-[12.5px] text-muted-foreground">Nothing open. {done ? `${done} done in the last 45 days.` : ''}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {open.map((t) => {
            const Icon = t.source === 'email' ? Mail : t.source === 'text' ? MessageSquare : PenLine
            return (
              <li key={t.id}>
                <Link href={`/sites/changes?ticket=${t.id}`} className="flex items-center gap-3 py-2 text-[13px] hover:text-foreground">
                  <span className="w-16 shrink-0 text-[11.5px] text-muted-foreground">{COLUMNS.find((c) => c.status === t.status)?.label}</span>
                  <span className="min-w-0 flex-1 truncate text-foreground">{t.summary}</span>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[11.5px] text-muted-foreground">
                    <Icon className="h-3.5 w-3.5" /> {day(t.receivedAt)}
                  </span>
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
