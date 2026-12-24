'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronDown, ChevronRight, Copy, ExternalLink, HandHeart, Loader2 } from 'lucide-react'
import { Chip, type ChipTone } from '@/components/ui/chip'
import type { KeepList, KeepRow } from '@/lib/keep/pages'
import { keepStatus, longDay, price, type KeepStatus } from '@/lib/keep/plan'
import { cn } from '@/lib/utils'

/**
 * Clients' private "keep your site" pages (/keep/<token>, src/lib/keep), on the Clients page: a strip with
 * everyone's link and answer (KeepPagesPanel) and a section in the client's detail (KeepPageSection).
 * Nothing here sends anything: the link is copied and sent by a person.
 */

const KEY = ['keep-pages']
const URL_ = '/api/clients/keep'

async function ask(init?: { method: 'POST' | 'PATCH'; body: Record<string, unknown> }): Promise<KeepList> {
  const res = await fetch(URL_, init && { method: init.method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body) })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error ?? `That didn’t work (${res.status})`)
  return data as KeepList
}

const useKeepPages = () => useQuery({ queryKey: KEY, queryFn: () => ask(), staleTime: 60_000, retry: 1 })

function useKeepChange() {
  const qc = useQueryClient()
  return useMutation({ mutationFn: ask, onSuccess: (data: KeepList) => qc.setQueryData(KEY, data) })
}

const TONE: Record<KeepStatus['key'], ChipTone> = { yes: 'mint', no: 'pink', opened: 'blue', new: 'muted' }
const short = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

function Status({ row }: { row: KeepRow }) {
  if (row.closed) return <Chip>Closed</Chip>
  const s = keepStatus(row)
  const when = row.answeredAt ?? row.lastOpenedAt
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap">
      <Chip tone={TONE[s.key]}>{s.text}</Chip>
      {when && <span className="text-[12px] text-muted-foreground">{short(when)}</span>}
    </span>
  )
}

const small = 'inline-flex items-center gap-1.5 rounded-md border border-border px-2 py-1 text-[11.5px] font-medium text-foreground/85 transition hover:bg-muted disabled:opacity-50'

function Links({ row }: { row: KeepRow }) {
  const [copied, setCopied] = useState(false)
  if (row.closed) return <span className="text-[12px] text-muted-foreground">They left, so the link is off</span>
  return (
    <span className="inline-flex items-center gap-1.5">
      <button
        type="button"
        className={small}
        onClick={async (e) => {
          e.stopPropagation()
          await navigator.clipboard.writeText(row.url)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        }}
      >
        {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />} {copied ? 'Copied' : 'Copy link'}
      </button>
      <a href={row.url} target="_blank" rel="noreferrer" className={small} onClick={(e) => e.stopPropagation()}>
        <ExternalLink className="h-3 w-3" /> Preview
      </a>
    </span>
  )
}

const freeUntil = (r: KeepRow) => (r.startsOn ? `free until ${longDay(r.startsOn)}` : 'starts with their first payment')

export function KeepPagesPanel({ onOpenClient }: { onOpenClient: (clientId: string) => void }) {
  const q = useKeepPages()
  const change = useKeepChange()
  const [open, setOpen] = useState(false)
  const v = q.data
  if (!v || (!v.pages.length && !v.missing.length)) return null
  const live = v.pages.filter((p) => !p.closed)
  const n = (k: KeepStatus['key']) => live.filter((p) => keepStatus(p).key === k).length
  return (
    <div className="flex flex-col rounded-xl border border-border-soft bg-surface text-[12.5px]">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex items-center gap-1.5 font-medium text-foreground/85">
          {open ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
          <HandHeart className="h-3.5 w-3.5" /> Keep-your-site pages
        </button>
        <span className="text-muted-foreground">
          {live.length ? (
            <>
              <b className="font-medium text-foreground/85">{live.length}</b> made · {n('yes')} yes · {n('no')} no · {n('opened')} opened, no answer yet
            </>
          ) : (
            'A private page for each client, with a button to keep their site'
          )}
        </span>
        {v.missing.length > 0 && (
          <span className="ml-auto inline-flex items-center gap-3">
            <button type="button" className={small} disabled={change.isPending} onClick={() => change.mutate({ method: 'POST', body: { all: true } }, { onSuccess: () => setOpen(true) })}>
              {change.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
              Make {v.missing.length === 1 ? 'the missing page' : `pages for ${v.missing.length} clients`}
            </button>
          </span>
        )}
      </div>
      {change.error && <p className="border-t border-border-soft px-4 py-2 text-destructive">{change.error.message}</p>}
      {open && (
        <div className="flex flex-col gap-3 border-t border-border-soft px-4 py-3">
          <p className="text-[12px] text-muted-foreground">Making a page sends nothing. Copy a client’s link when you want them to have it. A yes charges nothing either: they still need a link to pay.</p>
          {v.pages.length > 0 && (
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full min-w-[720px] text-[13px]">
                <thead className="text-left text-[12px] text-muted-foreground">
                  <tr className="border-b border-border-soft">
                    {['Client', 'Answer', 'Offer', ''].map((h) => (
                      <th key={h} className="px-2 py-2 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border-soft">
                  {v.pages.map((p) => (
                    <tr key={p.clientId} onClick={() => onOpenClient(p.clientId)} className="cursor-pointer transition hover:bg-surface-muted">
                      <td className="px-2 py-2 font-medium">{p.client}</td>
                      <td className="px-2 py-2">
                        <Status row={p} />
                        {p.answerNote && <p className="mt-1 max-w-[42ch] text-[12px] text-muted-foreground">“{p.answerNote}”</p>}
                      </td>
                      <td className="px-2 py-2 text-muted-foreground">
                        {price(p.amountCents)} a month, {freeUntil(p)}
                      </td>
                      <td className="whitespace-nowrap px-2 py-2 text-right">
                        <Links row={p} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

export function KeepPageSection({ clientId }: { clientId: string }) {
  const q = useKeepPages()
  const change = useKeepChange()
  const row = q.data?.pages.find((p) => p.clientId === clientId)
  return (
    <section className="rounded-xl border border-border-soft bg-surface p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="eyebrow text-muted-foreground">Keep-your-site page</p>
        {row && <Links row={row} />}
      </div>
      {q.isLoading ? (
        <p className="inline-flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
        </p>
      ) : q.isError ? (
        <p className="text-sm text-destructive">Couldn’t load the page’s details.</p>
      ) : !row ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-[60ch] text-sm text-muted-foreground">A private page with their site, the work so far, the customers it brought in and the price, with a button to keep it. Making it sends nothing.</p>
          <button type="button" className={cn(small, 'px-3 py-1.5 text-[12.5px]')} disabled={change.isPending} onClick={() => change.mutate({ method: 'POST', body: { clientId } })}>
            {change.isPending && <Loader2 className="h-3 w-3 animate-spin" />}
            Make the page
          </button>
        </div>
      ) : (
        <div className="grid gap-3 text-sm">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Status row={row} />
            <span className="text-muted-foreground">
              {row.answer === 'yes'
                ? `${row.answerName} agreed to ${price(row.amountCents)} a month, ${freeUntil(row)}. They still need a link to pay.`
                : row.answer === 'no'
                  ? (row.answerNote ? `“${row.answerNote}”` : 'They didn’t say why.')
                  : row.opens > 0
                    ? `Opened ${row.opens === 1 ? 'once' : `${row.opens} times`}, no answer yet.`
                    : 'They haven’t opened it.'}
            </span>
          </div>
          {row.answer !== 'yes' && !row.closed && <OfferForm key={`${row.amountCents} ${row.startsOn}`} row={row} saving={change.isPending} save={(body) => change.mutate({ method: 'PATCH', body: { clientId, ...body } })} />}
        </div>
      )}
      {change.error && <p className="mt-3 text-sm text-destructive">{change.error.message}</p>}
    </section>
  )
}

/** The price and the free-until day, for the clients who were promised something different. */
function OfferForm({ row, saving, save }: { row: KeepRow; saving: boolean; save: (body: { amountCents: number; startsOn: string | null }) => void }) {
  const [dollars, setDollars] = useState(String(row.amountCents / 100))
  const [day, setDay] = useState(row.startsOn ?? '')
  const cents = Math.round(Number(dollars) * 100)
  const changed = cents !== row.amountCents || (day || null) !== row.startsOn
  const field = 'h-8 rounded-md border border-border bg-background px-2 text-[13px]'
  return (
    <form
      className="flex flex-wrap items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        save({ amountCents: cents, startsOn: day || null })
      }}
    >
      <label className="grid gap-1 text-[12px] text-muted-foreground">
        Price a month
        <span className="flex items-center gap-1 text-foreground">
          $
          <input value={dollars} onChange={(e) => setDollars(e.target.value)} inputMode="decimal" className={cn(field, 'w-20')} />
        </span>
      </label>
      <label className="grid gap-1 text-[12px] text-muted-foreground">
        Free until (blank: starts with their first payment)
        <input type="date" value={day} onChange={(e) => setDay(e.target.value)} className={cn(field, 'w-40 text-foreground')} />
      </label>
      {changed && (
        <button type="submit" disabled={saving || !(cents > 0)} className={cn(small, 'h-8 px-3 text-[12.5px]')}>
          {saving && <Loader2 className="h-3 w-3 animate-spin" />}
          Save
        </button>
      )}
    </form>
  )
}
