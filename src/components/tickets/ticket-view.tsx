'use client'

import Link from 'next/link'
import { useState, type CSSProperties, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Check, Loader2, Lock, RotateCcw, Send } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PhotoField, usePhotoPicker } from '@/components/genisys-os/photo-field'
import { sendMessage, useSendKey } from '@/components/support/send'
import { CATEGORIES, categoryLabel, CLIENT_STATUS, MAX_BODY, TEAM_MOVES, waited, type Category, type TeamMove } from '@/lib/support/plan'
import type { TeamMessage, TeamTicket } from '@/lib/support/tickets'
import { StatusTag, TICKETS_KEY } from './tickets-list'

/**
 * One ticket on the Hub: the conversation, the box to answer in (or to leave a note only staff see), and
 * who it is. What a reply leaves the ticket as, and where it goes, are in sight before Send is pressed.
 */

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const pretty = (ten: string) => `(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`
const PICKER = { '--hl-text': 'var(--foreground)', '--hl-input-bg': 'var(--card)', '--hl-input-border': 'var(--border)', '--hl-input-text': 'var(--foreground)', '--hl-c': 'var(--primary)' } as CSSProperties
const button = 'inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3.5 text-[13px] font-medium transition disabled:opacity-50'
const quiet = cn(button, 'border border-border bg-card text-foreground hover:bg-muted')
const control = 'h-9 w-full min-w-0 rounded-lg border border-border bg-card px-2.5 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-60'

export function TicketView({ initial }: { initial: TeamTicket }) {
  const qc = useQueryClient()
  const url = `/api/tickets/${initial.number}`
  const key = ['tickets', initial.number]
  const q = useQuery<TeamTicket>({
    queryKey: key,
    queryFn: async () => {
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    },
    initialData: initial,
    refetchInterval: 20_000,
  })
  const t = q.data
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [round, setRound] = useState(0)

  /** The ticket as the Hub now has it, and the list and the menu's count after it. */
  const took = (fresh: TeamTicket) => {
    qc.setQueryData(key, fresh)
    void qc.invalidateQueries({ queryKey: TICKETS_KEY, exact: true })
    void qc.invalidateQueries({ queryKey: ['tickets-waiting'] })
  }
  async function change(body: { move?: TeamMove; assignedTo?: string | null; category?: Category; card?: true }) {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(url, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const data = (await res.json().catch(() => ({}))) as TeamTicket & { error?: string }
      if (!res.ok) throw new Error(data.error || `It didn’t save (${res.status}). Try again.`)
      took(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    setBusy(false)
  }

  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-5">
      <div className="flex flex-col gap-3">
        <Link href="/tickets" className="inline-flex w-fit items-center gap-1.5 text-[13px] text-muted-foreground transition hover:text-foreground">
          <ArrowLeft className="h-4 w-4" /> Tickets
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="text-[22px] font-semibold tracking-tight text-foreground wrap-anywhere">{t.business}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted-foreground">
              <span>Ticket #{t.number}</span>
              <span>{categoryLabel(t.category)}</span>
              <StatusTag status={t.status} className="text-foreground" />
              {t.waitingSince && t.status !== 'done' && <span suppressHydrationWarning>waiting {waited(t.waitingSince)}</span>}
            </p>
          </div>
          {t.status === 'done' ? (
            <button type="button" disabled={busy} onClick={() => void change({ move: 'working' })} className={quiet}>
              <RotateCcw className="h-4 w-4" /> Open it again
            </button>
          ) : (
            <button type="button" disabled={busy} onClick={() => void change({ move: 'done' })} className={quiet} title="Nothing is sent to the client">
              <Check className="h-4 w-4" /> Mark done
            </button>
          )}
        </div>
        {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] text-foreground">{error}</p>}
      </div>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="flex min-w-0 flex-col gap-5">
          <ol className="flex flex-col divide-y divide-border-soft border-y border-border">
            {t.messages.map((m) => (
              <Message key={m.id} m={m} />
            ))}
          </ol>
          <Answer
            key={round}
            t={t}
            url={url}
            onSent={(fresh) => {
              took(fresh)
              setRound((n) => n + 1)
            }}
          />
        </div>
        <Details t={t} busy={busy} change={change} />
      </div>
    </div>
  )
}

function Message({ m }: { m: TeamMessage }) {
  return (
    <li className={cn('flex flex-col gap-2 py-4', m.side === 'note' && 'bg-amber-500/[0.07] px-3')}>
      <p className="flex flex-wrap items-baseline gap-x-2 text-[12.5px] text-muted-foreground">
        <span className="font-medium text-foreground">{m.author}</span>
        {m.side === 'team' && <span>answered</span>}
        {m.side === 'note' && (
          <span className="inline-flex items-center gap-1">
            <Lock className="h-3 w-3" /> private note
          </span>
        )}
        <span suppressHydrationWarning>{when(m.at)}</span>
      </p>
      {m.body && <p className="whitespace-pre-wrap text-[13.5px] leading-relaxed text-foreground wrap-anywhere">{m.body}</p>}
      {m.photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {m.photos.map((id, i) => (
            <a key={id} href={`/api/tickets/photos/${id}`} target="_blank" rel="noopener noreferrer" aria-label={`Open photo ${i + 1}`} className="block overflow-hidden rounded-lg border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element -- behind the sign-in, so not Next's image optimizer */}
              <img src={`/api/tickets/photos/${id}`} alt={`Photo ${i + 1}`} loading="lazy" className="h-24 w-24 object-cover" />
            </a>
          ))}
        </div>
      )}
      {m.side === 'team' && (m.emailState || m.textState) && <p className="text-[12px] text-muted-foreground">{[m.emailState, m.textState].filter(Boolean).join('. ')}.</p>}
    </li>
  )
}

const AFTER: Record<TeamMove, string> = { working: 'We’re still working on it', need_reply: 'We need their reply', done: 'It’s done' }

function Answer({ t, url, onSent }: { t: TeamTicket; url: string; onSent: (fresh: TeamTicket) => void }) {
  const [kind, setKind] = useState<'reply' | 'note'>('reply')
  const [body, setBody] = useState('')
  const [move, setMove] = useState<TeamMove | null>(null)
  const [notify, setNotify] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keyFor = useSendKey()
  const picker = usePhotoPicker()
  const note = kind === 'note'
  const where = [t.to.email, t.to.phone && !t.to.locked ? pretty(t.to.phone) : null].filter(Boolean)

  async function send() {
    if (busy || (!note && !move)) return
    setBusy(true)
    setError(null)
    try {
      onSent(await sendMessage<TeamTicket>(url, { kind, body, requestKey: keyFor(body, picker.photos), ...(note ? {} : { move: move!, notify: notify ? 'yes' : 'no' }) }, picker.photos))
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <form
      className="flex flex-col gap-3.5"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <div role="group" aria-label="What to write" className="flex w-fit items-center gap-1 rounded-lg border border-border bg-card p-0.5">
        {([['reply', 'Reply to them'], ['note', 'Private note']] as const).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={kind === k} disabled={busy} onClick={() => setKind(k)} className={cn('h-8 rounded-md px-3 text-[13px] font-medium transition', kind === k ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}>
            {label}
          </button>
        ))}
      </div>
      <textarea
        value={body}
        onChange={(e) => setBody(e.target.value)}
        rows={6}
        maxLength={MAX_BODY}
        disabled={busy}
        aria-label={note ? 'Private note' : 'Your reply'}
        placeholder={note ? 'Only staff see this.' : `Write to ${t.to.firstName || t.business}`}
        className={cn('w-full rounded-lg border border-border bg-card px-3 py-2.5 text-[16px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 sm:text-[13.5px]', note && 'border-amber-500/40')}
      />
      <div style={PICKER}>
        <PhotoField picker={picker} settings={{}} disabled={busy} />
      </div>
      {!note && (
        <>
          <fieldset className="flex flex-col gap-2" disabled={busy}>
            <legend className="mb-1.5 text-[13px] font-medium text-foreground">After this reply</legend>
            <div className="flex flex-wrap gap-2">
              {TEAM_MOVES.map((m) => (
                <label key={m} className={cn('inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-[13px] transition', move === m ? 'border-foreground/60 bg-muted text-foreground' : 'border-border bg-card text-foreground/80 hover:bg-muted')}>
                  <input type="radio" name="after" checked={move === m} onChange={() => setMove(m)} className="accent-current" />
                  {AFTER[m]}
                </label>
              ))}
            </div>
            {move && <p className="text-[12px] text-muted-foreground">They’ll see “{CLIENT_STATUS[move]}” on the ticket.</p>}
          </fieldset>
          <label className="flex items-start gap-2.5 text-[13px] text-foreground">
            <input type="checkbox" checked={notify} disabled={busy} onChange={(e) => setNotify(e.target.checked)} className="mt-0.5 h-4 w-4" />
            <span>
              Email and text them that we answered
              <span className="block text-[12px] text-muted-foreground wrap-anywhere">
                {where.length ? `Goes to ${t.to.name ? `${t.to.name}, ` : ''}${where.join(' and ')}. At night the text waits until 8 AM their time.` : 'There’s no email or phone for them, so they’ll only see it in Genisys OS.'}
                {t.to.locked && ' This client is churned and can’t sign in, so no text goes.'}
              </span>
            </span>
          </label>
        </>
      )}
      {error && <p className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] text-foreground">{error}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={busy || picker.adding || (!body.trim() && !picker.photos.length) || (!note && !move)} className={cn(button, 'bg-foreground px-4 text-background hover:opacity-90')}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : note ? <Lock className="h-4 w-4" /> : <Send className="h-4 w-4" />}
          {busy ? (note ? 'Saving…' : 'Sending…') : note ? 'Save note' : 'Send reply'}
        </button>
        {!note && !move && !!body.trim() && <span className="text-[12px] text-muted-foreground">Pick what happens after this reply first.</span>}
      </div>
    </form>
  )
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1">
      <dt className="text-[12px] text-muted-foreground">{label}</dt>
      <dd className="text-[13px] text-foreground wrap-anywhere">{children}</dd>
    </div>
  )
}

function Details({ t, busy, change }: { t: TeamTicket; busy: boolean; change: (body: { assignedTo?: string | null; category?: Category; card?: true }) => Promise<void> }) {
  const link = 'text-foreground underline decoration-border underline-offset-4 transition hover:decoration-foreground'
  const site = t.siteUrl?.trim()
  const card = t.card
  return (
    <aside className="flex min-w-0 flex-col gap-5 lg:border-l lg:border-border lg:pl-6">
      <dl className="flex flex-col gap-4">
        <Line label="Handled by">
          <select value={t.assignedTo ?? ''} disabled={busy} onChange={(e) => void change({ assignedTo: e.target.value || null })} aria-label="Handled by" className={control}>
            <option value="">Nobody yet</option>
            {t.assignedTo && !t.people.some((p) => p.email === t.assignedTo) && <option value={t.assignedTo}>{t.assignedTo}</option>}
            {t.people.map((p) => (
              <option key={p.email} value={p.email}>
                {p.name}
              </option>
            ))}
          </select>
        </Line>
        <Line label="Category">
          <select value={t.category} disabled={busy} onChange={(e) => void change({ category: e.target.value as Category })} aria-label="Category" className={control}>
            {CATEGORIES.map((c) => (
              <option key={c.key} value={c.key}>
                {c.label}
              </option>
            ))}
          </select>
        </Line>
        {(card || t.category === 'site') && (
          <Line label="Changes Board">
            {card ? (
              <Link href={`/sites/changes?ticket=${card.id}`} className={link}>
                #{card.number}, {card.label}
              </Link>
            ) : (
              'Not on it'
            )}
            {(!card || card.closed) && (
              <button type="button" disabled={busy} onClick={() => void change({ card: true })} className={cn(quiet, 'mt-2 w-full')} title="A new card with their latest message">
                Add their latest message
              </button>
            )}
          </Line>
        )}
        <Line label="Sent by">
          {t.openedBy}
          <span className="block text-[12px] text-muted-foreground" suppressHydrationWarning>
            {when(t.createdAt)}
          </span>
        </Line>
        {(t.to.phone || t.to.email) && (
          <Line label="Reach them">
            {t.to.phone && (
              <a href={`tel:+1${t.to.phone}`} className={cn(link, 'block w-fit')}>
                {pretty(t.to.phone)}
              </a>
            )}
            {t.to.email && (
              <a href={`mailto:${t.to.email}`} className={cn(link, 'mt-1 block w-fit max-w-full')}>
                {t.to.email}
              </a>
            )}
          </Line>
        )}
        <Line label="Open">
          <span className="flex flex-col items-start gap-1">
            {t.clientId && (
              <Link href={`/clients?focus=${t.clientId}`} className={link}>
                Client page
              </Link>
            )}
            {t.accountId && t.accountOpen && (
              <Link href={`/genisys-os/${t.accountId}/dashboard`} className={link}>
                Their Genisys OS
              </Link>
            )}
            {site && (
              <a href={/^https?:\/\//i.test(site) ? site : `https://${site}`} target="_blank" rel="noopener noreferrer" className={link}>
                Their website
              </a>
            )}
          </span>
        </Line>
        {t.others.length > 0 && (
          <Line label="Their other tickets">
            <span className="flex flex-col gap-2">
              {t.others.map((o) => (
                <Link key={o.number} href={`/tickets/${o.number}`} className="block transition hover:opacity-80">
                  <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
                    #{o.number} <StatusTag status={o.status} />
                  </span>
                  <span className="block truncate">{o.snippet}</span>
                </Link>
              ))}
            </span>
          </Line>
        )}
      </dl>
    </aside>
  )
}
