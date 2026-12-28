'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowUpRight, Check, Loader2 } from 'lucide-react'
import { Button, Input, Textarea } from '@/components/genisys-os/ui'
import type { PublicKeep } from '@/lib/keep/pages'
import { KEEP_TERMS_URL } from '@/lib/keep/plan'
import { cn } from '@/lib/utils'

type Send = (body: Record<string, unknown>) => Promise<boolean>

/** A client's private page, top to bottom: their site, what it has done, what we've done, and the question. */
export function KeepView({ token, page, preview }: { token: string; page: PublicKeep; preview: boolean }) {
  const router = useRouter()
  const { shown, answer } = page
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const counted = useRef(false)
  const url = `/api/public/keep/${token}`

  useEffect(() => {
    if (counted.current || preview) return
    counted.current = true
    fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"opened":true}' }).catch(() => {})
  }, [url, preview])

  const send: Send = async (body) => {
    if (busy) return false
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setError(data.error ?? 'That didn’t save. Try again.')
        return false
      }
      router.refresh()
      return true
    } catch {
      setError('That didn’t save. Check your connection and try again.')
      return false
    } finally {
      setBusy(false)
    }
  }

  return (
    // h-auto!: on phones Genisys OS's own shell is held to the screen's height (globals.css); this page scrolls.
    <div className="gos-app h-auto! min-h-dvh text-foreground">
      {preview && (
        <p className="border-b border-border bg-background px-5 py-2.5 text-center text-[13px] text-muted-foreground">
          Preview. You’re signed in as Genisys, so this visit isn’t counted and the answer buttons are off.
        </p>
      )}
      <main className="mx-auto w-full max-w-[680px] px-5 pb-20 pt-10 sm:pt-16">
        <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
          <i className="gos-diamond" />
          Private page for {shown.business}
        </p>
        <h1 className="gos-title mt-5 text-[clamp(38px,11vw,64px)]">{shown.firstName ? `Here’s your site, ${shown.firstName}` : 'Here’s your site'}</h1>
        <p className="mt-4 max-w-[52ch] text-[16px] leading-relaxed text-muted-foreground">
          {answer?.yes ? 'This is what we’ve built for you and what it has done so far.' : 'This is what we’ve built for you and what it has done so far. At the bottom, tell us if you’d like to keep it.'}
        </p>

        {shown.site && <SitePreview site={shown.site} />}

        {shown.figures.length > 0 && (
          <Section title="So far">
            <dl className="border-t border-border">
              {shown.figures.map((f) => (
                <div key={f.text} className="flex items-baseline gap-5 border-b border-border py-4">
                  <dt className="gos-figure w-[96px] shrink-0 text-[34px] sm:w-[132px] sm:text-[44px]">{f.figure}</dt>
                  <dd className="text-[16px] leading-snug">{f.text}</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}

        {shown.people.length > 0 && (
          <Section title="Who reached out">
            <ul className="border-t border-border">
              {shown.people.map((p, i) => (
                <li key={i} className="flex items-baseline justify-between gap-4 border-b border-border py-3 text-[15px]">
                  <span className="font-medium">{p.name}</span>
                  <span className="ml-auto text-muted-foreground">{p.how}</span>
                  <span className="w-[58px] text-right tabular-nums text-muted-foreground">{p.on}</span>
                </li>
              ))}
            </ul>
            {shown.morePeople > 0 && <p className="mt-3 text-[14px] text-muted-foreground">and {shown.morePeople} more</p>}
          </Section>
        )}

        {shown.work.length > 0 && (
          <Section title="What we’ve done">
            <Ticks items={shown.work} />
          </Section>
        )}

        {answer?.yes ? <Agreed page={page} /> : <Offer page={page} preview={preview} busy={busy} error={error} send={send} clear={() => setError(null)} />}

        <p className="mt-10 text-[13.5px] leading-relaxed text-muted-foreground">
          Questions? Text <a className="text-foreground underline underline-offset-4" href="sms:+16038034828">(603) 803-4828</a> or email{' '}
          <a className="text-foreground underline underline-offset-4" href="mailto:ethan@leadgenisys.com">ethan@leadgenisys.com</a>.
          <br />
          Lead Genisys LLC
        </p>
      </main>
    </div>
  )
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-12">
      <h2 className="mb-3 text-[17px] font-semibold">{title}</h2>
      {children}
    </section>
  )
}

export function Ticks({ items }: { items: readonly string[] }) {
  return (
    <ul className="grid gap-2.5">
      {items.map((t) => (
        <li key={t} className="flex gap-3 text-[15px] leading-snug">
          <Check className="mt-[3px] h-4 w-4 shrink-0" strokeWidth={2.4} />
          {t}
        </li>
      ))}
    </ul>
  )
}

/** The width the site is drawn at before it's shrunk to fit: its computer layout. */
const DRAWN = 1280
const SHAPE = 0.62

/** Their real site, live and shrunk to fit. Only a picture to look at: the link opens it. */
export function SitePreview({ site }: { site: { href: string; host: string } }) {
  const box = useRef<HTMLDivElement>(null)
  const [scale, setScale] = useState(0)
  const [seen, setSeen] = useState(false)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const fit = new ResizeObserver(() => setScale(el.clientWidth / DRAWN))
    fit.observe(el)
    return () => fit.disconnect()
  }, [])
  return (
    <div className="gos-brackets mt-9">
      <a href={site.href} target="_blank" rel="noreferrer" className="gos-slab group block border border-border">
        <span className="flex items-center gap-2.5 border-b border-border px-4 py-3 text-[14px]">
          <i className="gos-pip text-success" />
          <span className="min-w-0 truncate font-medium">{site.host}</span>
          <span className="ml-auto inline-flex shrink-0 items-center gap-1 text-muted-foreground transition group-hover:text-foreground">
            Open <ArrowUpRight className="h-4 w-4" />
          </span>
        </span>
        <span ref={box} className="relative block overflow-hidden" style={{ paddingBottom: `${SHAPE * 100}%` }}>
          {/* Behind it, for the moment before it loads (or if it never does). */}
          <span className="absolute inset-0 grid place-items-center px-6 text-center text-[clamp(20px,6vw,34px)]" aria-hidden>
            <span className="gos-title">{site.host}</span>
          </span>
          {scale > 0 && (
            <iframe
              src={site.href}
              title={`Preview of ${site.host}`}
              tabIndex={-1}
              aria-hidden
              sandbox="allow-scripts allow-same-origin"
              onLoad={() => setSeen(true)}
              className={cn('pointer-events-none absolute left-0 top-0 origin-top-left border-0 bg-white transition-opacity duration-700', seen ? 'opacity-100' : 'opacity-0')}
              style={{ width: DRAWN, height: DRAWN * SHAPE, transform: `scale(${scale})` }}
            />
          )}
        </span>
      </a>
    </div>
  )
}

function Price({ page }: { page: PublicKeep }) {
  return (
    <p className="flex items-baseline gap-2">
      <span className="gos-figure text-[56px]">{page.price}</span>
      <span className="text-[17px] text-muted-foreground">a month</span>
    </p>
  )
}

function Offer({ page, preview, busy, error, send, clear }: { page: PublicKeep; preview: boolean; busy: boolean; error: string | null; send: Send; clear: () => void }) {
  const [name, setName] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [note, setNote] = useState('')
  const [no, setNo] = useState(false)
  const saidNo = page.answer && !page.answer.yes
  const [back, setBack] = useState(false)

  if (saidNo && !back) {
    return (
      <section className="gos-slab gos-brackets mt-14 border border-border p-6 sm:p-8" aria-live="polite">
        <h2 className="gos-title text-[30px]">Thanks for telling us</h2>
        <p className="mt-4 text-[15px] leading-relaxed text-muted-foreground">You told us on {page.answer!.at} that you don’t want to keep it. We’ve let the team know.</p>
        <Button variant="secondary" className="mt-6 h-12 px-5 text-[15px]" onClick={() => setBack(true)}>
          I changed my mind
        </Button>
      </section>
    )
  }

  return (
    <section className="gos-slab gos-brackets mt-14 border border-border p-6 sm:p-8">
      <h2 className="text-[17px] font-semibold">Keep it going</h2>
      <div className="mt-3">
        <Price page={page} />
      </div>
      <p className="mt-3 text-[15px] leading-relaxed">{page.starts}</p>
      <div className="mt-6 border-t border-border pt-6">
        <Ticks items={page.includes} />
      </div>

      {no ? (
        <form
          className="mt-7 border-t border-border pt-6"
          onSubmit={(e) => {
            e.preventDefault()
            void send({ answer: 'no', note })
          }}
        >
          <label htmlFor="keep-note" className="text-[15px] font-medium">
            Anything you’d like us to know?
          </label>
          <Textarea id="keep-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} placeholder="You can leave this blank" className="mt-2 text-[16px]" />
          <Problem error={error} />
          <div className="mt-4 flex flex-wrap gap-3">
            <Button type="submit" variant="primary" disabled={busy || preview} className="h-12 px-5 text-[15px]">
              {busy && <Loader2 className="h-4 w-4 animate-spin" />}I don’t want to keep it
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="h-12 px-5 text-[15px]"
              onClick={() => {
                setNo(false)
                clear()
              }}
            >
              Go back
            </Button>
          </div>
        </form>
      ) : (
        <form
          className="mt-7 border-t border-border pt-6"
          onSubmit={(e) => {
            e.preventDefault()
            void send({ answer: 'yes', name, agreed, termsId: page.termsId })
          }}
        >
          <h3 className="text-[15px] font-medium">What you’re agreeing to</h3>
          <Terms lines={page.terms} />
          <label htmlFor="keep-name" className="mt-6 block text-[15px] font-medium">
            Your full name
          </label>
          <Input id="keep-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} required className="mt-2 h-12 text-[16px]" />
          <label className="mt-4 flex cursor-pointer items-start gap-3 text-[15px] leading-snug">
            <input type="checkbox" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} required className="mt-0.5 !h-5 !w-5" />
            <span>
              I agree to the above, and to {page.price} a month for {page.shown.business}.
            </span>
          </label>
          <Problem error={error} />
          <Button type="submit" variant="primary" disabled={busy || preview} className="mt-6 h-14 w-full text-[17px]">
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}I agree, keep it going
          </Button>
          <p className="mt-4 text-center">
            <button
              type="button"
              className="px-3 py-2 text-[14px] text-muted-foreground underline underline-offset-4 hover:text-foreground"
              onClick={() => {
                setNo(true)
                clear()
              }}
            >
              I don’t want to keep it
            </button>
          </p>
        </form>
      )}
    </section>
  )
}

function Terms({ lines }: { lines: string[] }) {
  return (
    <div className="mt-2 grid gap-2 text-[14px] leading-relaxed text-muted-foreground">
      {lines.map((l) => (
        // The phone number never splits across two lines.
        <p key={l}>{l.replace('(603) 803-4828', '(603)\u00a0803\u20114828')}</p>
      ))}
      <p>
        Our{' '}
        <a href={KEEP_TERMS_URL} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
          full terms
        </a>{' '}
        are on our website.
      </p>
    </div>
  )
}

function Problem({ error }: { error: string | null }) {
  return error ? (
    <p role="alert" className="gos-note mt-4 px-3.5 py-3 text-[14px] text-destructive">
      {error}
    </p>
  ) : null
}

function Agreed({ page }: { page: PublicKeep }) {
  const a = page.answer!
  return (
    <section className="gos-slab gos-brackets mt-14 border border-border p-6 sm:p-8" aria-live="polite">
      <h2 className="gos-title text-[34px]">You’re keeping it</h2>
      <p className="mt-4 text-[15px] leading-relaxed">
        {a.name} agreed on {a.at}.
      </p>
      <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">Nothing was charged. Next, we’ll send you a secure link to pay.</p>
      {a.terms && (
        <details className="mt-6 border-t border-border pt-4 text-[14px]">
          <summary className="cursor-pointer font-medium">What you agreed to</summary>
          <p className="mt-3 whitespace-pre-line leading-relaxed text-muted-foreground">{a.terms}</p>
        </details>
      )}
    </section>
  )
}
