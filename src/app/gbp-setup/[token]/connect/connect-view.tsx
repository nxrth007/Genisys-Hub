'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowLeft, Check, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ConnectPage } from '@/lib/gbp-connect'

const PRIMARY =
  'inline-flex min-h-13 w-full items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 text-[16px] font-semibold text-white transition hover:bg-emerald-700 disabled:opacity-50'

/** Read the list, sign in with Google, done. Built for a phone: the link arrives by text. */
export function ConnectView({ token, page, problem, fromOs }: { token: string; page: ConnectPage; problem: string | null; /** Signed in to Genisys OS, which sent them here. */ fromOs: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState<string | null>(null)
  const asks = page.view === 'ready' || page.view === 'broken'
  // Why the last try didn't connect; it says nothing once one did.
  const [error, setError] = useState<string | null>(asks ? problem : null)
  const [choice, setChoice] = useState<string | null>(null)

  async function act(action: 'start' | 'pick' | 'disconnect', name?: string) {
    setBusy(action)
    setError(null)
    try {
      const res = await fetch(`/api/public/gbp/${token}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, name }) })
      const out = (await res.json().catch(() => ({}))) as { ok?: boolean; url?: string; error?: string }
      if (!res.ok || !out.ok) throw new Error(out.error || 'Something went wrong. Please try again.')
      if (out.url) return window.location.assign(out.url)
      router.replace(`/gbp-setup/${token}/connect`)
      router.refresh()
      setBusy(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setBusy(null)
    }
  }

  const spin = (a: string) => busy === a && <Loader2 className="h-5 w-5 animate-spin" />
  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className="mx-auto flex max-w-xl flex-col gap-6 px-4 pb-10 pt-6">
        {fromOs && (
          <Link href="/genisys-os" className="-mb-2 inline-flex min-h-11 items-center gap-1.5 self-start text-[14px] text-muted-foreground transition hover:text-foreground">
            <ArrowLeft className="h-4 w-4" /> Back to Genisys OS
          </Link>
        )}
        <header className="flex flex-col gap-2">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Genisys</p>
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight">
            {page.view === 'connected' ? 'Your Google profile is connected' : page.view === 'pick' ? 'Which one is this business?' : 'Connect your Google profile'}
          </h1>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            {page.view === 'connected'
              ? `We’ll keep ${page.profile || page.business} up to date on Google for you. There’s nothing else to do.`
              : page.view === 'pick'
                ? `Your Google account has more than one profile. Pick the one for ${page.business}.`
                : page.view === 'closed'
                  ? 'This isn’t open yet. We’ll text you when it is.'
                  : page.view === 'broken'
                    ? 'Google ended the connection, which happens after a password change. Connect once more and we’ll pick up where we left off.'
                    : `${page.first ? `Hi ${page.first}. ` : ''}Sign in with Google once and we’ll keep ${page.business} up to date there for you.`}
          </p>
        </header>

        {error && <p className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-3 text-[14.5px] leading-relaxed">{error}</p>}

        {page.view === 'pick' && (
          <div className="flex flex-col gap-2.5" role="radiogroup" aria-label="Your Google profiles">
            {page.choices.map((c) => (
              <button
                key={c.name}
                type="button"
                role="radio"
                aria-checked={choice === c.name}
                onClick={() => setChoice(c.name)}
                className={cn('flex min-h-14 items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-left transition', choice === c.name ? 'border-emerald-500 bg-emerald-500/10' : 'border-border bg-card hover:bg-muted')}
              >
                <span>
                  <span className="block text-[15.5px] font-medium">{c.title || 'No name'}</span>
                  {c.town && <span className="block text-[13.5px] text-muted-foreground">{c.town}</span>}
                </span>
                {choice === c.name && <Check className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={3} />}
              </button>
            ))}
            <button type="button" disabled={!choice || !!busy} onClick={() => choice && act('pick', choice)} className={cn(PRIMARY, 'mt-2')}>
              {spin('pick')} This is my business
            </button>
          </div>
        )}

        {page.view !== 'closed' && page.view !== 'pick' && (
          <section className="flex flex-col gap-4">
            <h2 className="text-[17px] font-semibold">{asks ? 'What you’re asking us to do' : 'What we keep up to date'}</h2>
            <ul className="flex flex-col gap-3.5">
              {page.items.map((i) => (
                <li key={i.title} className="flex gap-3">
                  <Check className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" strokeWidth={2.5} />
                  <span className="text-[15px] leading-relaxed">
                    <span className="font-medium">{i.title}.</span> <span className="text-muted-foreground">{i.detail}</span>
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex flex-col gap-1 text-[14px] leading-relaxed text-muted-foreground">
              {page.promises.map((p) => (
                <p key={p}>{p}</p>
              ))}
            </div>
          </section>
        )}

        {asks && (
          <div className="flex flex-col gap-3">
            <button type="button" disabled={!!busy} onClick={() => act('start')} className={PRIMARY}>
              {spin('start')} Agree and sign in with Google
            </button>
            <p className="text-[13.5px] leading-relaxed text-muted-foreground">
              Use the Google account that manages your listing. On Google’s screen, leave the Business Profile box ticked. Details are in our{' '}
              <a href="/hl/google-profile/privacy" target="_blank" className="underline underline-offset-2">
                privacy policy
              </a>
              .
            </p>
          </div>
        )}

        {(page.view === 'connected' || page.view === 'pick' || page.view === 'broken') && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4 text-[14px] text-muted-foreground">
            <span>{page.email ? `Connected as ${page.email}` : 'Connected'}</span>
            <button
              type="button"
              disabled={!!busy}
              onClick={() => window.confirm('Disconnect Genisys from your Google profile? Your profile stays as it is, and we stop updating it.') && act('disconnect')}
              className="inline-flex min-h-11 items-center gap-2 rounded-lg px-2 underline underline-offset-4 transition hover:text-foreground"
            >
              {spin('disconnect')} Disconnect
            </button>
          </div>
        )}

        <p className="text-center text-[13px] text-muted-foreground">Questions? Reply to our text or email.</p>
      </div>
    </main>
  )
}
