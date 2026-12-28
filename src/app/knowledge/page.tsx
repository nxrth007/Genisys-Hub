'use client'

/**
 * Knowledge Base: what we built or decided, where it is in the Hub, and why, newest first. A row opens
 * the whole entry in place, with Edit and Delete. Staff only; Claude sessions write here too through
 * /api/knowledge. The rules are in src/lib/knowledge-plan.ts.
 */
import { Fragment, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Plus, Search } from 'lucide-react'
import { PageHeader } from '@/components/ui/page-header'
import { cn } from '@/lib/utils'
import { LIMITS, matches, todayET, type KnowledgeEntryView, type KnowledgeFields } from '@/lib/knowledge-plan'

type ListResponse = { entries: KnowledgeEntryView[] }

const field = 'w-full rounded-md border border-border bg-card px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:ring-1 focus:ring-primary/50'
const button = 'inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-card px-2.5 text-[12.5px] text-foreground transition hover:bg-muted disabled:opacity-50'
const primary = 'inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-[12.5px] font-medium text-primary-foreground transition hover:opacity-90 disabled:opacity-50'

/** "Dec 28, 2026" from "2026-12-28". */
const dayText = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const changedText = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, ...(body ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.error || `The Hub answered ${r.status}.`)
  return data as T
}

export default function KnowledgePage() {
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [openId, setOpenId] = useState<string | null>(null)
  /** 'new', or the id of the entry being edited. */
  const [editing, setEditing] = useState<string | null>(null)

  const list = useQuery<ListResponse>({ queryKey: ['knowledge'], queryFn: () => call('GET', '/api/knowledge') })
  const all = list.data?.entries ?? []
  const rows = all.filter((e) => matches(e, q))

  const remove = useMutation({
    mutationFn: (id: string) => call('DELETE', `/api/knowledge/${id}`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['knowledge'] }),
  })

  function saved(entry: KnowledgeEntryView) {
    setEditing(null)
    setOpenId(entry.id)
    qc.invalidateQueries({ queryKey: ['knowledge'] })
  }

  return (
    <div className="space-y-4 p-6">
      <PageHeader
        title="Knowledge Base"
        subtitle="What we’ve built and decided, where it is in the Hub, and why. Click a row to read it all."
        actions={
          <button type="button" className={button} onClick={() => setEditing('new')}>
            <Plus className="h-3.5 w-3.5" />
            Add entry
          </button>
        }
      />

      <label className="relative block max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
        <input className={cn(field, 'h-8 pl-8')} placeholder="Search the Knowledge Base" aria-label="Search the Knowledge Base" value={q} onChange={(e) => setQ(e.target.value)} />
      </label>

      {editing === 'new' && (
        <div className="rounded-lg border border-border bg-card p-4">
          <EntryForm onCancel={() => setEditing(null)} onSaved={saved} />
        </div>
      )}
      {remove.error && <p className="text-[12.5px] text-destructive">{remove.error.message}</p>}

      {list.isLoading ? (
        <p className="py-8 text-center text-[12.5px] text-muted-foreground">Loading…</p>
      ) : list.error ? (
        <p className="text-[12.5px] text-destructive">{list.error.message}</p>
      ) : (
        <>
          <table className="w-full table-fixed text-[13px]">
            <thead>
              <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                <th className="w-28 py-2.5 pr-3 font-medium">Date</th>
                <th className="py-2.5 pr-3 font-medium">What it is</th>
                <th className="hidden w-[24%] py-2.5 pr-3 font-medium md:table-cell">Where it is</th>
                <th className="hidden w-[30%] py-2.5 font-medium lg:table-cell">Why</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-soft">
              {rows.length === 0 && (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-[12.5px] text-muted-foreground">
                    {all.length ? 'Nothing matches that search.' : 'No entries yet.'}
                  </td>
                </tr>
              )}
              {rows.map((e) => {
                const open = openId === e.id
                return (
                  <Fragment key={e.id}>
                    <tr onClick={() => setOpenId(open ? null : e.id)} className={cn('cursor-pointer align-top transition hover:bg-muted/40', open && 'bg-muted/40')}>
                      <td className="whitespace-nowrap py-3 pr-3 text-muted-foreground">{dayText(e.day)}</td>
                      <td className="py-3 pr-3">
                        <button type="button" aria-expanded={open} className="block w-full text-left">
                          <span className="block text-[13.5px] font-semibold text-foreground wrap-anywhere">{e.title}</span>
                          {!open && <span className="block truncate text-[12px] text-muted-foreground">{e.what}</span>}
                        </button>
                      </td>
                      <td className="hidden truncate py-3 pr-3 text-muted-foreground md:table-cell">{e.place}</td>
                      <td className="hidden truncate py-3 text-muted-foreground lg:table-cell">{e.why}</td>
                    </tr>
                    {open && (
                      <tr className="border-t-0! bg-muted/40">
                        <td colSpan={4} className="pb-4 pr-3 md:pl-28">
                          {editing === e.id ? (
                            <EntryForm entry={e} onCancel={() => setEditing(null)} onSaved={saved} />
                          ) : (
                            <div className="max-w-3xl space-y-3 leading-relaxed wrap-anywhere">
                              <p className="whitespace-pre-wrap">{e.what}</p>
                              {e.why && (
                                <p className="whitespace-pre-wrap">
                                  <span className="text-muted-foreground">Why: </span>
                                  {e.why}
                                </p>
                              )}
                              {(e.place || e.href) && (
                                <p>
                                  <span className="text-muted-foreground">Where: </span>
                                  {e.href ? (
                                    <Link href={e.href} className="text-primary hover:underline">
                                      {e.place || e.href}
                                    </Link>
                                  ) : (
                                    e.place
                                  )}
                                </p>
                              )}
                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button type="button" className={button} onClick={() => setEditing(e.id)}>
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className={cn(button, 'text-destructive')}
                                  disabled={remove.isPending}
                                  onClick={() => confirm(`Delete "${e.title}" from the Knowledge Base? This can’t be undone.`) && remove.mutate(e.id)}
                                >
                                  Delete
                                </button>
                                <span className="text-[11.5px] text-muted-foreground">
                                  Last changed {changedText(e.updatedAt)}
                                  {e.updatedBy ? ` by ${e.updatedBy}` : ''}
                                </span>
                              </div>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                )
              })}
            </tbody>
          </table>
          <p className="text-[11.5px] text-muted-foreground">
            {q.trim() ? `${rows.length} of ${all.length} entries` : `${all.length} ${all.length === 1 ? 'entry' : 'entries'}`}
          </p>
        </>
      )}
    </div>
  )
}

function EntryForm({ entry, onCancel, onSaved }: { entry?: KnowledgeEntryView; onCancel: () => void; onSaved: (e: KnowledgeEntryView) => void }) {
  const [f, setF] = useState({
    day: entry?.day ?? todayET(),
    title: entry?.title ?? '',
    what: entry?.what ?? '',
    place: entry?.place ?? '',
    href: entry?.href ?? '',
    why: entry?.why ?? '',
  })
  const set = (key: keyof KnowledgeFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((old) => ({ ...old, [key]: e.target.value }))

  const save = useMutation({
    mutationFn: () => {
      if (!entry) return call<{ entry: KnowledgeEntryView }>('POST', '/api/knowledge', f)
      // Only what this person changed, so a change someone else saved meanwhile to another box stays.
      const changed = Object.fromEntries(Object.entries(f).filter(([k, v]) => v !== (entry[k as keyof KnowledgeFields] ?? '')))
      if (!Object.keys(changed).length) return Promise.resolve({ entry })
      return call<{ entry: KnowledgeEntryView }>('PATCH', `/api/knowledge/${entry.id}`, changed)
    },
    onSuccess: (r) => onSaved(r.entry),
  })

  const label = 'mb-1 block text-[12px] text-muted-foreground'
  return (
    <form
      className="max-w-3xl space-y-3"
      onSubmit={(e) => {
        e.preventDefault()
        save.mutate()
      }}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_10rem]">
        <label>
          <span className={label}>Name</span>
          <input className={cn(field, 'h-8')} value={f.title} onChange={set('title')} maxLength={LIMITS.title} required autoFocus />
        </label>
        <label>
          <span className={label}>Date</span>
          <input type="date" className={cn(field, 'h-8')} value={f.day} onChange={set('day')} required />
        </label>
      </div>
      <label className="block">
        <span className={label}>What it is</span>
        <textarea className={cn(field, 'min-h-24 py-2')} value={f.what} onChange={set('what')} maxLength={LIMITS.what} required />
      </label>
      <label className="block">
        <span className={label}>Why we did it (optional)</span>
        <textarea className={cn(field, 'min-h-16 py-2')} value={f.why} onChange={set('why')} maxLength={LIMITS.why} />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label>
          <span className={label}>Where it is (optional)</span>
          <input className={cn(field, 'h-8')} value={f.place} onChange={set('place')} maxLength={LIMITS.place} placeholder="Payments → Renewals" />
        </label>
        <label>
          <span className={label}>Hub link (optional)</span>
          <input className={cn(field, 'h-8')} value={f.href} onChange={set('href')} maxLength={LIMITS.href} placeholder="/payments" />
        </label>
      </div>
      <p className="text-[11.5px] text-muted-foreground">Leave out passwords, keys, card numbers and clients’ private details.</p>
      {save.error && <p className="text-[12.5px] text-destructive">{save.error.message}</p>}
      <div className="flex gap-2">
        <button type="submit" className={primary} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className={button} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  )
}
