'use client'

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Check, ChevronDown, ChevronRight, Loader2, RotateCcw, Undo2, UserMinus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  REDIRECT,
  REDIRECT_TO,
  SITE_HOSTS,
  describeForward,
  describeRecord,
  domainSourceWords,
  fqdn,
  lifecycleLabel,
  redirectCode,
  retriesOf,
  runChecklist,
  type ChurnPreview,
  type ChurnRecord,
  type ChurnRunView,
  type ChurnSummary,
  type ChurnWarning,
} from '@/lib/churn-plan'

/**
 * Churn on the Clients page: the row's button and its dialog. The dialog
 * names the client and their domain and lists everything that will change,
 * read live from Porkbun; nothing happens until "This client canceled" is
 * ticked and the button pressed. After a run it shows, item by item, what
 * was and wasn't done, with Porkbun's warnings word for word. The server
 * side is src/lib/churn.ts (GET/POST /api/clients/:id/churn).
 */

export type ChurnTarget = { id: string; name: string; churn: ChurnSummary | null }

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

const whenFmt = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' })
const when = (iso: string) => whenFmt.format(new Date(iso))

/**
 * Churn, or where their churn stands (Un-churn, stopped partway, running). On a roster row
 * ("row") it's kept short so the table doesn't grow wider; the tooltip has the whole story. In the
 * client's detail panel ("panel") it matches the panel's other buttons and says a little more.
 */
export function ChurnButton({ churn, onOpen, variant = 'row' }: { churn: ChurnSummary | null; onOpen: () => void; variant?: 'row' | 'panel' }) {
  const un = churn?.unchurn
  const stopped = churn?.status === 'failed' || un?.status === 'failed'
  const running = churn?.status === 'running' || un?.status === 'running'
  const panel = variant === 'panel'
  const label = !churn ? 'Churn' : running ? (panel ? 'Churn running' : 'Running') : stopped ? (panel ? 'Churn stopped' : 'Stopped') : 'Un-churn'
  const Icon = running ? Loader2 : stopped ? AlertTriangle : churn ? Undo2 : UserMinus
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onOpen()
      }}
      title={churn?.note ?? 'Churn: for a client who canceled. Opens a confirmation first.'}
      aria-label={churn?.note ?? 'Churn this client'}
      className={cn(
        panel
          ? 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border bg-card px-3 py-1.5 text-xs font-medium transition'
          : 'inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-1 text-[12px] font-medium transition',
        stopped
          ? 'border-warning/40 text-warning hover:bg-warning/10'
          : churn
            ? panel
              ? 'border-border hover:bg-muted'
              : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
            : panel
              ? 'border-border text-muted-foreground hover:border-destructive/40 hover:text-destructive'
              : 'border-transparent text-muted-foreground hover:border-destructive/40 hover:text-destructive',
      )}
    >
      <Icon className={cn('h-3.5 w-3.5', running && 'animate-spin')} />
      {label}
    </button>
  )
}

class Changed extends Error {}

export function ChurnDialog({ client, onClose }: { client: ChurnTarget | null; onClose: () => void }) {
  if (!client) return null
  return <ChurnDialogBody client={client} onClose={onClose} />
}

function ChurnDialogBody({ client, onClose }: { client: ChurnTarget; onClose: () => void }) {
  const qc = useQueryClient()
  const key = ['churn', client.id]
  const [canceled, setCanceled] = useState(false)
  // One id per press: the same press sent twice (a double click, a resend after no answer) is one run.
  const [attemptId, setAttemptId] = useState(newId)
  /** What this dialog just ran: shown until it closes. */
  const [run, setRun] = useState<ChurnRunView | null>(null)
  const [error, setError] = useState<string | null>(null)

  const preview = useQuery<ChurnPreview>({
    queryKey: key,
    queryFn: async () => {
      const res = await fetch(`/api/clients/${client.id}/churn`, { cache: 'no-store' })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || `Couldn’t load (${res.status})`)
      return data as ChurnPreview
    },
    staleTime: 0,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchInterval: (q) => {
      const d = q.state.data
      const unRunning = d?.runs.some((r) => r.kind === 'unchurn' && r.status === 'running')
      return d?.open?.status === 'running' || unRunning ? 3000 : false
    },
  })

  const act = useMutation({
    mutationFn: async (body: Record<string, unknown>) => {
      const res = await fetch(`/api/clients/${client.id}/churn`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 409 && data.preview) {
        qc.setQueryData(key, data.preview)
        throw new Changed(data.error)
      }
      if (!res.ok) throw new Error(data.error || `Failed (${res.status})`)
      return data as { run: ChurnRunView }
    },
    onSuccess: (data) => {
      // Still running (this press was already on its way): the live view below follows it.
      setRun(data.run.status === 'running' ? null : data.run)
      setAttemptId(newId())
      setError(null)
      qc.invalidateQueries({ queryKey: ['clients-roster'] })
      qc.invalidateQueries({ queryKey: key })
    },
    onError: (err) => {
      setError((err as Error).message)
      // No answer: the run may have happened. Look again (the same press id stays, so a resend is the same run).
      if (!(err instanceof Changed)) {
        qc.invalidateQueries({ queryKey: key })
        qc.invalidateQueries({ queryKey: ['clients-roster'] })
      }
    },
  })
  const busy = act.isPending

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const p = preview.data
  const send = (body: Record<string, unknown>) => {
    setError(null)
    act.mutate(body)
  }
  const churn = () => send({ action: 'churn', attemptId, canceled: true, expect: p?.expect ?? '' })
  const unchurn = () => send({ action: 'unchurn', attemptId })
  const retry = (runId: string) => send({ action: 'retry', runId })

  let title: string
  let body: React.ReactNode
  let footer: React.ReactNode
  const close = (
    <button type="button" onClick={onClose} disabled={busy} className="rounded-lg px-3 py-2 text-[13px] font-medium text-muted-foreground hover:bg-muted disabled:opacity-50">
      {run ? 'Close' : 'Cancel'}
    </button>
  )

  if (run) {
    // ---- What the run just did --------------------------------------------
    title = reportTitle(run, client.name)
    body = (
      <>
        <RunReport run={run} />
        {run.status === 'failed' && (
          <p className="text-xs text-muted-foreground">
            It stopped at the step marked ✕ and did nothing after it. The log is kept on their record: Try again carries on from there
            {run.kind === 'churn' ? ', Undo puts back what was done' : ''}.
          </p>
        )}
      </>
    )
    footer = (
      <>
        {close}
        {run.status === 'failed' && run.kind === 'churn' && (
          <SecondaryButton onClick={() => setRun(null)} disabled={busy} icon={Undo2}>
            Undo instead…
          </SecondaryButton>
        )}
        {run.status === 'failed' && (
          <PrimaryButton onClick={() => retry(run.id)} busy={busy} icon={RotateCcw}>
            Try again
          </PrimaryButton>
        )}
      </>
    )
  } else if (preview.isLoading || (!p && !preview.isError)) {
    title = `Churn ${client.name}?`
    body = (
      <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Reading their domain at Porkbun…
      </p>
    )
    footer = close
  } else if (!p) {
    title = `Churn ${client.name}?`
    body = <ErrorBox text={(preview.error as Error)?.message ?? 'Couldn’t load.'} />
    footer = (
      <>
        {close}
        <LookAgain preview={preview} />
      </>
    )
  } else if (p.open) {
    // ---- Churned already: Un-churn (or a churn that stopped partway) --------
    const open = p.open
    const stoppedUn = p.runs.find((r) => r.kind === 'unchurn' && r.undoesId === open.id && (r.status === 'failed' || r.status === 'running'))
    const u = p.unchurn
    const blocked = !u?.plan || u.plan.unknown.length > 0
    title =
      open.status === 'running'
        ? `${client.name}: churn running`
        : stoppedUn?.status === 'running'
          ? `${client.name}: un-churn running`
          : open.status === 'failed'
            ? `${client.name}: churn stopped partway`
            : stoppedUn
              ? `${client.name}: un-churn stopped partway`
              : `Un-churn ${client.name}?`
    body = (
      <>
        <Block label={`The churn · ${open.by} · ${when(open.startedAt)}`}>
          <RunReport run={open} compact />
        </Block>
        {stoppedUn && (
          <Block label={`The un-churn · ${stoppedUn.by} · ${when(stoppedUn.startedAt)}`}>
            <RunReport run={stoppedUn} compact />
          </Block>
        )}
        {open.status === 'dns_skipped' && p.siteRepo && !stoppedUn && (
          <WarnBox
            text={`${open.domain} isn’t redirecting: its DNS isn’t in Genisys’s Porkbun account. Redirect the site puts the 302 in the site’s own code (${p.siteRepo}) and publishes it in Lovable; Un-churn takes it out again.`}
          />
        )}
        {open.status !== 'running' && stoppedUn?.status !== 'running' && (
          <Block label={open.status === 'failed' ? 'Undo puts back' : 'Un-churn puts back'}>
            {u?.error ? <ErrorBox text={u.error} /> : u?.plan ? <UnchurnList preview={p} /> : null}
          </Block>
        )}
        {open.status !== 'running' && (open.log as { forwardsAdded?: { permanent?: boolean }[] } | undefined)?.forwardsAdded?.some((f) => f.permanent) ? <CacheNote /> : null}
      </>
    )
    footer = (
      <>
        {close}
        {(u?.error || (u?.plan?.unknown.length ?? 0) > 0) && <LookAgain preview={preview} />}
        {open.status === 'failed' && !stoppedUn && (
          <SecondaryButton onClick={() => retry(open.id)} disabled={busy} icon={RotateCcw}>
            Try the churn again
          </SecondaryButton>
        )}
        {open.status === 'dns_skipped' && !stoppedUn && p.siteRepo && (
          <SecondaryButton onClick={() => retry(open.id)} disabled={busy} icon={UserMinus}>
            Redirect the site
          </SecondaryButton>
        )}
        {open.status !== 'running' && stoppedUn?.status !== 'running' && (
          <PrimaryButton onClick={unchurn} busy={busy} disabled={blocked} icon={Undo2} tone="neutral">
            {stoppedUn ? 'Try the un-churn again' : open.status === 'failed' ? 'Undo the churn' : 'Un-churn'}
          </PrimaryButton>
        )}
      </>
    )
  } else {
    // ---- The confirmation ------------------------------------------------------
    // A domain Porkbun couldn't be read for is still one the churn would redirect (once it can be read).
    const dns = !!p.plan || !!p.error || !!p.siteRepo
    title = `Churn ${p.client.name}?`
    body = (
      <>
        <ChurnList preview={p} />
        <label className="mt-1 flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-surface px-3 py-2.5">
          <input type="checkbox" checked={canceled} onChange={(e) => setCanceled(e.target.checked)} disabled={busy} className="mt-0.5 h-4 w-4 accent-[var(--destructive)]" />
          <span>
            <span className="block text-[13px] font-medium">This client canceled</span>
            <span className="block text-xs text-muted-foreground">
              Only for a client who has actually canceled. Never press it as a test: to try it, use a Porkbun sandbox key (pk1_sb_…) or a test domain.
            </span>
          </span>
        </label>
      </>
    )
    footer = (
      <>
        {close}
        {p.error && <LookAgain preview={preview} />}
        <PrimaryButton onClick={churn} busy={busy} disabled={!canceled || !!p.error || preview.isFetching} icon={UserMinus}>
          {dns ? 'Churn and redirect' : 'Mark churned'}
        </PrimaryButton>
      </>
    )
  }

  const history = p?.runs ?? []
  return (
    // Not click-to-close: a stray click shouldn't lose the report of what was changed.
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/60 p-4 pt-[8vh] backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-label={title} className="flex w-full max-w-xl flex-col gap-4 rounded-xl border border-border bg-popover p-6 text-popover-foreground shadow-pop">
        <div className="flex items-start gap-3">
          <div className="rounded-lg bg-destructive/10 p-2">
            <UserMinus className="h-5 w-5 text-destructive" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="text-base font-semibold">{title}</h3>
            {p && !run && (
              <p className="mt-1 text-xs text-muted-foreground">
                {p.domain ? (
                  <>
                    Domain <span className="font-mono text-foreground">{p.domain}</span>
                    {p.domainSource ? ` (${domainSourceWords(p.domainSource)})` : ''}
                  </>
                ) : (
                  'No domain of their own on record'
                )}
                {' · '}Status {lifecycleLabel(p.client.lifecycle)}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-col gap-3 text-[13px]">{body}</div>

        {busy && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> Working… keep this open until it finishes.
          </p>
        )}
        {error && <ErrorBox text={error} />}

        <div className="flex flex-wrap justify-end gap-2">{footer}</div>

        {history.length > 0 && <History runs={history} />}
      </div>
    </div>
  )
}

function reportTitle(run: ChurnRunView, name: string): string {
  if (run.kind === 'unchurn') return run.status === 'done' ? `Un-churned ${name}` : run.status === 'running' ? `Un-churning ${name}…` : `Un-churn stopped partway`
  if (run.status === 'done') return `Churned ${name}`
  if (run.status === 'dns_skipped') return `Churned ${name}: DNS unchanged`
  if (run.status === 'running') return `Churning ${name}…`
  return 'Churn stopped partway'
}

/* -------------------------------------------------------------------------- */

function ChurnList({ preview: p }: { preview: ChurnPreview }) {
  const plan = p.plan
  const d = p.domain ?? ''
  return (
    <>
      <Block label="Status">
        {p.client.lifecycle === 'churned'
          ? 'Already Churned: it stays Churned.'
          : `${lifecycleLabel(p.client.lifecycle)} → Churned. They move to the Churned section, and as Churned always does: their logins are locked (Genisys OS, its phone app and the old client portal); calls and texts to their Genisys OS number stop forwarding to their phone; their automations and appointment notices send nothing, to leads or to them; and texts from their phone (photos, DONE, replies to leads) do nothing. Calls and texts still land in their inbox. Un-churn turns all of it back on.`}
      </Block>

      <Block label="Nameservers">
        {!p.domain ? (
          <p>{p.domainNote}</p>
        ) : p.error ? (
          <ErrorBox text={p.error} />
        ) : p.nsWarning ? (
          <WarnBox text={p.nsWarning} />
        ) : p.nameservers ? (
          <p className="flex items-start gap-1.5">
            <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
            <span>
              Porkbun’s: <span className="font-mono text-[12px]">{p.nameservers.nameservers.join(', ')}</span>
            </span>
          </p>
        ) : null}
      </Block>

      {plan && (
        <>
          <Block label={`Removed from ${d} and www`}>
            {plan.remove.length ? (
              <RecordList records={plan.remove} />
            ) : (
              <p className="text-muted-foreground">Nothing: no A, AAAA, CNAME or ALIAS records there.</p>
            )}
            {plan.remove.length > 0 && <p className="mt-1 text-xs text-muted-foreground">Saved in full first, so Un-churn can put them back.</p>}
          </Block>
          {plan.replaceForwards.length > 0 && (
            <Block label="Redirects taken off (they go somewhere else now)">
              <ul className="flex flex-col gap-0.5 font-mono text-[12px]">
                {plan.replaceForwards.map((f) => (
                  <li key={f.id}>{describeForward(f, d)}</li>
                ))}
              </ul>
            </Block>
          )}
          <Block label="Redirects added">
            <ul className="flex flex-col gap-0.5 font-mono text-[12px]">
              {SITE_HOSTS.map((h) => (
                <li key={h || '@'}>
                  {plan.addForwards.includes(h) ? `${redirectCode(REDIRECT.permanent)} ${fqdn(d, h)} → ${REDIRECT_TO}` : <span className="text-muted-foreground">{fqdn(d, h)} already redirects there</span>}
                </li>
              ))}
            </ul>
            <p className="mt-1 text-xs text-muted-foreground">
              {`Temporary (302), the address only (no path), not for other subdomains. Google can keep their pages in search, and browsers don’t hold on to it, so Un-churn reaches every visitor at once.`}
            </p>
          </Block>
          <Block label="Left alone">
            {plan.keep.length > 0 && <RecordList records={plan.keep} />}
            <p className={cn('text-xs text-muted-foreground', plan.keep.length > 0 && 'mt-1')}>
              Mail (MX), SPF, DKIM and verification (TXT), and every other name on {d}.
            </p>
          </Block>
        </>
      )}

      {!plan && p.siteRepo && (
        <Block label="Redirect added in the site’s code">
          <p className="font-mono text-[12px]">{`${redirectCode(REDIRECT.permanent)} ${d} → ${REDIRECT_TO}`}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            {`A few lines at the top of src/server.ts in ${p.siteRepo}, merged and published in Lovable (the Hub finishes publishing and checks ${d} within minutes). Same 302 as a DNS redirect. Its lovable.app address still shows the site. Un-churn takes the lines out.`}
          </p>
        </Block>
      )}

      {p.others.length > 0 && (
        <p className="text-xs text-muted-foreground">
          Not touched: <span className="font-mono">{p.others.join(', ')}</span> (their other domains in Genisys OS).
        </p>
      )}

      <Block label="Stays in place">
        {p.siteRepo && !plan ? 'Everything in the Hub, and the rest of their site’s code. Nothing is deleted.' : 'Their site in Lovable, its GitHub repo and everything in the Hub. Nothing is deleted.'}
      </Block>

      {p.warnings.length > 0 && <PorkbunWarnings warnings={p.warnings.map((text) => ({ at: '', call: 'Reading the redirects', text }))} />}
    </>
  )
}

function UnchurnList({ preview: p }: { preview: ChurnPreview }) {
  const plan = p.unchurn?.plan
  if (!plan) return null
  const d = (p.open?.log as { domain?: string | null } | undefined)?.domain ?? ''
  const site = (p.open?.log as { site?: { inCode?: boolean; action?: string; repo?: string | null } | null } | undefined)?.site
  const siteOut = !!site?.inCode && site.action === 'add'
  const nothing = !plan.deleteForwards.length && !plan.clear.length && !plan.restore.length && !plan.reAddForwards.length && !plan.lifecycle && !siteOut
  return (
    <div className="flex flex-col gap-2">
      {plan.unknown.length > 0 && (
        <WarnBox
          text={`${d} has records the churn didn’t make: ${plan.unknown.map(describeRecord).join('; ')}. Un-churn won’t put the old records back next to them. Remove them in Porkbun first (or leave the domain as it is).`}
        />
      )}
      <ul className="flex flex-col gap-1 text-[13px]">
        {plan.deleteForwards.map((f) => (
          <li key={`f${f.id}`}>
            Take off the redirect <span className="font-mono text-[12px]">{describeForward(f, d)}</span>
          </li>
        ))}
        {plan.clear.map((r) => (
          <li key={`c${r.id}`}>
            Clear <span className="font-mono text-[12px]">{describeRecord(r)}</span> (made by the redirect)
          </li>
        ))}
        {plan.restore.map((r) => (
          <li key={`r${r.id}`}>
            Put back <span className="font-mono text-[12px]">{describeRecord(r)}</span>
          </li>
        ))}
        {plan.alreadyThere.map((r) => (
          <li key={`a${r.id}`} className="text-muted-foreground">
            Already there: <span className="font-mono text-[12px]">{describeRecord(r)}</span>
          </li>
        ))}
        {siteOut && (
          <li>
            Take the 302 out of the site’s code{site?.repo ? <span className="font-mono text-[12px]"> ({site.repo})</span> : null} and publish it in Lovable, so {d} shows their site again
          </li>
        )}
        {plan.reAddForwards.map((f) => (
          <li key={`g${f.id}`}>
            Put back the redirect <span className="font-mono text-[12px]">{describeForward(f, d)}</span>
          </li>
        ))}
        {plan.lifecycle ? (
          <li>
            {`Status ${lifecycleLabel(plan.lifecycle.from)} → ${lifecycleLabel(plan.lifecycle.to)}: their logins work again, calls and texts forward to their phone again, and their automations, notices and text commands work again`}
          </li>
        ) : plan.lifecycleNote ? (
          <li className="text-muted-foreground">{plan.lifecycleNote}</li>
        ) : null}
        {nothing && <li className="text-muted-foreground">Nothing left to put back.</li>}
      </ul>
    </div>
  )
}

function RecordList({ records }: { records: ChurnRecord[] }) {
  return (
    <ul className="flex flex-col gap-0.5 font-mono text-[12px]">
      {records.map((r) => (
        <li key={r.id} className="break-all">
          {describeRecord(r)}
          <span className="text-muted-foreground">
            {r.ttl ? ` · TTL ${r.ttl}` : ''}
            {r.notes ? ` · ${r.notes}` : ''}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** A run, item by item (✓ done, ✕ not), with Porkbun's warnings word for word and where it stopped. */
function RunReport({ run, compact }: { run: ChurnRunView; compact?: boolean }) {
  const items = runChecklist(run)
  const log = run.log as { warnings?: ChurnWarning[] }
  const tries = retriesOf(run)
  return (
    <div className="flex flex-col gap-2">
      {!compact && (
        <p className="text-xs text-muted-foreground">
          {run.kind === 'churn' ? 'Churn' : 'Un-churn'} by {run.by} · {when(run.startedAt)}
        </p>
      )}
      {tries.length > 0 && (
        <p className="text-xs text-muted-foreground">Tried again by {tries.map((t) => `${t.by} · ${when(t.at)}`).join('; ')}</p>
      )}
      <ul className="flex flex-col gap-1">
        {items.map((it, i) => (
          <li key={i} className="flex items-start gap-1.5">
            {it.ok ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" />}
            <span className="break-words">{it.text}</span>
          </li>
        ))}
      </ul>
      {run.error && <ErrorBox text={run.error} />}
      {(log.warnings?.length ?? 0) > 0 && <PorkbunWarnings warnings={log.warnings!} />}
    </div>
  )
}

function PorkbunWarnings({ warnings }: { warnings: ChurnWarning[] }) {
  return (
    <div className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2">
      <p className="eyebrow mb-1 text-warning">Porkbun’s warnings, word for word</p>
      <ul className="flex flex-col gap-1">
        {warnings.map((w, i) => (
          <li key={i} className="text-[12px]">
            <span className="font-mono">{w.text}</span>
            <span className="text-muted-foreground"> · {w.call}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function History({ runs }: { runs: ChurnRunView[] }) {
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState<string | null>(null)
  return (
    <div className="border-t border-border pt-3">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex items-center gap-1.5 text-left">
        {open ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
        <span className="eyebrow text-muted-foreground">History · {runs.length}</span>
      </button>
      {open && (
        <ul className="mt-2 flex flex-col gap-1.5">
          {runs.map((r) => (
            <li key={r.id} className="rounded-lg border border-border-soft px-3 py-2">
              <button type="button" onClick={() => setShown((s) => (s === r.id ? null : r.id))} className="flex w-full items-center gap-2 text-left text-[12px]">
                <span className="font-medium">{r.kind === 'churn' ? 'Churn' : 'Un-churn'}</span>
                <span className={cn('eyebrow rounded px-1.5 py-0.5', r.status === 'failed' ? 'bg-warning/10 text-warning' : 'bg-muted text-muted-foreground')}>{statusWord(r)}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {r.by} · {when(r.startedAt)}
                  {r.domain ? ` · ${r.domain}` : ''}
                </span>
                {shown === r.id ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" /> : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />}
              </button>
              {shown === r.id && (
                <div className="mt-2 text-[12px]">
                  <RunReport run={r} compact />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function statusWord(r: ChurnRunView): string {
  if (r.status === 'running') return 'running'
  if (r.status === 'failed') return 'stopped partway'
  if (r.status === 'undone') return 'undone'
  if (r.kind === 'unchurn') return 'done'
  return r.status === 'dns_skipped' ? 'DNS unchanged' : 'done'
}

/* -------------------------------------------------------------------------- */

function Block({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="eyebrow mb-1 text-muted-foreground">{label}</p>
      <div>{children}</div>
    </div>
  )
}

/** Only for a churn from before 2026-12-18, which made permanent (301) redirects. */
function CacheNote() {
  return (
    <p className="text-xs text-muted-foreground">
      {`This churn made permanent (301) redirects, from before Churn switched to temporary ones. Browsers keep a 301 for a long time: anyone who visited while it was on may keep landing on ${REDIRECT_TO.replace('https://', '')} after an Un-churn, until they clear their browser’s cache.`}
    </p>
  )
}

function WarnBox({ text }: { text: string }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-[13px]">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
      <span>{text}</span>
    </p>
  )
}

function ErrorBox({ text }: { text: string }) {
  return (
    <p className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-[13px] text-destructive">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      <span className="break-words">{text}</span>
    </p>
  )
}

function PrimaryButton({
  onClick,
  busy,
  disabled,
  icon: Icon,
  tone = 'destructive',
  children,
}: {
  onClick: () => void
  busy: boolean
  disabled?: boolean
  icon: typeof UserMinus
  tone?: 'destructive' | 'neutral'
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy || disabled}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-[13px] font-medium transition disabled:opacity-50',
        tone === 'destructive' ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90' : 'bg-foreground text-background hover:bg-foreground/90',
      )}
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
      {children}
    </button>
  )
}

/** Read the domain at Porkbun again (after "Couldn’t read…"), without closing the dialog. */
function LookAgain({ preview }: { preview: { refetch: () => unknown; isFetching: boolean } }) {
  return (
    <SecondaryButton onClick={() => preview.refetch()} disabled={preview.isFetching} icon={RotateCcw}>
      Look again
    </SecondaryButton>
  )
}

function SecondaryButton({ onClick, disabled, icon: Icon, children }: { onClick: () => void; disabled?: boolean; icon: typeof UserMinus; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-2 text-[13px] font-medium text-foreground transition hover:bg-muted disabled:opacity-50"
    >
      <Icon className="h-3.5 w-3.5" />
      {children}
    </button>
  )
}
