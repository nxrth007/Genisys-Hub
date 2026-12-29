'use client'

import { useEffect, useRef } from 'react'
import { ArrowUpRight } from 'lucide-react'
import { Section, SitePreview, Ticks } from '@/app/keep/[token]/keep-view'
import { KEEP_INCLUDES, KEEP_TERMS_URL, longDay, price } from '@/lib/keep/plan'
import type { InvoicePage } from '@/lib/renewals/page'
import { shortDay, spot } from '@/lib/renewals/plan'

/** A client's invoice, top to bottom: what they owe, their numbers, every piece of work, what comes next, and Pay again. */
export function InvoiceView({ token, page, staff }: { token: string; page: InvoicePage; staff: boolean }) {
  const { report: r, paid, words: w } = page
  const done = paid || !!w.savedFor
  const counted = useRef(false)
  useEffect(() => {
    if (counted.current || staff) return
    counted.current = true
    fetch(`/api/public/invoice/${token}`, { method: 'POST' }).catch(() => {})
  }, [token, staff])

  return (
    // h-auto!: on phones Genisys OS's own shell is held to the screen's height (globals.css); this page scrolls.
    <div className="gos-app h-auto! min-h-dvh text-foreground">
      {staff && (
        <p className="border-b border-border bg-background px-5 py-2.5 text-center text-[13px] text-muted-foreground">
          {page.draft ? 'Draft. It hasn’t gone out, so only Genisys can open it.' : 'You’re signed in as Genisys, so this visit isn’t counted.'}
        </p>
      )}
      <main className="mx-auto w-full max-w-[680px] px-5 pb-20 pt-10 sm:pt-16">
        <p className="eyebrow flex items-center gap-2.5 text-muted-foreground">
          <i className="gos-diamond" />
          Lead Genisys for {r.business}
        </p>
        <h1 className="gos-title mt-5 text-[clamp(34px,9vw,56px)]">{r.firstName ? `Here’s where things stand, ${r.firstName}` : 'Here’s where things stand'}</h1>
        <p className="mt-4 max-w-[52ch] text-[16px] leading-relaxed text-muted-foreground">
          {paid ? 'Thank you, your invoice is paid.' : w.savedFor ? 'Thank you, your card is saved.' : `${page.period}.`} Below is what we’ve done, what Google shows, and what we’re doing next.
        </p>

        {w.deal && !done && <p className="mt-5 max-w-[56ch] text-[17px] font-medium leading-relaxed">{w.deal}</p>}

        {done ? (
          <section className="gos-slab gos-brackets mt-9 border border-border p-6 sm:p-8">
            <h2 className="gos-title text-[30px]">{paid ? 'Paid' : 'You’re all set'}</h2>
            <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
              {!paid && w.savedFor ? `Your first payment is on ${longDay(w.savedFor)}. ` : ''}{w.deal ? '' : 'Your plan renews on its own each month. '}{w.cancel}
            </p>
          </section>
        ) : (
          <section className="gos-slab gos-brackets mt-9 border border-border p-6 sm:p-8">
            <div className="flex items-baseline justify-between gap-4">
              <h2 className="text-[17px] font-semibold">Your invoice</h2>
              <span className="text-[14px] text-muted-foreground">{longDay(page.dueOn)}</span>
            </div>
            <p className="mt-3 flex items-baseline gap-2">
              <span className="gos-figure text-[56px]">{price(w.cents)}</span>
              <span className="text-[17px] text-muted-foreground">
                {w.per}{w.was && <span className="ml-2 line-through">{w.was}</span>}
              </span>
            </p>
            {w.deal && (
              <dl className="mt-4 border-t border-border">
                {w.lines.map(([label, amount], i) => (
                  <div key={label} className={`flex items-baseline justify-between gap-5 border-b border-border py-2.5 text-[15px] ${i === w.lines.length - 1 ? 'font-semibold' : 'text-muted-foreground'}`}>
                    <dt>{label}</dt>
                    <dd className="shrink-0 tabular-nums">{amount}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Pay token={token} label={w.pay} />
            <p className="mt-4 text-[14px] leading-relaxed text-muted-foreground">{w.why}</p>
          </section>
        )}

        {page.figures.length > 0 && (
          <Section title="Your numbers so far">
            <dl className="border-t border-border">
              {page.figures.map((f) => (
                <div key={f.text} className="flex items-baseline gap-5 border-b border-border py-4">
                  <dt className="gos-figure w-[96px] shrink-0 text-[34px] sm:w-[132px] sm:text-[44px]">{f.figure}</dt>
                  <dd className="text-[16px] leading-snug">{f.text}</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}

        {r.searches.length > 0 && (
          <Section title="Searches you’re showing up for">
            <Rows rows={r.searches.map((s) => ({ text: s.query, side: spot(s.position) }))} />
            <p className="mt-3 text-[13.5px] text-muted-foreground">From Google’s own report: your average spot over the last 4 weeks.</p>
          </Section>
        )}

        {r.customers.latest.length > 0 && (
          <Section title="Who reached out">
            <Rows rows={r.customers.latest.map((p) => ({ text: `${p.name}, ${p.how.toLowerCase()}`, side: p.on }))} />
          </Section>
        )}

        {r.work.length > 0 && (
          <Section title="The SEO work we’ve done">
            <Rows rows={r.work.map((w) => ({ text: w.text, side: shortDay(w.on) }))} />
          </Section>
        )}

        {r.articles.length > 0 && (
          <Section title={r.articles.length === 1 ? 'The article on your site' : `The ${r.articles.length} articles on your site`}>
            <ul className="border-t border-border">
              {r.articles.map((a) => (
                <li key={a.url} className="border-b border-border">
                  <a href={a.url} target="_blank" rel="noreferrer" className="group flex items-baseline gap-4 py-3 text-[15px] leading-snug">
                    <span className="min-w-0 flex-1 underline-offset-4 group-hover:underline">{a.title}</span>
                    <ArrowUpRight className="h-4 w-4 shrink-0 self-center text-muted-foreground transition group-hover:text-foreground" />
                  </a>
                </li>
              ))}
            </ul>
          </Section>
        )}

        {w.app.length > 0 && (
          <Section title="What your Genisys OS app does for you">
            <Ticks items={w.app} />
          </Section>
        )}

        {w.keepGoing.length > 0 && !done && (
          <Section title="Why it pays to keep going">
            <Points items={w.keepGoing} />
          </Section>
        )}

        <Section title="Your website">
          <div className="-mt-6">
            <SitePreview site={r.site} />
          </div>
        </Section>

        <Section title="Our plan for the next month">
          <Points items={r.next} />
        </Section>

        <Section title={`What your ${price(w.cents)} covers`}>
          <Ticks items={KEEP_INCLUDES} />
        </Section>

        {!done && (
          <div className="mt-12">
            <Pay token={token} label={w.pay} />
            <p className="mt-4 text-[14px] leading-relaxed text-muted-foreground">
              {w.cancel} Our{' '}
              <a href={KEEP_TERMS_URL} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-4">
                full terms
              </a>{' '}
              are on our website.
            </p>
          </div>
        )}

        <p className="mt-10 text-[13.5px] leading-relaxed text-muted-foreground">
          Questions? Text <a className="text-foreground underline underline-offset-4" href="sms:+16038034828">(603) 803-4828</a> or email{' '}
          <a className="text-foreground underline underline-offset-4" href="mailto:alex@leadgenisys.com">alex@leadgenisys.com</a>.
          <br />
          Whop is the company that handles our payments, so you’ll see its name at checkout.
          <br />
          Lead Genisys LLC
        </p>
      </main>
    </div>
  )
}

function Pay({ token, label }: { token: string; label: string }) {
  return (
    <a href={`/invoice/${token}/pay`} className="gos-btn gos-btn-primary mt-5 flex h-14 w-full items-center justify-center rounded-md text-[17px] font-medium">
      {label}
    </a>
  )
}

function Points({ items }: { items: readonly { title: string; text: string }[] }) {
  return (
    <ol className="border-t border-border">
      {items.map((x, i) => (
        <li key={x.title} className="flex gap-5 border-b border-border py-5">
          <span className="gos-figure w-6 shrink-0 text-[24px] leading-none">{i + 1}</span>
          <span>
            <span className="block text-[16px] font-semibold leading-snug">{x.title}</span>
            <span className="mt-1.5 block text-[15px] leading-relaxed text-muted-foreground">{x.text}</span>
          </span>
        </li>
      ))}
    </ol>
  )
}

function Rows({ rows }: { rows: { text: string; side: string }[] }) {
  return (
    <ul className="border-t border-border">
      {rows.map((x, i) => (
        <li key={i} className="flex items-baseline justify-between gap-5 border-b border-border py-3 text-[15px] leading-snug">
          <span>{x.text}</span>
          <span className="shrink-0 whitespace-nowrap tabular-nums text-muted-foreground">{x.side}</span>
        </li>
      ))}
    </ul>
  )
}
