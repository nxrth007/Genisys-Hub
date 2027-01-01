'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, ArrowRight, ChevronRight, Info, LifeBuoy, MessageSquareMore, PanelsTopLeft, CircleHelp, Plus, Send } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CATEGORIES, CLIENT_STATUS, categoryLabel, MAX_BODY, type Category, type Status } from '@/lib/support/plan'
import type { ClientTicket, ClientTicketRow } from '@/lib/support/tickets'
import { sendMessage, useSendKey } from '@/components/support/send'
import { PhotoField, usePhotoPicker } from './photo-field'
import { RequestPhotos } from './request-photos'
import { Badge, Button, Card, Empty, ErrorNote, fmtDateTime, hlFetch, PageHeader, Spinner, Textarea, timeAgo } from './ui'
import { useHlViewer } from './viewer'

/**
 * Support (Alex, 2026-12-31): a client's questions and requests to Genisys. They pick what it's about, then
 * write; their tickets, our answers and where each one stands are all here. Genisys answers on the Hub's
 * Tickets page.
 */

const COLOR: Record<Status, 'gray' | 'blue' | 'green' | 'amber'> = { new: 'gray', working: 'blue', need_reply: 'amber', done: 'green' }
const ICON: Record<Category, typeof CircleHelp> = { crm: CircleHelp, site: PanelsTopLeft, other: MessageSquareMore }
/** The photo picker in this app's own colours (it's built for forms on clients' websites). */
const PICKER = { '--hl-text': 'var(--foreground)', '--hl-input-bg': '#070707', '--hl-input-border': 'rgb(255 255 255 / 0.18)', '--hl-input-text': 'var(--foreground)', '--hl-c': 'var(--foreground)' } as CSSProperties

const listKey = (accountId: string) => ['hl', 'support', accountId] as const
const ticketKey = (accountId: string, number: number) => ['hl', 'support', accountId, number] as const

export function SupportPage({ accountId }: { accountId: string }) {
  const sp = useSearchParams()
  const number = /^\d+$/.test(sp.get('ticket') ?? '') ? Number(sp.get('ticket')) : null
  const starting = sp.get('new')
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-4 sm:px-6 sm:py-6">
      {number ? <Ticket key={number} accountId={accountId} number={number} /> : starting ? <NewTicket accountId={accountId} /> : <List accountId={accountId} />}
    </div>
  )
}

function StaffNote({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-[12.5px] text-muted-foreground">
      <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
      <span>{children}</span>
    </p>
  )
}

function Back({ accountId }: { accountId: string }) {
  return (
    <Link href={`/genisys-os/${accountId}/support`} className="inline-flex h-9 w-fit items-center gap-1.5 text-[13px] text-muted-foreground transition hover:text-foreground">
      <ArrowLeft className="h-4 w-4" /> All tickets
    </Link>
  )
}

function List({ accountId }: { accountId: string }) {
  const viewer = useHlViewer()
  const base = `/genisys-os/${accountId}/support`
  const q = useQuery({ queryKey: listKey(accountId), queryFn: () => hlFetch<{ tickets: ClientTicketRow[] }>(`/api/hl/accounts/${accountId}/support`), refetchInterval: 60_000 })
  const tickets = q.data?.tickets ?? []
  const start = (
    <Link href={`${base}?new=1`} className="gos-btn gos-btn-primary inline-flex h-10 items-center justify-center gap-2 whitespace-nowrap rounded-md px-4 text-[13.5px] font-medium">
      <Plus className="h-4 w-4" /> New ticket
    </Link>
  )
  return (
    <>
      <PageHeader title="Support" description="Ask the Genisys team a question, or ask for a change to your website. We answer right here, and email and text you when we do." actions={start} />
      {viewer.admin && <StaffNote>This is your client’s Support page. Answer their tickets on the Hub’s Tickets page; a ticket you send from here is added for them.</StaffNote>}
      <ErrorNote error={q.error} />
      {q.isLoading ? (
        <div className="grid place-items-center py-16">
          <Spinner />
        </div>
      ) : tickets.length ? (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-border">
            {tickets.map((t) => (
              <li key={t.number}>
                <Link href={`${base}?ticket=${t.number}`} className="flex items-center gap-3 px-4 py-3.5 transition hover:bg-foreground/[0.04]">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-[12px] text-muted-foreground">
                      {t.unread && <i className="gos-pip rounded-full text-foreground" title="New answer" aria-label="New answer" />}
                      <span className="truncate">
                        #{t.number} · {categoryLabel(t.category)}
                      </span>
                    </span>
                    <span className={cn('mt-0.5 block truncate text-[14px] text-foreground', t.unread ? 'font-semibold' : 'font-medium')}>{t.snippet}</span>
                    <span className="mt-1 flex items-center gap-2 text-[12px] text-muted-foreground">
                      <Badge color={COLOR[t.status]}>{CLIENT_STATUS[t.status]}</Badge>
                      {timeAgo(t.updatedAt)}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      ) : (
        !q.error && (
          <Card>
            <Empty icon={<LifeBuoy className="h-5 w-5" />} title="No tickets yet">
              Send one whenever you’re stuck or want something changed. You’ll see our answer here.
            </Empty>
          </Card>
        )
      )}
    </>
  )
}

/** Pick what it's about, then write. */
function NewTicket({ accountId }: { accountId: string }) {
  const viewer = useHlViewer()
  const router = useRouter()
  const qc = useQueryClient()
  const sp = useSearchParams()
  const asked = CATEGORIES.find((c) => c.key === sp.get('new'))?.key ?? null
  const [category, setCategory] = useState<Category | null>(asked)
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keyFor = useSendKey()
  const picker = usePhotoPicker()
  const box = useRef<HTMLTextAreaElement>(null)
  const chosen = CATEGORIES.find((c) => c.key === category)
  useEffect(() => {
    if (category) box.current?.focus({ preventScroll: true })
  }, [category])

  async function send() {
    if (!category || busy) return
    setBusy(true)
    setError(null)
    try {
      const { number } = await sendMessage<{ number: number }>(`/api/hl/accounts/${accountId}/support`, { category, body, requestKey: keyFor(body, picker.photos) }, picker.photos)
      void qc.invalidateQueries({ queryKey: listKey(accountId) })
      router.replace(`/genisys-os/${accountId}/support?ticket=${number}`)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }

  return (
    <>
      <Back accountId={accountId} />
      <PageHeader title="New ticket" description="What is it about?" />
      {viewer.admin && <StaffNote>You’re signed in as Genisys: this adds a ticket for your client, and our answer goes to them by email and text.</StaffNote>}
      <div role="radiogroup" aria-label="What is it about?" className="grid gap-2.5 sm:grid-cols-3">
        {CATEGORIES.map((c) => {
          const Icon = ICON[c.key]
          const on = category === c.key
          return (
            <button
              key={c.key}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={busy}
              onClick={() => setCategory(c.key)}
              className={cn('gos-slab flex items-start gap-3 rounded-xl border p-4 text-left transition sm:flex-col sm:gap-2.5', on ? 'border-foreground' : 'border-border hover:border-foreground/40')}
            >
              <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', on ? 'text-foreground' : 'text-muted-foreground')} strokeWidth={1.75} />
              <span className="min-w-0">
                <span className="block text-[14px] font-semibold text-foreground">{c.label}</span>
                <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground">{c.hint}</span>
              </span>
            </button>
          )
        })}
      </div>
      {chosen && (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <label className="flex flex-col gap-1.5">
            <span className="text-[13px] font-medium text-foreground/85">{chosen.ask}</span>
            {/* 16px on a phone, or iOS zooms the page in. */}
            <Textarea ref={box} value={body} onChange={(e) => setBody(e.target.value)} rows={7} maxLength={MAX_BODY} disabled={busy} placeholder="Type your message" className="text-[16px] sm:text-[14px]" />
          </label>
          <div style={PICKER}>
            <PhotoField picker={picker} settings={{}} disabled={busy} />
          </div>
          <ErrorNote error={error} />
          <Button type="submit" variant="primary" loading={busy} disabled={!body.trim() || picker.adding} icon={<Send className="h-4 w-4" />} className="h-11 w-full sm:h-10 sm:w-fit sm:px-6">
            {busy ? 'Sending…' : 'Send to Genisys'}
          </Button>
        </form>
      )}
    </>
  )
}

function Ticket({ accountId, number }: { accountId: string; number: number }) {
  const viewer = useHlViewer()
  const qc = useQueryClient()
  const url = `/api/hl/accounts/${accountId}/support/${number}`
  const q = useQuery({ queryKey: ticketKey(accountId, number), queryFn: () => hlFetch<ClientTicket>(url), refetchInterval: 20_000 })
  const t = q.data
  // A fresh reply box after each one they send; our answer landing meanwhile leaves what they're typing alone.
  const [round, setRound] = useState(0)
  // Opening it is reading it: the menu's count goes down without waiting for its next look.
  useEffect(() => {
    if (t?.unread) void qc.invalidateQueries({ queryKey: ['hl', 'accounts'] })
  }, [t?.unread, qc])
  if (!t) {
    return (
      <>
        <Back accountId={accountId} />
        {q.error ? (
          <ErrorNote error={q.error} />
        ) : (
          <div className="grid place-items-center py-16">
            <Spinner />
          </div>
        )}
      </>
    )
  }
  return (
    <>
      <Back accountId={accountId} />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-[19px] font-semibold tracking-tight text-foreground">{categoryLabel(t.category)}</h1>
        <Badge color={COLOR[t.status]}>{CLIENT_STATUS[t.status]}</Badge>
        <span className="text-[12.5px] text-muted-foreground">
          Ticket #{t.number}, sent {fmtDateTime(t.createdAt)}
        </span>
      </div>
      <ol className="flex flex-col gap-3">
        {t.messages.map((m) => (
          <li key={m.id} className={cn('flex flex-col gap-1.5', m.mine ? 'items-end' : 'items-start')}>
            <div className={cn('max-w-[92%] rounded-xl border px-3.5 py-2.5 sm:max-w-[80%]', m.mine ? 'border-border bg-foreground/[0.07]' : 'gos-slab border-foreground/25')}>
              {m.body && <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-foreground wrap-anywhere">{m.body}</p>}
              <RequestPhotos accountId={accountId} ids={m.photos} from="support/photos" className={cn(m.body && 'mt-2.5')} />
            </div>
            <p className="px-1 text-[11.5px] text-muted-foreground">
              {m.author} · {fmtDateTime(m.at)}
            </p>
          </li>
        ))}
      </ol>
      {viewer.admin ? (
        <StaffNote>
          You’re signed in as Genisys.{' '}
          <Link href={`/tickets/${t.number}`} className="inline-flex items-center gap-1 text-foreground underline-offset-2 hover:underline">
            Answer it on the Hub’s Tickets page <ArrowRight className="h-3 w-3" />
          </Link>
        </StaffNote>
      ) : (
        <Reply key={round} accountId={accountId} url={url} ticket={t} onSent={() => setRound((n) => n + 1)} />
      )}
    </>
  )
}

function Reply({ accountId, url, ticket, onSent }: { accountId: string; url: string; ticket: ClientTicket; onSent: () => void }) {
  const qc = useQueryClient()
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const keyFor = useSendKey()
  const picker = usePhotoPicker()
  async function send() {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const fresh = await sendMessage<ClientTicket>(url, { body, requestKey: keyFor(body, picker.photos) }, picker.photos)
      qc.setQueryData(ticketKey(accountId, ticket.number), fresh)
      void qc.invalidateQueries({ queryKey: listKey(accountId), exact: true })
      onSent()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(false)
    }
  }
  return (
    <form
      className="flex flex-col gap-3 border-t border-border pt-4"
      onSubmit={(e) => {
        e.preventDefault()
        void send()
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-[13px] font-medium text-foreground/85">{ticket.status === 'done' ? 'Need something else on this? Write back and it opens again.' : 'Write back'}</span>
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} rows={4} maxLength={MAX_BODY} disabled={busy} placeholder="Type your reply" className="text-[16px] sm:text-[14px]" />
      </label>
      <div style={PICKER}>
        <PhotoField picker={picker} settings={{}} disabled={busy} />
      </div>
      <ErrorNote error={error} />
      <Button type="submit" variant="primary" loading={busy} disabled={(!body.trim() && !picker.photos.length) || picker.adding} icon={<Send className="h-4 w-4" />} className="h-11 w-full sm:h-10 sm:w-fit sm:px-6">
        {busy ? 'Sending…' : 'Send reply'}
      </Button>
    </form>
  )
}
