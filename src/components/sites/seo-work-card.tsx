'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, RotateCcw } from 'lucide-react'
import { postAction } from './confirm-dialog'

type Row = { id: string; title: string; detail: string | null; occurredAt: string; source: string; loggedAt: string }

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

/** Links in a ledger detail, clickable; the rest as text. */
function Detail({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s,]+)/g)
  return (
    <span className="break-words text-[11.5px] leading-snug text-muted-foreground">
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} target="_blank" rel="noopener noreferrer" className="hover:text-foreground hover:underline">
            {p.replace(/^https?:\/\/(www\.)?/, '').replace(/^github\.com\/[^/]+\/[^/]+\/commit\/([0-9a-f]{7})[0-9a-f]+$/, 'GitHub $1')}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </span>
  )
}

/**
 * The client's SEO work log: what we did for their search visibility, kept in the hashed
 * service ledger that Stripe dispute packets quote ("SEO work delivered"). Commits come in
 * from their site repo daily; work outside the repo is logged through the API.
 */
export function SeoWorkCard({ clientId }: { clientId: string }) {
  const qc = useQueryClient()
  const key = ['seo-work', clientId]
  const q = useQuery<{ rows: Row[] }>({
    queryKey: key,
    queryFn: async () => {
      const res = await fetch(`/api/clients/${clientId}/seo-work`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    },
  })
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  async function sync() {
    setBusy(true)
    setMsg(null)
    try {
      const r = await postAction(`/api/clients/${clientId}/seo-work`, { action: 'sync' })
      if (!r.ok) setMsg(r.reason)
      else setMsg(Number(r.data.added) ? `${r.data.added} new from the repo.` : 'Nothing new in the repo.')
      await qc.invalidateQueries({ queryKey: key })
    } finally {
      setBusy(false)
    }
  }
  const rows = q.data?.rows ?? []
  return (
    <section id="seo-work" className="flex scroll-mt-6 flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[14px] font-semibold text-foreground">
          SEO work log {rows.length > 0 && <span className="ml-1 text-[12px] font-normal text-muted-foreground">{rows.length}</span>}
        </h2>
        <button
          type="button"
          onClick={sync}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
          title="Copy new SEO commits from their site repo now (this also runs every day)"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Check repo
        </button>
      </div>
      <p className="text-[11.5px] leading-snug text-muted-foreground">
        On record for Stripe disputes: each row is hashed in the client’s service ledger and can’t be edited.
      </p>
      {msg && <p className="text-[12px] text-foreground">{msg}</p>}
      {q.isLoading ? (
        <p className="text-[12.5px] text-muted-foreground">Loading…</p>
      ) : q.isError ? (
        <p className="text-[12.5px] text-muted-foreground">Couldn’t load the log.</p>
      ) : rows.length === 0 ? (
        <p className="text-[12.5px] text-muted-foreground">No SEO work logged yet.</p>
      ) : (
        <ul className="flex max-h-[420px] flex-col overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className="grid grid-cols-[88px_1fr] gap-3 border-t border-border/60 py-2 first:border-t-0">
              <span className="text-[11.5px] tabular-nums text-muted-foreground">{day(r.occurredAt)}</span>
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[12.5px] text-foreground">{r.title}</span>
                {r.detail && <Detail text={r.detail} />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
