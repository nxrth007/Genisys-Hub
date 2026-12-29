'use client'

import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Loader2, RotateCcw } from 'lucide-react'
import { postAction } from './confirm-dialog'

type Gone = { url: string; reason: string | null; lastLiveAt: string | null; goneSince: string | null }
type Row = { id: string; title: string; detail: string | null; logged: string | null; gone: Gone[]; occurredAt: string; source: string; loggedAt: string }
type Posts = { live: number; gone: number; unchecked: number; checkedAt: string | null }

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })

const slugOf = (url: string) => url.replace(/^.*\/blog\//, '')

/** The row's posts that are no longer on the client's site, one line per reason. */
function GonePosts({ gone }: { gone: Gone[] }) {
  const byReason = new Map<string, Gone[]>()
  for (const p of gone) byReason.set(p.reason ?? 'not on the site', [...(byReason.get(p.reason ?? 'not on the site') ?? []), p])
  return [...byReason].map(([reason, posts]) => {
    const seen = posts.map((p) => p.lastLiveAt).filter((x): x is string => !!x).sort().at(-1)
    return (
      <span key={reason} className="wrap-anywhere text-[11.5px] leading-snug text-amber-600 dark:text-amber-400">
        No longer live ({reason}
        {seen ? `, last seen ${day(seen)}` : ''}): {posts.map((p) => slugOf(p.url)).join(', ')}
      </span>
    )
  })
}

/** The detail without its "no longer live" part, which GonePosts shows with the reason. */
const withoutGone = (detail: string) => detail.split(' · ').filter((x) => !/^\d+ earlier blog posts? no longer live /.test(x)).join(' · ')

/** Links in a ledger detail, clickable; the rest as text. */
function Detail({ text, logged }: { text: string; logged: string | null }) {
  const parts = text.split(/(https?:\/\/[^\s,]+)/g)
  return (
    <span className="break-words text-[11.5px] leading-snug text-muted-foreground" title={logged ? `As first logged: ${logged}` : undefined}>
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
 * from their site repo daily; work outside the repo is logged through the API. Each blog post
 * is looked up on their site daily, and one that's gone is marked here and in the packet.
 */
export function SeoWorkCard({ clientId }: { clientId: string }) {
  const qc = useQueryClient()
  const key = ['seo-work', clientId]
  const q = useQuery<{ rows: Row[]; posts: Posts }>({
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
  const posts = q.data?.posts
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
          title="Copy new SEO commits from their site repo and check that every logged blog post is still on their site (both also run every day)"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Check now
        </button>
      </div>
      <p className="text-[11.5px] leading-snug text-muted-foreground">
        On record for Stripe disputes: each row is hashed in the client’s service ledger and can’t be edited. Blog links show where each post is today.
      </p>
      {posts && posts.live + posts.gone + posts.unchecked > 0 && (
        <p className="text-[12px] text-foreground">
          {posts.live} blog post{posts.live === 1 ? '' : 's'} live on their site
          {posts.gone > 0 && <span className="text-amber-600 dark:text-amber-400">, {posts.gone} no longer live</span>}
          {posts.unchecked > 0 && <span className="text-muted-foreground">, {posts.unchecked} not checked yet</span>}
          {posts.checkedAt && <span className="text-muted-foreground"> · checked {day(posts.checkedAt)}</span>}
        </p>
      )}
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
                {r.detail && <Detail text={withoutGone(r.detail)} logged={r.logged} />}
                {r.gone.length > 0 && <GonePosts gone={r.gone} />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
