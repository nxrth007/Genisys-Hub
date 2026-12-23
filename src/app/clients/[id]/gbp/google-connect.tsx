'use client'

import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Copy, Eye, Loader2, RefreshCw, Unplug } from 'lucide-react'
import type { ConnectView, SyncResult } from '@/lib/gbp-connect'

const btn = 'inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-xs font-medium transition hover:bg-muted disabled:opacity-50'
const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/** Step 5 on the board: the owner's Google connection, and what the Hub changed with it (src/lib/gbp-connect.ts). */
export function GoogleConnect({ clientId }: { clientId: string }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [note, setNote] = useState<string[]>([])
  const url = `/api/clients/${clientId}/gbp/google`
  const q = useQuery({
    queryKey: ['gbp-google', clientId],
    queryFn: async (): Promise<ConnectView> => {
      const res = await fetch(url, { cache: 'no-store' })
      if (!res.ok) throw new Error('Couldn’t load their Google connection')
      return res.json()
    },
  })
  const c = q.data

  async function act(action: string, extra: Record<string, unknown> = {}) {
    setBusy(action)
    setNote([])
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...extra }) })
      const out = (await res.json().catch(() => ({}))) as Partial<SyncResult> & { link?: string; error?: string | null }
      if (out.link) {
        await navigator.clipboard.writeText(out.link).catch(() => undefined)
        setNote([`Copied: ${out.link}`])
      } else if (out.did) {
        const lines = [...out.did, ...(out.left ?? []).map((l) => `Left alone: ${l}`), ...(out.error ? [out.error] : [])]
        setNote(lines.length ? [action === 'preview' ? 'An update would do this:' : 'Done:', ...lines] : ['Everything is already up to date.'])
      } else if (out.error) setNote([out.error])
      await q.refetch()
    } catch (err) {
      setNote([err instanceof Error ? err.message : String(err)])
    } finally {
      setBusy(null)
    }
  }
  const icon = (a: string, I: typeof Copy) => (busy === a ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <I className="h-3.5 w-3.5" />)
  const on = c && c.status !== 'disconnected'

  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
      <div>
        <h2 className="text-[14px] font-semibold">
          <span className="mr-2 font-mono text-muted-foreground">5</span>
          Connect Google
        </h2>
        <p className="text-[12px] text-muted-foreground">
          The owner signs in with Google once. The Hub then sets their website button, adds their services, towns and job photos, posts one update a week from their site’s guides, and emails them what changed.
        </p>
      </div>
      {q.error ? (
        <p className="text-[12.5px] text-destructive">{(q.error as Error).message}</p>
      ) : !c ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : (
        <>
          <p className="text-[13px]">
            {c.status === 'connected'
              ? `Connected${c.location ? `: ${[c.location.title, c.location.town].filter(Boolean).join(', ')}` : ''}${c.email ? ` (${c.email})` : ''}. ${c.lastSyncAt ? `Last checked ${day(c.lastSyncAt)}.` : 'Not checked yet.'}`
              : c.status === 'pick'
                ? 'Connected, but their account has more than one profile. They pick theirs on their page, or pick it here:'
                : c.status === 'broken'
                  ? 'Google ended the connection. Send them the link to connect again.'
                  : c.mode === 'off'
                    ? 'Switched off until Google approves us. The switch is on Google Profiles.'
                    : !c.app
                      ? 'The Vault needs “Google Profile App” and “Google Profile App Secret” first.'
                      : c.disconnectedAt
                        ? `Disconnected ${day(c.disconnectedAt)}.`
                        : 'Not connected. Copy the link and send it to the owner.'}
          </p>
          {c.trouble && <p className="text-[12.5px] text-warning">{c.trouble.text}</p>}
          {c.status === 'pick' && (
            <div className="flex flex-wrap gap-2">
              {c.choices.map((p) => (
                <button key={p.name} type="button" disabled={!!busy} onClick={() => act('pick', { name: p.name })} className={btn}>
                  {[p.title || 'No name', p.town].filter(Boolean).join(', ')}
                </button>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            {c.mode !== 'off' && c.app && c.status !== 'connected' && (
              <button type="button" disabled={!!busy} onClick={() => act('link')} className={btn}>
                {icon('link', Copy)} Copy their connect link
              </button>
            )}
            {c.status === 'connected' && c.mode !== 'off' && (
              <>
                <button type="button" disabled={!!busy} onClick={() => act('preview')} className={btn} title="Says what an update would change, and changes nothing">
                  {icon('preview', Eye)} Preview an update
                </button>
                <button type="button" disabled={!!busy} onClick={() => window.confirm('Update their Google profile now? The owner is emailed what changed.') && act('sync')} className={btn}>
                  {icon('sync', RefreshCw)} Update now
                </button>
              </>
            )}
            {on && (
              <button type="button" disabled={!!busy} onClick={() => window.confirm('End this connection? The Hub stops updating their profile, and the owner would have to sign in again.') && act('disconnect')} className={btn}>
                {icon('disconnect', Unplug)} Disconnect
              </button>
            )}
          </div>
          {note.length > 0 && (
            <ul className="flex flex-col gap-0.5 break-words text-[12.5px] text-muted-foreground">
              {note.map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          {on && c.left.length > 0 && !note.length && <p className="text-[12.5px] text-muted-foreground">Left alone: {c.left.join(' ')}</p>}
          {(c.changes.length > 0 || c.consent) && (
            <details className="text-[12px] text-muted-foreground">
              <summary className="cursor-pointer text-[12.5px]">What changed, and what they agreed to</summary>
              <ul className="mt-2 flex flex-col gap-0.5">
                {c.changes.map((h, i) => (
                  <li key={i}>
                    {day(h.at)}: {h.what}
                    {h.from ? ` (was ${h.from})` : ''}
                    {h.noticedAt ? '' : ' · owner not told yet'}
                  </li>
                ))}
              </ul>
              {c.consent && (
                <p className="mt-2">
                  Agreed {new Date(c.consent.at).toLocaleString()}: {c.consent.items.join(' ')}
                </p>
              )}
            </details>
          )}
        </>
      )}
    </section>
  )
}
