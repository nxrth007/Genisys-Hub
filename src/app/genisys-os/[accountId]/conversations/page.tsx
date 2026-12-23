'use client'

import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, FileText, Info, Mail, MessagesSquare, Phone, PhoneIncoming, PhoneMissed, Search, Send, Star, StickyNote, TriangleAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import { prettyPhone } from '@/lib/hl/merge'
import { contactLabel, useAccount, useEmailSetup } from '@/components/genisys-os/bits'
import { ContactPanel, type ContactDetail } from '@/components/genisys-os/contact-panel'
import { RequestPhotos, photoIds } from '@/components/genisys-os/request-photos'
import { Avatar, Button, Empty, ErrorNote, Input, Modal, Spinner, Textarea, fmtDateTime, hlFetch, timeAgo } from '@/components/genisys-os/ui'
import { NotYet, RecordsTable, rv, useSectionTab } from '@/components/genisys-os/section'
import { useHlViewer } from '@/components/genisys-os/viewer'
import { useTouchScreen } from '@/components/genisys-os/phone-app'

/** Below 1024px the list and a conversation take turns on the screen (a phone, or a narrow window). */
const oneAtATime = () => window.matchMedia('(max-width: 1023px)').matches

type Conversation = {
  id: string
  firstName: string | null
  lastName: string | null
  phone: string | null
  email: string | null
  lastMessage: string | null
  lastMessageAt: string | null
  unread: number
  dnd: boolean
  starred: boolean
  source: string | null
}

type Filter = 'unread' | 'recents' | 'starred' | 'all'
const FILTERS: { key: Filter; label: string }[] = [
  { key: 'unread', label: 'Unread' },
  { key: 'recents', label: 'Recents' },
  { key: 'starred', label: 'Starred' },
  { key: 'all', label: 'All' },
]

export default function ConversationsPage() {
  return (
    <Suspense fallback={<div className="flex justify-center py-24"><Spinner /></div>}>
      <ConversationsSection />
    </Suspense>
  )
}

function ConversationsSection() {
  const { accountId } = useParams<{ accountId: string }>()
  const tab = useSectionTab('conversations')
  if (tab === 'snippets')
    return (
      <RecordsTable
        accountId={accountId}
        kind="snippet"
        title="Snippets"
        emptyText="Saved replies from GoHighLevel show up here after the import."
        columns={[
          { label: 'Name', render: (r) => <span className="font-medium text-foreground">{r.name}</span> },
          { label: 'Type', render: (r) => <span className="eyebrow text-muted-foreground">{rv(r, 'type') || 'sms'}</span> },
          { label: 'Message', render: (r) => <span className="line-clamp-2 max-w-xl text-muted-foreground">{rv(r, 'template.body', 'template.text', 'body')}</span> },
        ]}
      />
    )
  if (tab === 'trigger-links')
    return (
      <RecordsTable
        accountId={accountId}
        kind="trigger_link"
        title="Trigger Links"
        emptyText="Trigger links from GoHighLevel show up here after the import."
        columns={[
          { label: 'Name', render: (r) => <span className="font-medium text-foreground">{r.name}</span> },
          { label: 'Redirects to', render: (r) => <span className="break-all text-muted-foreground">{rv(r, 'redirectTo')}</span> },
          { label: 'Key', render: (r) => <span className="font-mono text-[12px] text-muted-foreground">{rv(r, 'fieldKey')}</span> },
        ]}
      />
    )
  if (tab === 'manual-actions')
    return <NotYet title="Manual Actions" what="In GoHighLevel, workflows can queue calls and texts for a person to send one by one. Genisys OS workflows send on their own, so there is no queue yet." />
  return <Conversations />
}

function Conversations() {
  const { accountId } = useParams<{ accountId: string }>()
  const sp = useSearchParams()
  const router = useRouter()
  const qc = useQueryClient()
  const [filter, setFilter] = useState<Filter>((FILTERS.find((f) => f.key === sp.get('filter'))?.key ?? 'recents') as Filter)
  const [q, setQ] = useState('')
  const selected = sp.get('contact')

  const list = useQuery<{ conversations: Conversation[] }>({
    queryKey: ['hl', 'conversations', accountId, filter, q],
    queryFn: () => hlFetch(`/api/hl/accounts/${accountId}/conversations?filter=${filter}&q=${encodeURIComponent(q)}`),
    refetchInterval: 15_000,
  })
  const detail = useQuery<ContactDetail>({
    queryKey: ['hl', 'contact', accountId, selected],
    queryFn: () => hlFetch(`/api/hl/accounts/${accountId}/contacts/${selected}`),
    enabled: !!selected,
    refetchInterval: 10_000,
  })

  // On a phone opening one is a step forward, so the phone's own back gesture returns to the list.
  const pushed = useRef(false)
  const open = (id: string) => {
    const url = `/genisys-os/${accountId}/conversations?contact=${id}&filter=${filter}`
    pushed.current = oneAtATime()
    if (pushed.current) router.push(url)
    else router.replace(url)
  }
  const backToList = () => {
    if (pushed.current) {
      pushed.current = false
      router.back()
    } else router.replace(`/genisys-os/${accountId}/conversations?filter=${filter}`)
  }
  // The contact card (consent, tags, pipeline): beside the thread on a wide screen, a sheet from the thread's header otherwise.
  const [info, setInfo] = useState(false)

  // Opening a conversation marks it read.
  const unread = detail.data?.contact.unread ?? 0
  useEffect(() => {
    if (!selected || !unread) return
    void hlFetch(`/api/hl/accounts/${accountId}/contacts/${selected}`, { method: 'PATCH', json: { read: true } }).then(() => {
      qc.invalidateQueries({ queryKey: ['hl', 'conversations', accountId] })
      qc.invalidateQueries({ queryKey: ['hl', 'accounts'] })
    })
  }, [selected, unread, accountId, qc])

  return (
    <div className="flex h-full min-h-0">
      <section className={cn('w-full shrink-0 flex-col border-border bg-card lg:flex lg:w-[340px] lg:border-r', selected ? 'hidden' : 'flex')}>
        <div className="border-b border-border px-4 pb-3 pt-4">
          <div className="flex gap-1 border-b border-border">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                className={cn('-mb-px flex-1 border-b-2 pb-2 text-[12.5px] font-medium transition', filter === f.key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}
              >
                {f.label}
              </button>
            ))}
          </div>
          <label className="mt-3 flex h-9 items-center gap-2 gos-field rounded-md px-3 text-muted-foreground/70">
            <Search className="h-4 w-4" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, phone, email" className="w-full bg-transparent text-[13px] text-foreground outline-none" />
          </label>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {list.isLoading ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : !list.data?.conversations.length ? (
            <p className="px-5 py-10 text-center text-[13px] text-muted-foreground">{filter === 'unread' ? 'All caught up.' : filter === 'starred' ? 'Star a conversation to keep it here.' : 'No conversations yet. Texts, calls and form leads show up here.'}</p>
          ) : (
            list.data.conversations.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => open(c.id)}
                className={cn('flex w-full items-start gap-3 border-b border-border-soft px-4 py-3 text-left transition hover:bg-muted/50', selected === c.id && 'gos-row-on')}
              >
                <Avatar name={contactLabel(c)} size={38} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={cn('truncate text-[14px] text-foreground', c.unread ? 'font-bold' : 'font-medium')}>{contactLabel(c)}</span>
                    <span className="shrink-0 text-[11.5px] text-muted-foreground/70">{timeAgo(c.lastMessageAt)}</span>
                  </span>
                  <span className={cn('mt-0.5 block truncate text-[13px]', c.unread ? 'font-medium text-foreground/90' : 'text-muted-foreground')}>{(c.lastMessage ?? '').replace(/\s+/g, ' ')}</span>
                </span>
                {c.starred && <Star className="mt-1 h-3.5 w-3.5 shrink-0 fill-current text-foreground/80" />}
                {!!c.unread && <span className="gos-pip mt-1.5 h-2 w-2 text-foreground shadow-[0_0_10px_rgb(255_255_255/0.6)]" />}
              </button>
            ))
          )}
        </div>
      </section>

      <section className={cn('min-w-0 flex-1 flex-col bg-surface-muted lg:flex', selected ? 'flex' : 'hidden')}>
        {!selected ? (
          <Empty icon={<MessagesSquare className="h-5 w-5" />} title="Pick a conversation">
            Every text, call and website lead for this sub-account lands here.
          </Empty>
        ) : detail.isLoading ? (
          <div className="flex justify-center py-24">
            <Spinner />
          </div>
        ) : !detail.data ? (
          <div className="flex flex-col items-start gap-3 p-4 sm:p-6">
            <button type="button" onClick={backToList} className="flex items-center gap-1.5 text-[13px] font-medium text-primary lg:hidden">
              <ArrowLeft className="h-4 w-4" /> Conversations
            </button>
            <ErrorNote error={detail.error} />
          </div>
        ) : (
          <Thread accountId={accountId} detail={detail.data} onBack={backToList} onInfo={() => setInfo(true)} />
        )}
      </section>

      {selected && detail.data && (
        <aside className="hidden w-[300px] shrink-0 overflow-y-auto border-l border-border bg-card xl:block">
          <ContactPanel key={detail.data.contact.id} accountId={accountId} detail={detail.data} onDeleted={() => router.replace(`/genisys-os/${accountId}/conversations`)} />
        </aside>
      )}
      {info && selected && detail.data && (
        <Modal open onClose={() => setInfo(false)} title="Contact details" width="max-w-md">
          <div className="-mx-5 -my-4">
            <ContactPanel
              key={detail.data.contact.id}
              accountId={accountId}
              detail={detail.data}
              onDeleted={() => {
                setInfo(false)
                router.replace(`/genisys-os/${accountId}/conversations`)
              }}
            />
          </div>
        </Modal>
      )}
    </div>
  )
}

function Thread({ accountId, detail, onBack, onInfo }: { accountId: string; detail: ContactDetail; onBack: () => void; onInfo: () => void }) {
  const qc = useQueryClient()
  const account = useAccount(accountId)
  const c = detail.contact
  const [mode, setMode] = useState<'sms' | 'email' | 'note'>('sms')
  const [text, setText] = useState('')
  const [subject, setSubject] = useState('')
  // Email: whether the sub-account can send it (Settings → Email Services).
  // Read up front: the Email tab only shows once the sub-account can send it.
  const email = useEmailSetup(accountId)
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [detail.messages.length])

  const send = useMutation({
    mutationFn: () => hlFetch<{ ok: boolean; detail: string }>(`/api/hl/accounts/${accountId}/contacts/${c.id}/messages`, { method: 'POST', json: { kind: mode, body: text, ...(mode === 'email' ? { subject } : {}) } }),
    onSuccess: () => {
      setText('')
      setSubject('')
      qc.invalidateQueries({ queryKey: ['hl', 'contact', accountId, c.id] })
      qc.invalidateQueries({ queryKey: ['hl', 'conversations', accountId] })
    },
    onError: () => qc.invalidateQueries({ queryKey: ['hl', 'contact', accountId, c.id] }),
  })

  const star = useMutation({
    mutationFn: (v: boolean) => hlFetch(`/api/hl/accounts/${accountId}/contacts/${c.id}`, { method: 'PATCH', json: { starred: v } }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['hl', 'contact', accountId, c.id] })
      qc.invalidateQueries({ queryKey: ['hl', 'conversations', accountId] })
    },
  })
  const number = account.data?.numbers[0] ?? null
  const setup = email.data?.setup ?? null
  const { admin } = useHlViewer()
  const warning = useMemo(() => {
    // Where to sort it out: Settings for Genisys; a sub-account's own login asks Genisys.
    const fix = (page: string) => (admin ? ` (Settings → ${page})` : ' Genisys sets this up.')
    if (mode === 'email') {
      if (!c.email) return 'This contact has no email address.'
      if (c.emailDnd) return `No more email to this contact: they ${c.emailDndReason ?? 'unsubscribed'}.`
      if (email.data && !setup) return `Email isn’t set up for this sub-account yet.${fix('Email Services')}`
      if (setup && setup.status !== 'active') return `Email is still being verified.${fix('Email Services')}`
      return null
    }
    if (mode !== 'sms') return null
    if (!c.phone) return 'This contact has no phone number.'
    if (c.dnd) return 'This contact texted STOP. Nothing goes out until they text START.'
    // Still loading: nothing is known to be missing yet.
    if (!account.data) return null
    if (!number) return `This sub-account has no phone number yet.${fix('Phone Numbers')}`
    // Any number, toll-free or local, can't text until approved (the server refuses it: textingReady in messages.ts).
    if (number.verificationStatus !== 'approved')
      return number.kind === 'toll_free' ? 'Texting isn’t approved yet: the number’s toll-free verification is still with Twilio.' : 'Texting isn’t approved yet: the number’s A2P registration isn’t finished.'
    if (!c.smsConsent) return 'No texting consent recorded. If they agreed, switch on “Agreed to texts” on the right.'
    return null
  }, [mode, c, account.data, number, email.data, setup, admin])
  // Every warning above is something the server refuses, so Send waits until it's sorted (a note always saves).
  const blocked = mode !== 'note' && (!!warning || (mode === 'sms' && !account.data))
  // Email shows once the sub-account can send it (Settings → Email Services); until then the tab would only say no.
  const emailLive = setup?.status === 'active'
  // On a touch screen Return makes a new line, as in any texting app; Send sends.
  const touch = useTouchScreen()

  return (
    <>
      <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-2 py-2 sm:gap-3 sm:px-5 sm:py-3">
        <button type="button" onClick={onBack} aria-label="Back to conversations" className="grid h-10 w-9 shrink-0 place-items-center rounded-md text-foreground/80 active:bg-muted lg:hidden">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
          <Avatar name={contactLabel(c)} size={36} />
          <div className="min-w-0">
            <p className="truncate text-[15px] font-semibold text-foreground">{contactLabel(c)}</p>
            <p className="truncate text-[12.5px] text-muted-foreground">{[c.phone && prettyPhone(c.phone), c.email].filter(Boolean).join(' · ')}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => star.mutate(!c.starred)}
          className="ml-auto grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border bg-surface text-muted-foreground hover:bg-muted"
          title={c.starred ? 'Unstar' : 'Star'}
          aria-label={c.starred ? 'Unstar' : 'Star'}
        >
          <Star className={cn('h-4 w-4', c.starred && 'fill-warning text-warning')} />
        </button>
        {c.phone && (
          <a
            href={`tel:${c.phone}`}
            aria-label={`Call ${contactLabel(c)}`}
            className="inline-flex h-9 shrink-0 items-center gap-2 gos-slab rounded-md border border-border px-2.5 text-[13px] font-semibold text-foreground/90 hover:bg-muted/50 sm:px-3"
          >
            <Phone className="h-4 w-4" /> <span className="hidden sm:inline">Call</span>
          </a>
        )}
        <button
          type="button"
          onClick={onInfo}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-border bg-surface text-muted-foreground hover:bg-muted xl:hidden"
          title="Contact details"
          aria-label="Contact details"
        >
          <Info className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-4 sm:px-6 sm:py-5">
        <div className="mx-auto flex max-w-3xl flex-col gap-3">
          {detail.messages.map((m) => (
            <MessageRow key={m.id} accountId={accountId} m={m} />
          ))}
          <div ref={bottom} />
        </div>
      </div>

      <div className="border-t border-border bg-card px-3 pb-[max(10px,env(safe-area-inset-bottom))] pt-2 sm:px-5 sm:pb-4 sm:pt-3">
        <div className="mx-auto max-w-3xl">
          <div className="mb-2 flex gap-4 text-[13px] font-semibold">
            <button type="button" onClick={() => setMode('sms')} className={cn('flex items-center gap-1.5 pb-1', mode === 'sms' ? 'border-b-2 border-primary text-primary' : 'text-muted-foreground')}>
              <Send className="h-3.5 w-3.5" /> SMS
            </button>
            {emailLive && (
              <button type="button" onClick={() => setMode('email')} className={cn('flex items-center gap-1.5 pb-1', mode === 'email' ? 'border-b-2 border-primary text-primary' : 'text-muted-foreground')}>
                <Mail className="h-3.5 w-3.5" /> Email
              </button>
            )}
            <button type="button" onClick={() => setMode('note')} className={cn('flex items-center gap-1.5 pb-1', mode === 'note' ? 'border-b-2 border-warning text-warning' : 'text-muted-foreground')}>
              <StickyNote className="h-3.5 w-3.5" /> Internal note
            </button>
          </div>
          {warning && (
            <p className="mb-2 flex items-start gap-2 gos-note px-3 py-2 text-[12.5px] text-warning">
              <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {warning}
            </p>
          )}
          {mode === 'email' && (
            <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Subject" className="mb-2" />
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (text.trim() && !blocked) send.mutate()
            }}
            className={cn('gos-field flex items-end gap-2 rounded-md p-2', mode === 'note' && 'border-l-2 border-l-warning')}
          >
            <Textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                // An email is written over several lines: Enter only sends texts and notes (and never on a touch screen's keyboard).
                if (!touch && mode !== 'email' && e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  if (text.trim() && !blocked) send.mutate()
                }
              }}
              rows={mode === 'email' ? 5 : 2}
              placeholder={
                mode === 'sms' ? (touch ? 'Text message' : 'Type a text message (Enter to send, Shift+Enter for a new line)') : mode === 'email' ? 'Write the email' : 'Write a note only your team sees'
              }
              className={cn('min-h-[44px] flex-1 resize-none border-0 bg-transparent shadow-none focus:ring-0', mode === 'email' ? 'max-h-72' : 'max-h-40')}
            />
            <Button type="submit" variant="primary" loading={send.isPending} disabled={!text.trim() || blocked}>
              {mode === 'note' ? 'Save note' : 'Send'}
            </Button>
          </form>
          <div className="mt-1.5 flex justify-between text-[11.5px] text-muted-foreground/70">
            <span>{mode === 'sms' && number ? `From ${prettyPhone(number.number)}` : mode === 'email' && setup ? `From ${setup.fromLocal}@${setup.rootDomain}${c.email ? ` to ${c.email}` : ''}` : ''}</span>
            {mode === 'sms' && <span>{text.length} characters · {Math.max(1, Math.ceil(text.length / 153))} segment(s)</span>}
          </div>
          {send.error && <ErrorNote error={send.error} />}
        </div>
      </div>
    </>
  )
}

function MessageRow({ accountId, m }: { accountId: string; m: ContactDetail['messages'][number] }) {
  if (m.channel === 'call') {
    const missed = m.status === 'missed'
    return (
      <div className="flex justify-center">
        <span className={cn('inline-flex items-center gap-2 rounded-md border border-border bg-foreground/[0.045] px-3 py-1.5 text-[12.5px] font-medium text-foreground/90')}>
          {missed ? <PhoneMissed className="h-3.5 w-3.5 text-destructive" /> : <PhoneIncoming className="h-3.5 w-3.5 text-success" />}
          {m.status === 'ringing' ? 'Incoming call' : m.body || (missed ? 'Missed call' : 'Call')}
          <span className="font-normal opacity-70">· {fmtDateTime(m.createdAt)}</span>
        </span>
      </div>
    )
  }
  if (m.channel === 'activity') {
    const [title, ...rest] = m.body.split('\n')
    return (
      <div className="gos-slab mx-auto w-full max-w-md rounded-md border border-border px-4 py-3">
        <p className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
          <FileText className="h-4 w-4" /> {title}
          <span className="ml-auto text-[11.5px] font-normal text-muted-foreground">{fmtDateTime(m.createdAt)}</span>
        </p>
        {rest.length > 0 && <p className="mt-1.5 whitespace-pre-wrap text-[13px] text-foreground/90">{rest.join('\n')}</p>}
        <RequestPhotos accountId={accountId} ids={photoIds(m.meta)} className="mt-2.5" />
      </div>
    )
  }
  if (m.channel === 'note') {
    return (
      <div className="gos-note ml-auto w-full max-w-md border-l-warning px-4 py-2.5">
        <p className="whitespace-pre-wrap text-[13.5px] text-foreground/90">{m.body}</p>
        <p className="mt-1 text-[11.5px] text-warning">
          Note · {m.by ?? 'staff'} · {fmtDateTime(m.createdAt)}
        </p>
      </div>
    )
  }
  const out = m.direction === 'outbound'
  const failed = m.status === 'failed' || m.status === 'undelivered'
  if (m.channel === 'email') {
    const subject = typeof m.meta?.subject === 'string' ? m.meta.subject : '(no subject)'
    return (
      <div className={cn('flex flex-col', out ? 'items-end' : 'items-start')}>
        <div className={cn('w-full max-w-[92%] rounded-md border px-4 py-3 sm:max-w-[80%]', out ? 'border-foreground/45 bg-foreground/[0.07]' : 'border-border bg-card', failed && 'border-destructive/60')}>
          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-foreground">
            <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            <span className="truncate">{subject}</span>
          </p>
          <p className="mt-1.5 whitespace-pre-wrap text-[13.5px] leading-relaxed text-foreground/90">{m.body}</p>
        </div>
        <p className={cn('mt-1 text-[11.5px]', failed ? 'text-destructive' : 'text-muted-foreground/70')}>
          {fmtDateTime(m.createdAt)} · Email{!out && m.from ? ` from ${m.from}` : ''}
          {m.meta?.automatic ? ' · Automatic reply' : ''}
          {out && ` · ${m.by === 'automation' ? 'Automation' : (m.by ?? '').split('@')[0] || 'Staff'}`}
          {out && ` · ${failed ? `Failed${m.error ? `: ${m.error}` : ''}` : m.status === 'delivered' ? 'Delivered' : 'Sent'}`}
        </p>
      </div>
    )
  }
  return (
    <div className={cn('flex flex-col', out ? 'items-end' : 'items-start')}>
      <div
        className={cn(
          'max-w-[85%] whitespace-pre-wrap break-words rounded-md px-4 py-2.5 text-[14px] leading-relaxed sm:max-w-[75%]',
          out ? 'bg-gradient-to-b from-[#f6f6f6] to-[#dedede] text-primary-foreground' : 'gos-slab border border-border text-foreground',
          // It never reached them, so it isn't lit.
          failed && 'border border-destructive/60 bg-card from-card to-card text-foreground/85',
        )}
      >
        {m.body}
      </div>
      <p className={cn('mt-1 text-[11.5px]', failed ? 'text-destructive' : 'text-muted-foreground/70')}>
        {fmtDateTime(m.createdAt)}
        {out && ` · ${m.by === 'automation' ? 'Automation' : (m.by ?? '').split('@')[0] || 'Staff'}`}
        {out && ` · ${failed ? `Failed${m.error ? `: ${m.error}` : ''}` : m.status === 'delivered' ? 'Delivered' : m.status === 'sent' ? 'Sent' : 'Sending'}`}
      </p>
    </div>
  )
}
