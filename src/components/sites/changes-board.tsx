'use client'

import Link from 'next/link'
import { useEffect, useMemo, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowRight, Check, ExternalLink, Folder, Loader2, Mail, MessageSquare, Paperclip, PenLine, Plus, RefreshCw, RotateCcw, Search, UserRoundSearch, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui/page-header'
import type { BoardData, TicketView } from '@/lib/site-changes/board'
import { COLUMNS, KIND_LABEL, PARK_LABEL, PARK_REASONS, type ParkReason, type TicketStatus } from '@/lib/site-changes/plan'

/**
 * Sites → Changes Board (src/lib/site-changes): a column per status, a card per change a client
 * asked for. The scan fills New each morning; a person moves each card on. Nothing here changes a
 * website (Phase 2 adds Implement).
 */

const QUERY_KEY = ['site-changes'] as const

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

async function send(url: string, method: 'POST' | 'PATCH', body?: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  try {
    const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    const data = (await res.json().catch(() => ({}))) as { error?: string; reason?: string }
    if (!res.ok) return { ok: false, error: data.error || data.reason || `HTTP ${res.status}` }
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

export function ChangesBoard({ initial, openTicket = null, clientFilter = null }: { initial: BoardData; openTicket?: string | null; clientFilter?: string | null }) {
  const qc = useQueryClient()
  const q = useQuery<BoardData>({
    queryKey: QUERY_KEY,
    queryFn: async () => {
      const res = await fetch('/api/sites/changes', { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    },
    initialData: initial,
    // While a scan runs, look again every 5 seconds for its tickets and its end.
    refetchInterval: (query) => (query.state.data?.running ? 5000 : 60_000),
  })
  const data = q.data
  const [query, setQuery] = useState('')
  const [client, setClient] = useState<string | null>(clientFilter)
  const [openId, setOpenId] = useState<string | null>(openTicket)
  const [adding, setAdding] = useState(false)
  const [scanMsg, setScanMsg] = useState<string | null>(null)
  const refresh = () => qc.invalidateQueries({ queryKey: QUERY_KEY })

  const shown = useMemo(() => {
    const s = query.trim().toLowerCase()
    return data.tickets.filter(
      (t) =>
        (!client || t.client?.id === client || t.guess?.id === client) &&
        (!s || [t.summary, t.details, t.client?.name, t.guess?.name, t.fromLabel, t.quote, `#${t.number}`].some((v) => v?.toLowerCase().includes(s))),
    )
  }, [data.tickets, query, client])
  const columns = COLUMNS.filter((c) => c.always || shown.some((t) => t.status === c.status))
  const open = data.tickets.find((t) => t.id === openId) ?? null
  const clientName = client ? (data.clients.find((c) => c.id === client)?.name ?? 'that client') : null

  async function scanNow() {
    setScanMsg(null)
    const r = await send('/api/sites/changes/scan', 'POST')
    setScanMsg(r.ok ? null : r.error)
    void refresh()
  }

  return (
    <div className="mx-auto flex max-w-[1480px] flex-col gap-5">
      <PageHeader
        title="Changes Board"
        subtitle="Website changes clients asked for. Every morning the Hub reads alex@leadgenisys.com’s email and the texts clients send to the GHL line, and puts each change it finds in New."
        breadcrumbs={[{ label: 'Genisys' }, { label: 'Sites', href: '/sites' }, { label: 'Changes Board' }]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void scanNow()}
              disabled={!!data.running}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[13px] font-medium text-foreground transition hover:bg-muted disabled:opacity-60"
            >
              {data.running ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              {data.running ? 'Scanning…' : 'Scan now'}
            </button>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 text-[13px] font-medium text-background transition hover:opacity-90"
            >
              <Plus className="h-4 w-4" /> Add a change
            </button>
          </div>
        }
      />

      <ScanLine data={data} error={scanMsg} />

      <div className="flex flex-wrap items-center gap-3">
        <label className="relative flex w-full max-w-xs items-center">
          <Search className="pointer-events-none absolute left-3 h-4 w-4 text-muted-foreground" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a client, a change or #number"
            aria-label="Find a client, a change or a ticket number"
            className="w-full rounded-lg border border-border bg-card py-2 pl-9 pr-3 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
          />
        </label>
        {clientName && (
          <button type="button" onClick={() => setClient(null)} className="inline-flex items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1 text-[12px] text-foreground hover:bg-muted">
            Only {clientName} <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="no-scrollbar -mx-1 flex gap-3 overflow-x-auto px-1 pb-2 lg:grid lg:overflow-visible" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
        {columns.map((col) => {
          const cards = shown.filter((t) => t.status === col.status)
          return (
            <section key={col.status} aria-label={col.label} className="flex w-[290px] shrink-0 flex-col gap-2 rounded-xl border border-border bg-surface p-2 lg:w-auto lg:min-w-0">
              <header className="flex items-baseline justify-between gap-2 px-1.5 pt-1" title={col.hint}>
                <h2 className="text-[13px] font-semibold text-foreground">{col.label}</h2>
                <span className="text-[12px] tabular-nums text-muted-foreground">{cards.length}</span>
              </header>
              {cards.length === 0 ? (
                <p className="px-1.5 pb-2 text-[12px] text-muted-foreground">{col.status === 'new' ? 'Nothing new.' : 'Empty.'}</p>
              ) : (
                <ul className="flex flex-col gap-2">
                  {cards.map((t) => (
                    <li key={t.id}>
                      <TicketCard t={t} onOpen={() => setOpenId(t.id)} onChanged={refresh} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )
        })}
      </div>

      {open && <TicketDialog key={open.id} t={open} clients={data.clients} onClose={() => setOpenId(null)} onChanged={refresh} />}
      {adding && (
        <AddDialog
          clients={data.clients}
          preset={client}
          onClose={() => setAdding(false)}
          onAdded={(id) => {
            setAdding(false)
            void refresh().then(() => setOpenId(id))
          }}
        />
      )}
    </div>
  )
}

/** The last scan, or the one running. */
function ScanLine({ data, error }: { data: BoardData; error: string | null }) {
  const s = data.lastScan
  const [showProblems, setShowProblems] = useState(false)
  if (error) return <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] text-foreground">{error}</p>
  if (data.running) {
    return (
      <p className="flex items-center gap-2 text-[12.5px] text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Scanning since {when(data.running.since)} ({data.running.by}). {s ? '' : 'The first scan reads the last 30 days, so it can take a while. '}New changes show up here as they’re found.
      </p>
    )
  }
  if (!s) return <p className="text-[12.5px] text-muted-foreground">No scan has run yet. The first one reads the last 30 days; it runs by itself after 7 AM ET, or press Scan now.</p>
  return (
    <div className="flex flex-col gap-1.5 text-[12.5px] text-muted-foreground">
      <p>
        Last scan {when(s.at)} ({s.by}): read {s.emails} email{s.emails === 1 ? '' : 's'} and {s.texts} text thread{s.texts === 1 ? '' : 's'} since {day(s.from)}, found {s.tickets} change
        {s.tickets === 1 ? '' : 's'}, ${s.costUsd.toFixed(2)} of Claude.
        {s.partial ? ' It didn’t finish; the next scan picks up where it stopped.' : ''}
        {s.errors.length > 0 && (
          <>
            {' '}
            <button type="button" onClick={() => setShowProblems((v) => !v)} className="text-amber-600 underline-offset-2 hover:underline dark:text-amber-400">
              {s.errors.length} problem{s.errors.length === 1 ? '' : 's'}
            </button>
          </>
        )}
      </p>
      {showProblems && (
        <ul className="flex list-disc flex-col gap-0.5 rounded-lg border border-border bg-card px-3 py-2 pl-7 text-[12px] text-foreground/90">
          {s.errors.map((e, i) => (
            <li key={i}>{e}</li>
          ))}
        </ul>
      )}
    </div>
  )
}

function SourceIcon({ t, className }: { t: TicketView; className?: string }) {
  const Icon = t.source === 'email' ? Mail : t.source === 'text' ? MessageSquare : PenLine
  return <Icon className={cn('h-3.5 w-3.5 shrink-0', className)} aria-label={t.source === 'email' ? 'Email' : t.source === 'text' ? 'Text' : 'Added by hand'} />
}

function ClientLine({ t }: { t: TicketView }) {
  if (t.client) {
    return (
      <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-foreground/90">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.client.color }} aria-hidden />
        <span className="truncate">{t.client.name}</span>
      </span>
    )
  }
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[12px] font-medium text-amber-600 dark:text-amber-400">
      <UserRoundSearch className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{t.guess ? `Looks like ${t.guess.name}?` : 'Who is this?'}</span>
    </span>
  )
}

function TicketCard({ t, onOpen, onChanged }: { t: TicketView; onOpen: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  async function move(status: TicketStatus, parkReason?: ParkReason) {
    setBusy(true)
    await send(`/api/sites/changes/${t.id}`, 'PATCH', { status, parkReason })
    setBusy(false)
    onChanged()
  }
  return (
    <div className="group flex flex-col gap-2 rounded-lg border border-border bg-card p-3 shadow-sm transition hover:border-foreground/25">
      <button type="button" onClick={onOpen} className="flex flex-col gap-1.5 text-left">
        <span className="flex items-center justify-between gap-2">
          <ClientLine t={t} />
          <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">#{t.number}</span>
        </span>
        <span className="text-[13px] font-medium leading-snug text-foreground wrap-anywhere">{t.summary}</span>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11.5px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <SourceIcon t={t} /> {day(t.receivedAt)}
          </span>
          {t.page && <span className="rounded bg-muted px-1.5 py-px">{t.page}</span>}
          {t.status === 'parked' && t.parkReason && <span className="rounded bg-muted px-1.5 py-px">{PARK_LABEL[t.parkReason]}</span>}
          {t.attachments.length > 0 && (
            <span className="inline-flex items-center gap-0.5">
              <Paperclip className="h-3 w-3" />
              {t.attachments.length}
            </span>
          )}
          {t.caution && <AlertTriangle className="h-3.5 w-3.5 text-amber-500" aria-label="Look before changing" />}
          {t.confidence !== null && t.confidence < 0.7 && <span className="text-amber-600 dark:text-amber-400">not sure</span>}
        </span>
      </button>
      {t.status === 'new' && (
        <div className="flex flex-wrap gap-1.5">
          <button type="button" disabled={busy} onClick={() => void move('todo')} className="inline-flex h-7 shrink-0 items-center whitespace-nowrap gap-1 rounded-md bg-foreground px-2 text-[11.5px] font-medium text-background hover:opacity-90 disabled:opacity-50">
            <ArrowRight className="h-3.5 w-3.5" /> To do
          </button>
          <button type="button" disabled={busy} onClick={() => void move('parked', 'not_a_change')} className="inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-md border border-border px-2 text-[11.5px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
            Not a change
          </button>
        </div>
      )}
      {t.status === 'todo' && (
        <div className="flex gap-1.5">
          <button type="button" disabled={busy} onClick={() => void move('done')} className="inline-flex h-7 shrink-0 items-center whitespace-nowrap gap-1 rounded-md border border-border px-2 text-[11.5px] text-foreground hover:bg-muted disabled:opacity-50">
            <Check className="h-3.5 w-3.5" /> Done
          </button>
        </div>
      )}
    </div>
  )
}

function Overlay({ label, onClose, busy, children }: { label: string; onClose: () => void; busy?: boolean; children: React.ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 pt-[5vh] backdrop-blur-sm" onMouseDown={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={label} className="w-full max-w-2xl rounded-xl border border-border bg-popover text-left shadow-pop" onMouseDown={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  )
}

const fieldClass = 'w-full rounded-lg border border-border bg-card px-3 py-2 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40'

function TicketDialog({ t, clients, onClose, onChanged }: { t: TicketView; clients: { id: string; name: string }[]; onClose: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState(false)
  const [summary, setSummary] = useState(t.summary)
  const [details, setDetails] = useState(t.details)
  const [page, setPage] = useState(t.page ?? '')
  const [pick, setPick] = useState(t.guess?.id ?? '')
  const [showOriginal, setShowOriginal] = useState(false)

  async function patch(body: Record<string, unknown>) {
    setBusy(true)
    setError(null)
    const r = await send(`/api/sites/changes/${t.id}`, 'PATCH', body)
    setBusy(false)
    if (!r.ok) return setError(r.error)
    setEditing(false)
    onChanged()
  }

  const moves: { label: string; body: Record<string, unknown>; primary?: boolean; icon?: React.ReactNode }[] =
    t.status === 'new'
      ? [{ label: 'To do', body: { status: 'todo' }, primary: true, icon: <ArrowRight className="h-4 w-4" /> }, { label: 'Done', body: { status: 'done' } }]
      : t.status === 'todo'
        ? [{ label: 'Done', body: { status: 'done' }, primary: true, icon: <Check className="h-4 w-4" /> }, { label: 'Back to New', body: { status: 'new' } }]
        : t.status === 'done' || t.status === 'parked'
          ? [{ label: 'Reopen', body: { status: 'todo' }, primary: true, icon: <RotateCcw className="h-4 w-4" /> }]
          : []

  return (
    <Overlay label={`Change #${t.number}`} onClose={onClose} busy={busy}>
      <div className="flex items-start justify-between gap-4 px-5 pt-4">
        <div className="flex min-w-0 flex-col gap-1">
          <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
            #{t.number} · {COLUMNS.find((c) => c.status === t.status)?.label}
            {t.status === 'parked' && t.parkReason ? ` (${PARK_LABEL[t.parkReason]})` : ''}
            {t.kind ? ` · ${KIND_LABEL[t.kind]}` : ''}
          </span>
          {editing ? (
            <input value={summary} onChange={(e) => setSummary(e.target.value)} className={cn(fieldClass, 'text-[15px] font-semibold')} aria-label="Summary" />
          ) : (
            <h2 className="text-[16px] font-semibold leading-snug text-foreground wrap-anywhere">{t.summary}</h2>
          )}
        </div>
        <button type="button" onClick={onClose} disabled={busy} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-col gap-4 px-5 py-4 text-[13px] text-foreground/90">
        {/* Whose site */}
        {t.client ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <ClientLine t={t} />
            <Link href={`/sites/${t.client.id}`} className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground">
              <Folder className="h-3.5 w-3.5" /> Their folder
            </Link>
            {t.client.siteUrl && (
              <a href={/^https?:/i.test(t.client.siteUrl) ? t.client.siteUrl : `https://${t.client.siteUrl}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground">
                <ExternalLink className="h-3.5 w-3.5" /> Their site
              </a>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
            <p className="text-[12.5px]">{t.guess ? `The sender didn’t match a client. It looks like ${t.guess.name}: check, then save.` : 'The sender didn’t match a client. Whose site is it?'}</p>
            <div className="flex flex-wrap items-center gap-2">
              <select value={pick} onChange={(e) => setPick(e.target.value)} className={cn(fieldClass, 'w-auto min-w-0 max-w-full flex-1 py-1.5')} aria-label="Client">
                <option value="">Pick the client…</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <button type="button" disabled={busy || !pick} onClick={() => void patch({ clientId: pick })} className="inline-flex h-8 items-center rounded-md bg-foreground px-3 text-[12.5px] font-medium text-background hover:opacity-90 disabled:opacity-50">
                Save
              </button>
            </div>
          </div>
        )}

        {t.caution && (
          <p className="flex gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12.5px]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" /> {t.caution}
          </p>
        )}

        <section className="flex flex-col gap-1">
          <h3 className="eyebrow text-muted-foreground">What to change</h3>
          {editing ? (
            <>
              <textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={6} className={fieldClass} aria-label="Details" />
              <input value={page} onChange={(e) => setPage(e.target.value)} placeholder="Page (Home, About, Services…)" className={fieldClass} aria-label="Page" />
            </>
          ) : (
            <p className="whitespace-pre-wrap leading-relaxed wrap-anywhere">
              {t.details}
              {t.page ? <span className="text-muted-foreground">{`\nPage: ${t.page}`}</span> : null}
            </p>
          )}
        </section>

        {t.quote && (
          <section className="flex flex-col gap-1">
            <h3 className="eyebrow text-muted-foreground">Their words</h3>
            <blockquote className="whitespace-pre-wrap border-l-2 border-border pl-3 italic text-foreground/80 wrap-anywhere">{t.quote}</blockquote>
          </section>
        )}

        {t.attachments.length > 0 && (
          <section className="flex flex-col gap-1.5">
            <h3 className="eyebrow text-muted-foreground">What they sent</h3>
            <div className="flex flex-wrap gap-2">
              {t.attachments.map((a) =>
                a.image ? (
                  <a key={a.href} href={a.href} target="_blank" rel="noopener noreferrer" title={a.name} className="block overflow-hidden rounded-lg border border-border">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={a.href} alt={a.name} className="h-24 w-24 object-cover" loading="lazy" />
                  </a>
                ) : (
                  <a key={a.href} href={a.href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 py-1.5 text-[12px] hover:bg-muted">
                    <Paperclip className="h-3.5 w-3.5" /> {a.name}
                  </a>
                ),
              )}
            </div>
          </section>
        )}

        <section className="flex flex-col gap-1 text-[12px] text-muted-foreground">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <SourceIcon t={t} />
            {t.source === 'manual' ? `Added by ${t.createdBy}` : `${t.source === 'email' ? 'Emailed' : 'Texted'} by ${t.fromLabel ?? 'them'}`}, {when(t.receivedAt)}
            {t.threadUrl && (
              <a href={t.threadUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-foreground/80 hover:text-foreground">
                <ExternalLink className="h-3.5 w-3.5" /> Open in Gmail
              </a>
            )}
          </p>
          {t.confidence !== null && t.confidence < 0.7 && <p className="text-amber-600 dark:text-amber-400">Claude was only {Math.round(t.confidence * 100)}% sure this is a change request.</p>}
          {t.original && (
            <>
              <button type="button" onClick={() => setShowOriginal((v) => !v)} className="w-fit text-foreground/80 underline-offset-2 hover:underline">
                {showOriginal ? 'Hide the message' : 'Show the whole message'}
              </button>
              {showOriginal && <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-card p-3 font-sans text-[12px] text-foreground/90 wrap-anywhere">{t.original}</pre>}
            </>
          )}
          {t.history.length > 0 && (
            <ul className="mt-1 flex flex-col gap-0.5">
              {t.history.slice(-6).map((h, i) => (
                <li key={i}>
                  {when(h.at)} · {h.by}: {h.what}
                </li>
              ))}
            </ul>
          )}
        </section>

        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] text-foreground">{error}</p>}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-3">
        {editing ? (
          <>
            <button type="button" disabled={busy} onClick={() => void patch({ summary, details, page })} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-4 text-[13px] font-medium text-background hover:opacity-90 disabled:opacity-50">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />} Save
            </button>
            <button type="button" disabled={busy} onClick={() => setEditing(false)} className="inline-flex h-9 items-center rounded-lg border border-border px-3 text-[13px] text-foreground hover:bg-muted">
              Cancel
            </button>
          </>
        ) : (
          <>
            {moves.map((m) => (
              <button
                key={m.label}
                type="button"
                disabled={busy}
                onClick={() => void patch(m.body)}
                className={cn(
                  'inline-flex h-9 items-center gap-1.5 rounded-lg px-4 text-[13px] font-medium disabled:opacity-50',
                  m.primary ? 'bg-foreground text-background hover:opacity-90' : 'border border-border text-foreground hover:bg-muted',
                )}
              >
                {m.icon}
                {m.label}
              </button>
            ))}
            {t.status !== 'parked' && (
              <select
                value=""
                disabled={busy}
                onChange={(e) => e.target.value && void patch({ status: 'parked', parkReason: e.target.value })}
                className="h-9 rounded-lg border border-border bg-card px-2 text-[13px] text-foreground"
                aria-label="Park it"
              >
                <option value="">Park it…</option>
                {PARK_REASONS.map((r) => (
                  <option key={r} value={r}>
                    {PARK_LABEL[r]}
                  </option>
                ))}
              </select>
            )}
            <button type="button" disabled={busy} onClick={() => setEditing(true)} className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-3 text-[13px] text-foreground hover:bg-muted">
              <PenLine className="h-4 w-4" /> Edit
            </button>
          </>
        )}
      </div>
    </Overlay>
  )
}

function AddDialog({ clients, preset, onClose, onAdded }: { clients: { id: string; name: string }[]; preset: string | null; onClose: () => void; onAdded: (id: string) => void }) {
  const [clientId, setClientId] = useState(preset ?? '')
  const [summary, setSummary] = useState('')
  const [details, setDetails] = useState('')
  const [page, setPage] = useState('')
  const [quote, setQuote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function add() {
    setBusy(true)
    setError(null)
    const r = await send('/api/sites/changes', 'POST', { clientId, summary, details, page, quote })
    setBusy(false)
    if (!r.ok) return setError(r.error)
    onAdded((r.data as { id: string }).id)
  }

  return (
    <Overlay label="Add a change" onClose={onClose} busy={busy}>
      <div className="flex items-start justify-between gap-4 px-5 pt-4">
        <h2 className="text-[15px] font-semibold text-foreground">Add a change</h2>
        <button type="button" onClick={onClose} disabled={busy} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex flex-col gap-3 px-5 py-4 text-[13px]">
        <p className="text-[12.5px] text-muted-foreground">For a change a client asked for on a call or anywhere the scan doesn’t read. It goes straight to To do.</p>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-muted-foreground">Client</span>
          <select value={clientId} onChange={(e) => setClientId(e.target.value)} className={fieldClass}>
            <option value="">Pick the client…</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-muted-foreground">What to change (one line)</span>
          <input value={summary} onChange={(e) => setSummary(e.target.value)} placeholder="Add gutter cleaning to the services list" className={fieldClass} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-[12px] text-muted-foreground">Details (exact wording, numbers, which photo)</span>
          <textarea value={details} onChange={(e) => setDetails(e.target.value)} rows={4} className={fieldClass} />
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">Page</span>
            <input value={page} onChange={(e) => setPage(e.target.value)} placeholder="Home, About, Services…" className={fieldClass} />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">Their words (optional)</span>
            <input value={quote} onChange={(e) => setQuote(e.target.value)} className={fieldClass} />
          </label>
        </div>
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] text-foreground">{error}</p>}
      </div>
      <div className="flex items-center gap-2 border-t border-border px-5 py-3">
        <button type="button" disabled={busy || !clientId || !summary.trim()} onClick={() => void add()} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-foreground px-4 text-[13px] font-medium text-background hover:opacity-90 disabled:opacity-50">
          {busy && <Loader2 className="h-4 w-4 animate-spin" />} Add to To do
        </button>
      </div>
    </Overlay>
  )
}
