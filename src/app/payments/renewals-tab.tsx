'use client'

import { useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Eye, Loader2, Pause, RotateCcw, Send, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { RenewalList, RenewalRow } from '@/lib/renewals/store'
import { ErrorBlock, LoadingBlock } from './ui'

/**
 * Payments → Renewals: the monthly invoice each client gets when their trial or month ends, paid on Whop. Who's next,
 * who's waiting on a person, and who has paid. The rules are in src/lib/renewals/plan.ts.
 */

type View = 'due' | 'check' | 'sent' | 'paid' | 'no'
const VIEWS: { key: View; label: string; has: (r: RenewalRow) => boolean }[] = [
  { key: 'due', label: 'Scheduled', has: (r) => r.state === 'ready' },
  { key: 'check', label: 'Your call', has: (r) => r.state === 'check' },
  { key: 'sent', label: 'Sent', has: (r) => r.state === 'sent' },
  { key: 'paid', label: 'Paid', has: (r) => r.state === 'paid' || r.state === 'saved' },
  { key: 'no', label: 'Not sending', has: (r) => r.state === 'no' || r.state === 'skipped' },
]

const day = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const moment = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
type Preview = { subject: string; email: string; text: string; page: string }

async function call<T>(url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new Error(data.error || `The Hub answered ${res.status}.`)
  return data
}

export function RenewalsTab() {
  const qc = useQueryClient()
  const [view, setView] = useState<View>('due')
  const [looking, setLooking] = useState<RenewalRow | null>(null)
  const q = useQuery<RenewalList>({ queryKey: ['renewals'], queryFn: () => call('/api/payments/renewals'), refetchInterval: 60_000 })
  const act = useMutation({
    mutationFn: (body: Record<string, unknown>) => call<RenewalList>('/api/payments/renewals', body),
    onSuccess: (list) => qc.setQueryData(['renewals'], list),
    onError: () => void qc.invalidateQueries({ queryKey: ['renewals'] }),
  })
  const skip = (r: RenewalRow) => {
    const note = window.prompt(`Why skip ${r.name}? You can leave this blank.`)
    if (note !== null) act.mutate({ action: 'skip', id: r.id, note })
  }
  const rows = useMemo(() => q.data?.rows ?? [], [q.data])
  if (q.isLoading) return <LoadingBlock />
  if (!q.data) return <ErrorBlock message={q.error instanceof Error ? q.error.message : 'Couldn’t load the invoices.'} />
  const { on, early, through, today } = q.data
  const waiting = rows.filter((r) => r.state === 'ready' && (early || r.dueOn <= today) && (!through || r.dueOn <= through)).length
  const shown = rows.filter(VIEWS.find((v) => v.key === view)!.has)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          {on ? `On. ${through ? `Only clients whose date was ${day(through)} or earlier get theirs.` : early ? 'Everyone here gets theirs now, even before their trial ends: their 3 months start when it does.' : 'Each client gets theirs the day their trial or month ends.'} By email and text, between 11 AM and 8 PM Eastern.` : `Off. Nothing goes out.${waiting ? ` Turning it on sends the ${waiting} already due first.` : ''}`}
        </p>
        <button
          type="button"
          disabled={act.isPending}
          onClick={() => {
            if (!on && !window.confirm(`Turn the invoices on?${waiting ? ` ${waiting} client${waiting === 1 ? ' is' : 's are'} already due and will be emailed and texted next.` : ''}`)) return
            act.mutate({ action: on ? 'off' : 'on' })
          }}
          className={cn('inline-flex h-9 items-center rounded-lg px-4 text-sm font-medium', on ? 'border border-border text-foreground hover:bg-muted' : 'bg-primary text-primary-foreground hover:opacity-90')}
        >
          {on ? 'Turn off' : 'Turn on'}
        </button>
      </div>
      {q.data.stripeError && <p className="text-sm text-warning">Stripe didn’t answer ({q.data.stripeError}). These are the dates saved {q.data.syncedAt ? moment(q.data.syncedAt) : 'earlier'}.</p>}
      {q.data.elsewhereError && <p className="text-sm text-warning">Couldn’t check who already pays elsewhere ({q.data.elsewhereError}), so nothing sends until that works.</p>}
      {act.error && <p className="text-sm text-destructive">{act.error.message}</p>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          {q.data.chase ? 'Follow-ups are on. Unpaid invoices get a text and an email the next day, then a last notice the day after with 3 days to pay. Any reply holds the rest.' : 'Follow-ups are off. Nobody is reminded about an unpaid invoice.'}
        </p>
        <button
          type="button"
          disabled={act.isPending}
          onClick={() => (q.data.chase || window.confirm('Turn follow-ups on? Unpaid clients will be texted and emailed, and the last notice says their account will be cancelled.')) && act.mutate({ action: q.data.chase ? 'noChase' : 'chase' })}
          className="inline-flex h-9 items-center rounded-lg border border-border px-4 text-sm font-medium text-foreground hover:bg-muted"
        >
          {q.data.chase ? 'Turn follow-ups off' : 'Turn follow-ups on'}
        </button>
      </div>

      <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
        {VIEWS.map((v) => (
          <button key={v.key} type="button" onClick={() => setView(v.key)} className={cn('shrink-0 rounded-full border px-3 py-1 text-[13px]', view === v.key ? 'border-foreground/30 bg-muted text-foreground' : 'border-border text-muted-foreground hover:text-foreground')}>
            {v.label} <span className="tabular-nums opacity-60">{rows.filter(v.has).length}</span>
          </button>
        ))}
      </div>

      {shown.length === 0 ? (
        <p className="py-10 text-center text-sm text-muted-foreground">Nobody here.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[13px]">
            <tbody className="divide-y divide-border border-y border-border">
              {shown.map((r) => (
                <tr key={r.id} className="align-top">
                  <td className={cn('w-20 whitespace-nowrap py-2.5 pr-3 tabular-nums', r.state === 'ready' && r.dueOn <= today ? 'font-medium text-foreground' : 'text-muted-foreground')}>{day(r.dueOn)}</td>
                  <td className="py-2.5 pr-3">
                    <span className="font-medium text-foreground">{r.name}</span>
                    {r.email && <span className="block text-muted-foreground">{r.email}</span>}
                  </td>
                  <td className="max-w-[340px] py-2.5 pr-3 text-muted-foreground">
                    {r.state === 'paid' ? `Paid ${moment(r.paidAt!)}` : r.state === 'saved' ? `Card saved ${moment(r.cardSavedAt!)}, first charge ${day(r.dueOn)}` : r.state === 'sent' ? `Sent ${moment(r.sentAt!)}${r.opens ? `, opened ${r.opens} time${r.opens === 1 ? '' : 's'}` : ', not opened yet'}` : r.state === 'skipped' ? 'Skipped' : (r.why ?? (r.dueOn <= today ? 'Due now' : ''))}
                    <span className="block">${(r.cents / 100).toLocaleString('en-US')}{r.special ? ' for 3 months, then monthly' : ' a month'}{r.kind === 'lapsed' ? ', last Whop payment failed' : ''}</span>
                    {r.state === 'sent' && r.chase && <span className={cn('block', r.chaseHeld && 'text-warning')}>{r.chase}</span>}
                    {r.note && <span className="block">{r.note}</span>}
                    {r.problem && <span className="block text-destructive">{r.problem}</span>}
                  </td>
                  <td className="whitespace-nowrap py-2 text-right">
                    {r.clientId && r.state !== 'no' && <Act icon={Eye} label="See it" onClick={() => setLooking(r)} />}
                    {r.state === 'check' && <Act icon={Check} label="Send it anyway" disabled={act.isPending} onClick={() => act.mutate({ action: 'approve', id: r.id })} />}
                    {r.state === 'ready' && (early || r.dueOn <= today) && <Act icon={Send} label="Send now" disabled={act.isPending} onClick={() => window.confirm(`Email and text ${r.name} their $${r.cents / 100} invoice now?`) && act.mutate({ action: 'sendNow', id: r.id })} />}
                    {(r.state === 'ready' || r.state === 'check') && <Act icon={X} label="Skip" disabled={act.isPending} onClick={() => skip(r)} />}
                    {r.state === 'skipped' && <Act icon={RotateCcw} label="Undo" disabled={act.isPending} onClick={() => act.mutate({ action: 'reset', id: r.id })} />}
                    {r.state === 'sent' && (r.chaseHeld ? <Act icon={RotateCcw} label="Carry on" disabled={act.isPending} onClick={() => act.mutate({ action: 'carryOn', id: r.id })} /> : <Act icon={Pause} label="Hold" disabled={act.isPending} onClick={() => act.mutate({ action: 'hold', id: r.id })} />)}
                    {r.state === 'sent' && <Act icon={Check} label="Mark paid" disabled={act.isPending} onClick={() => window.confirm(`Mark ${r.name} as paid?`) && act.mutate({ action: 'markPaid', id: r.id })} />}
                    {r.state === 'sent' && r.problem?.includes('Email:') && r.problem.includes('Text:') && <Act icon={RotateCcw} label="Try again" disabled={act.isPending} onClick={() => act.mutate({ action: 'retry', id: r.id })} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {looking && <Look row={looking} close={() => setLooking(null)} />}
    </div>
  )
}

function Act({ icon: Icon, label, onClick, disabled }: { icon: typeof Eye; label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="ml-1 inline-flex h-8 items-center gap-1.5 rounded-md px-2 text-[12.5px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50">
      <Icon className="h-3.5 w-3.5" /> {label}
    </button>
  )
}

/** The email, the text and the page exactly as this client gets them. */
function Look({ row, close }: { row: RenewalRow; close: () => void }) {
  const q = useQuery<Preview>({ queryKey: ['renewal-preview', row.id], queryFn: () => call(`/api/payments/renewals?preview=${encodeURIComponent(row.id)}`), staleTime: 60_000, retry: false })
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-3 sm:p-6" role="dialog" aria-modal="true" aria-label={`${row.name}’s invoice`} onClick={close} onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="flex max-h-full w-full max-w-[720px] flex-col overflow-hidden rounded-xl border border-border bg-popover" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 border-b border-border px-4 py-3">
          <p className="min-w-0 flex-1 truncate text-sm font-medium">{q.data?.subject ?? row.name}</p>
          {q.data && (
            <a href={q.data.page} target="_blank" rel="noreferrer" className="text-[13px] text-muted-foreground underline underline-offset-4 hover:text-foreground">
              Open their page
            </a>
          )}
          <button type="button" autoFocus onClick={close} aria-label="Close" className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="h-4 w-4" />
          </button>
        </div>
        {q.isLoading ? (
          <p className="flex items-center justify-center gap-2 py-24 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Gathering their work
          </p>
        ) : q.data ? (
          <div className="min-h-0 overflow-y-auto">
            <p className="whitespace-pre-line border-b border-border px-4 py-3 text-[13px] leading-relaxed text-muted-foreground">{q.data.text}</p>
            <iframe title="The email" sandbox="" srcDoc={q.data.email} className="h-[62vh] w-full border-0 bg-white" />
          </div>
        ) : (
          <div className="p-4">
            <ErrorBlock message={q.error instanceof Error ? q.error.message : 'Couldn’t build it.'} />
          </div>
        )}
      </div>
    </div>
  )
}
