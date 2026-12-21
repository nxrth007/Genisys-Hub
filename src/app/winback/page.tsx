'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, ChevronDown, ChevronRight, Loader2, Mail, MessageSquare, OctagonX, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import { PageHeader } from '@/components/ui/page-header'

/**
 * /winback — failed trial-end charges and the recovery sequence on each:
 * review the rendered messages, approve a campaign (which also applies the
 * $150 offer in Stripe), skip or approve single messages, and pull the kill
 * switch. Nothing sends without an approval here, and nothing at all sends
 * while WINBACK_DRY_RUN isn't "false" on Render.
 */

type Msg = {
  id: string
  step: number
  channel: 'sms' | 'email'
  status: string
  approved: boolean
  renderedSubject: string | null
  renderedBody: string | null
  dueAt: string | null
  sentAt: string | null
  dryRunAt: string | null
  error: string | null
  broken: boolean
  waiting: string | null
}

type Campaign = {
  id: string
  client: { id: string; name: string; lifecycle: string } | null
  customerName: string | null
  customerEmail: string | null
  customerPhone: string | null
  failedAt: string
  amountDueCents: number | null
  attemptCount: number
  status: string
  approved: boolean
  approvedBy: string | null
  seoTier: number | null
  stoppedReason: string | null
  offerAppliedAt: string | null
  offerError: string | null
  offerUrl: string
  source: string
  messages: Msg[]
}

type View = {
  switches: { enabled: boolean; dryRun: boolean; killEnv: boolean; killDb: boolean; smsOptOut: boolean; writeKey: boolean }
  inWindow: boolean
  campaigns: Campaign[]
  logs: Array<{ id: string; campaignId: string | null; action: string; detail: Record<string, unknown>; createdAt: string }>
}

const STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  needs_review: 'Needs review',
  completed: 'Sequence done',
  stopped_paid: 'Recovered — paid',
  stopped_canceled: 'Canceled',
  stopped_replied: 'Replied',
  stopped_optout: 'Opted out',
  stopped_manual: 'Stopped',
}

const money = (cents: number | null) => (cents === null ? '—' : `$${cents % 100 === 0 ? cents / 100 : (cents / 100).toFixed(2)}`)
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' }) : '—')

export default function WinbackPage() {
  const qc = useQueryClient()
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const q = useQuery({
    queryKey: ['winback'],
    queryFn: async (): Promise<View> => {
      const res = await fetch('/api/admin/winback', { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to load')
      return data
    },
    refetchInterval: 60_000,
  })
  const act = useMutation({
    mutationFn: async (a: { action: string; id?: string }) => {
      const res = await fetch('/api/admin/winback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(a) })
      const out = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`)
      return out as { rows?: Array<{ customer?: string | null; outcome?: string; ok?: boolean; why?: string }>; offer?: { ok: boolean; error: string | null } | null }
    },
    onSuccess: (out, a) => {
      if (a.action === 'rerender' && out.rows) {
        const done = out.rows.filter((r) => r.ok).length
        setMsg({ ok: true, text: `Re-rendered ${done} of ${out.rows.length} campaign(s) from the latest work log.` })
      } else if (a.action === 'backfill' && out.rows) {
        const created = out.rows.filter((r) => r.outcome === 'created').length
        const review = out.rows.filter((r) => r.outcome?.startsWith('needs review')).length
        setMsg({ ok: true, text: `Scanned ${out.rows.length} past-due subscription(s): ${created} enrolled, ${review} need a look, the rest were already in or didn't qualify.` })
      } else if (a.action === 'approveCampaign') {
        setMsg(out.offer && !out.offer.ok ? { ok: false, text: `Approved, but the $150 offer couldn't be applied in Stripe: ${out.offer.error}. The message holds until it works (Retry offer).` } : { ok: true, text: 'Approved. The $150 offer is applied in Stripe; the message goes out inside 9 AM–7 PM ET.' })
      } else {
        setMsg(null)
      }
      void qc.invalidateQueries({ queryKey: ['winback'] })
    },
    onError: (err) => setMsg({ ok: false, text: err instanceof Error ? err.message : String(err) }),
  })
  const s = q.data?.switches
  const campaigns = useMemo(() => q.data?.campaigns ?? [], [q.data])
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  const kill = s?.killDb || s?.killEnv

  return (
    <div className="space-y-4 p-6">
      <PageHeader
        title="Win-back"
        subtitle="A trial ends, the $297 charge declines, and one message goes out: what we built and did for their SEO, plus $150/month for two months with Stripe's own pay link. Only after your approval, inside 9 AM–7 PM Eastern, and never once they pay, cancel or reply."
        breadcrumbs={[{ label: 'Genisys' }, { label: 'Win-back' }]}
        actions={
          <div className="flex items-center gap-2">
            <button type="button" className={btn} disabled={act.isPending} onClick={() => act.mutate({ action: 'rerender' })} title="Re-read every open campaign's work log and re-render its message. Never touches one that has sent.">
              <RefreshCw className="h-3.5 w-3.5" /> Re-render messages
            </button>
            <button type="button" className={btn} disabled={act.isPending} onClick={() => act.mutate({ action: 'backfill' })} title="Look at every past-due Stripe subscription that had a trial and enroll the failed conversions (the first 8 included). Safe to run twice.">
              {act.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} Scan Stripe for failed conversions
            </button>
            <button
              type="button"
              onClick={() => {
                if (!kill && !window.confirm('Pull the kill switch? Nothing sends until it is turned back off.')) return
                act.mutate({ action: kill ? 'killOff' : 'killOn' })
              }}
              className={cn(btn, kill && 'border-destructive/40 bg-destructive/10 text-destructive')}
              title={s?.killEnv ? 'WINBACK_KILL_SWITCH=true is set on Render; turning this off here is not enough.' : 'Halts every send instantly; campaigns and schedules stay put.'}
            >
              <OctagonX className="h-3.5 w-3.5" /> {kill ? 'Kill switch is ON' : 'Kill switch'}
            </button>
          </div>
        }
      />

      {s && (
        <div className="flex flex-wrap items-center gap-1.5 text-[12px]">
          <Pill on={s.enabled} yes="Sending engine on" no="Sending engine off (WINBACK_ENABLED)" />
          <Pill on={!s.dryRun} yes="Live sends" no="Dry run — nothing sends (WINBACK_DRY_RUN)" warnWhenOff={false} />
          <Pill on={!kill} yes="Kill switch off" no="KILL SWITCH ON" />
          <Pill on={s.writeKey} yes="Stripe key can apply the $150 offer" no='“Stripe Official Restricted” can’t write coupons yet — the $150 offer can’t be applied' />
          <span className="text-muted-foreground">{q.data?.inWindow ? 'Inside the send window (9 AM–7 PM ET)' : 'Outside the send window: due messages wait for 9 AM ET'}</span>
        </div>
      )}

      {msg && (
        <p className={cn('cursor-pointer rounded-md border px-3 py-2 text-[12.5px]', msg.ok ? 'border-emerald-500/30 bg-emerald-500/10' : 'border-warning/40 bg-warning/10')} onClick={() => setMsg(null)}>
          {msg.text}
        </p>
      )}

      {q.isLoading ? (
        <p className="flex items-center gap-2 py-8 text-[12.5px] text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </p>
      ) : q.error ? (
        <p className="text-[12.5px] text-destructive">{(q.error as Error).message}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[56rem] text-[13px]">
            <thead>
              <tr className="border-b border-border text-left text-[12px] text-muted-foreground">
                <th className="w-6 py-2.5" aria-label="Open" />
                <th className="py-2.5 pr-3 font-medium">Client</th>
                <th className="px-2 py-2.5 font-medium">Failed</th>
                <th className="px-2 py-2.5 font-medium">Amount</th>
                <th className="px-2 py-2.5 font-medium">Work</th>
                <th className="px-2 py-2.5 font-medium">Messages</th>
                <th className="px-2 py-2.5 font-medium">Status</th>
                <th className="px-2 py-2.5 text-right font-medium">Approval</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-soft">
              {campaigns.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-10 text-center text-[12.5px] text-muted-foreground">
                    No campaigns yet. A failed trial-end charge enrolls itself; “Scan Stripe” pulls in the ones from before this shipped.
                  </td>
                </tr>
              )}
              {campaigns.map((c) => {
                const sent = c.messages.filter((m) => m.status === 'sent').length
                const isOpen = open.has(c.id)
                return (
                  <CampaignRow key={c.id} c={c} sent={sent} isOpen={isOpen} toggle={() => toggle(c.id)} act={(action, id) => act.mutate({ action, id })} busy={act.isPending} />
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function Pill({ on, yes, no, warnWhenOff = true }: { on: boolean; yes: string; no: string; warnWhenOff?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md border px-2 py-0.5', on ? 'border-border text-muted-foreground' : warnWhenOff ? 'border-warning/40 bg-warning/10 text-warning' : 'border-border text-muted-foreground')}>
      {on ? <Check className="h-3 w-3" /> : <AlertTriangle className="h-3 w-3" />} {on ? yes : no}
    </span>
  )
}

function CampaignRow({ c, sent, isOpen, toggle, act, busy }: { c: Campaign; sent: number; isOpen: boolean; toggle: () => void; act: (action: string, id?: string) => void; busy: boolean }) {
  const label = STATUS_LABEL[c.status] ?? c.status
  const good = c.status === 'stopped_paid'
  const bad = c.status === 'needs_review'
  return (
    <>
      <tr onClick={toggle} className="cursor-pointer align-top transition hover:bg-muted/40">
        <td className="py-3 text-muted-foreground">{isOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}</td>
        <td className="max-w-[16rem] py-3 pr-3">
          {c.client ? (
            <Link href={`/clients`} onClick={(e) => e.stopPropagation()} className="block truncate text-[13.5px] font-semibold text-foreground">
              {c.client.name}
            </Link>
          ) : (
            <span className="block truncate text-[13.5px] font-semibold">{c.customerName ?? 'Unknown'}</span>
          )}
          <span className="block truncate text-[12px] text-muted-foreground">{[c.customerEmail, c.customerPhone].filter(Boolean).join(' · ') || 'no contact details'}</span>
          {c.client?.lifecycle === 'churned' && c.status === 'active' && <span className="mt-0.5 block text-[12px] leading-snug text-warning">Churned: held until you Un-churn them on Clients</span>}
          {c.stoppedReason && <span className="mt-0.5 block text-[12px] leading-snug text-muted-foreground/80">{c.stoppedReason}</span>}
          {c.offerError && (
            <span className="mt-0.5 flex items-start gap-1 text-[12px] leading-snug text-warning">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> Offer: {c.offerError}
            </span>
          )}
        </td>
        <td className="px-2 py-3 text-[12.5px] text-muted-foreground">
          {day(c.failedAt)}
          {c.attemptCount > 1 ? ` · attempt ${c.attemptCount}` : ''}
          {c.source === 'backfill' ? ' · backfill' : ''}
        </td>
        <td className="px-2 py-3 tabular-nums">{money(c.amountDueCents)}</td>
        <td className="px-2 py-3 text-[12.5px]">{c.seoTier === 1 ? 'On Google' : c.seoTier === 2 ? 'SEO done' : c.seoTier === 3 ? 'Site only' : '—'}</td>
        <td className="px-2 py-3 text-[12.5px] tabular-nums">
          {c.messages.length === 0 ? '—' : sent ? 'sent' : c.messages[0].channel === 'email' ? 'email' : 'text'}
        </td>
        <td className="px-2 py-3">
          <span className={cn('text-[12.5px]', good && 'text-emerald-500', bad && 'text-warning')}>{label}</span>
        </td>
        <td className="px-2 py-3 text-right" onClick={(e) => e.stopPropagation()}>
          {c.status === 'active' && !c.approved && (
            <button
              type="button"
              className={btnPrimary}
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Approve the win-back for ${c.client?.name ?? c.customerName ?? 'this client'}?\n\nThis applies the $150/month × 2 offer in Stripe (a credit note on the open invoice + a coupon on the subscription) and lets the message send — for real only once dry run is off.`)) act('approveCampaign', c.id)
              }}
            >
              <Check className="h-3.5 w-3.5" /> Approve
            </button>
          )}
          {c.status === 'active' && c.approved && (
            <span className="inline-flex items-center gap-2">
              <span className="text-[12px] text-muted-foreground">by {c.approvedBy?.split('@')[0] ?? '—'}</span>
              {!c.offerAppliedAt && (
                <button type="button" className={btn} disabled={busy} onClick={() => act('applyOffer', c.id)} title="Retry the coupon + credit note in Stripe">
                  Retry offer
                </button>
              )}
              <button type="button" className={btn} disabled={busy} onClick={() => act('stopCampaign', c.id)}>
                Stop
              </button>
            </span>
          )}
        </td>
      </tr>
      {isOpen && (
        <tr>
          <td colSpan={8} className="bg-muted/20 px-6 pb-4 pt-1">
            <div className="space-y-2">
              {c.messages.map((m) => (
                <div key={m.id} className="rounded-md border border-border bg-card px-3 py-2">
                  <div className="flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
                    {m.channel === 'sms' ? <MessageSquare className="h-3.5 w-3.5" /> : <Mail className="h-3.5 w-3.5" />}
                    <span className="font-medium text-foreground">
                      {m.channel === 'email' ? 'Email' : 'Text'}
                    </span>
                    {m.renderedSubject && <span className="truncate">“{m.renderedSubject}”</span>}
                    <span className="ml-auto inline-flex items-center gap-2">
                      {m.status === 'sent' ? (
                        <span className="text-emerald-500">sent {day(m.sentAt)}</span>
                      ) : m.status === 'failed' ? (
                        <span className="text-destructive" title={m.error ?? undefined}>
                          failed
                        </span>
                      ) : m.status === 'queued' ? (
                        <span>{m.waiting ?? (m.dueAt ? `due ${day(m.dueAt)}` : 'not scheduled')}</span>
                      ) : (
                        <span>{m.status}</span>
                      )}
                      {m.dryRunAt && m.status === 'queued' && <span title="The dry run rendered and logged this send without sending it">dry-ran {day(m.dryRunAt)}</span>}
                      {m.status === 'queued' && !c.approved && !m.approved && (
                        <button type="button" className={btn} onClick={() => act('approveMessage', m.id)}>
                          Approve this one
                        </button>
                      )}
                      {m.status === 'queued' && (
                        <button type="button" className={btn} onClick={() => act('skipMessage', m.id)}>
                          Skip
                        </button>
                      )}
                    </span>
                  </div>
                  {m.broken && m.status === 'queued' && (
                    <p className="mt-1 flex items-center gap-1 text-[12px] text-warning">
                      <AlertTriangle className="h-3 w-3" /> This render looks broken (an empty token or a zero): it will not send.
                    </p>
                  )}
                  <p className="mt-1.5 whitespace-pre-wrap text-[12.5px] leading-relaxed text-foreground/90">{m.renderedBody}</p>
                </div>
              ))}
              <p className="text-[12px] text-muted-foreground">
                The pay link is Stripe’s own invoice page, read fresh right before it sends
                {c.offerAppliedAt ? ` · $150 offer applied in Stripe ${day(c.offerAppliedAt)}` : ' · offer not applied in Stripe yet'}
              </p>
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

const btn = 'inline-flex shrink-0 items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[12.5px] transition hover:bg-muted disabled:opacity-50'
const btnPrimary = 'inline-flex shrink-0 items-center gap-1.5 rounded-md bg-foreground px-2.5 py-1 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50'
