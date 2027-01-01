'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { Fragment, useMemo, useState } from 'react'
import { ArrowRight, ChevronDown, Info, LifeBuoy, Play, Search, TriangleAlert, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Card, PageHeader } from '@/components/genisys-os/ui'
import { useHlViewer } from '@/components/genisys-os/viewer'
import { useOrigin } from '@/components/genisys-os/bits'
import { HELP_CONTACT, HELP_QUICK_START, HELP_TOPICS, helpEntryText, type HelpBlock, type HelpEntry, type HelpTopic, type HelpVideo } from '@/components/genisys-os/help-guide'

/**
 * The help guide behind the ? at the top right of Genisys OS (Alex,
 * 2026-12-18): how a client uses it, screen by screen, in plain words.
 * The words are in help-guide.ts; this page lays them out, with a search
 * that opens every answer it matches.
 */
export default function HelpPage() {
  const { accountId } = useParams<{ accountId: string }>()
  const viewer = useHlViewer()
  const base = `/genisys-os/${accountId}`
  const [q, setQ] = useState('')
  const [open, setOpen] = useState<Set<string>>(() => new Set())

  const needle = q.trim().toLowerCase()
  const topics = useMemo(() => {
    if (!needle) return HELP_TOPICS.map((t) => ({ topic: t, entries: t.entries }))
    const words = needle.split(/\s+/).filter(Boolean)
    return HELP_TOPICS.map((t) => ({
      topic: t,
      entries: t.entries.filter((e) => {
        const text = `${t.title} ${helpEntryText(e)}`.toLowerCase()
        return words.every((w) => text.includes(w))
      }),
    })).filter((x) => x.entries.length > 0)
  }, [needle])
  const matches = topics.reduce((n, t) => n + t.entries.length, 0)

  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-5 px-4 py-4 sm:px-6 sm:py-6">
      <PageHeader
        title="Help"
        description="How to use Genisys OS: every screen, your business number, and what to do when something looks off."
        actions={
          <Link href={`${base}/support?new=1`} className="gos-btn gos-btn-steel inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-md px-4 text-[13px] font-medium text-foreground">
            <LifeBuoy className="h-4 w-4" /> Ask the Genisys team
          </Link>
        }
      />

      {viewer.admin && (
        <p className="flex items-start gap-2 rounded-lg border border-border bg-surface px-3.5 py-2.5 text-[12.5px] text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          <span>This is the guide your clients see. It covers their screens only (Dashboard, Conversations, Calendars, Contacts, Opportunities) plus their business number; Settings, Automation and the rest stay with Genisys.</span>
        </p>
      )}

      <label className="flex h-11 items-center gap-2.5 gos-field rounded-md px-3.5 text-[14px] text-muted-foreground">
        <Search className="h-4 w-4 shrink-0" />
        <input
          type="search"
          value={q}
          onChange={(e) => {
            setQ(e.target.value)
            // While searching every match starts open (and a click folds one shut), so start fresh each time.
            setOpen(new Set())
          }}
          placeholder="Search help, e.g. missed call, review, password, notifications"
          className="w-full bg-transparent text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        />
        {q && (
          <button
            type="button"
            onClick={() => {
              setQ('')
              setOpen(new Set())
            }}
            className="grid h-7 w-7 shrink-0 place-items-center rounded-md transition hover:bg-muted hover:text-foreground" aria-label="Clear search">
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </label>

      {!needle && <QuickStart base={base} />}

      <div className="grid gap-6 lg:grid-cols-[210px_minmax(0,1fr)]">
        <TopicNav topics={topics.map((t) => t.topic)} />

        <div className="flex min-w-0 flex-col gap-5">
          {needle && (
            <p className="text-[13px] text-muted-foreground">
              {matches ? `${matches} answer${matches === 1 ? '' : 's'} for “${q.trim()}”` : `Nothing matches “${q.trim()}”. Try a shorter word, or ask the Genisys team below.`}
            </p>
          )}
          {topics.map(({ topic, entries }) => (
            <TopicCard key={topic.id} topic={topic} entries={entries} base={base} open={open} searching={!!needle} onToggle={toggle} />
          ))}
          <ContactCard base={base} />
        </div>
      </div>
    </div>
  )
}

function QuickStart({ base }: { base: string }) {
  return (
    <Card className="p-4 sm:p-5">
      <p className="eyebrow text-primary">New here? Start with these</p>
      <ol className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
        {HELP_QUICK_START.map((s, i) => {
          const body = (
            <>
              <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary-soft font-mono text-[11px] font-semibold text-primary">{i + 1}</span>
              <span className="min-w-0">
                <span className="block text-[13.5px] font-medium text-foreground">{s.title}</span>
                <span className="mt-0.5 block text-[12.5px] leading-snug text-muted-foreground">{s.text}</span>
              </span>
            </>
          )
          const cls = 'flex h-full items-start gap-3 rounded-lg border border-border-soft px-3 py-2.5 transition'
          return (
            <li key={s.title}>
              {s.path ? (
                <Link href={`${base}/${s.path}`} className={cn(cls, 'hover:bg-muted')}>
                  {body}
                </Link>
              ) : s.anchor ? (
                <a href={`#${s.anchor}`} className={cn(cls, 'hover:bg-muted')}>
                  {body}
                </a>
              ) : (
                <div className={cls}>{body}</div>
              )}
            </li>
          )
        })}
      </ol>
    </Card>
  )
}

/** The topics down the left (a row of chips on a phone); each jumps to its card. */
function TopicNav({ topics }: { topics: HelpTopic[] }) {
  return (
    <nav aria-label="Help topics" className="lg:sticky lg:top-4 lg:self-start">
      <p className="eyebrow mb-2 hidden text-muted-foreground lg:block">Topics</p>
      <div className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-px">
        {topics.map((t) => {
          const Icon = t.icon
          return (
            <a
              key={t.id}
              href={`#${t.id}`}
              className="flex items-center gap-2 rounded-md border border-border bg-surface px-2.5 py-1.5 text-[12.5px] text-foreground/80 transition hover:bg-muted hover:text-foreground lg:border-0 lg:bg-transparent lg:py-1.5"
            >
              <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} />
              <span className="truncate">{t.title}</span>
            </a>
          )
        })}
      </div>
    </nav>
  )
}

function TopicCard({
  topic,
  entries,
  base,
  open,
  searching,
  onToggle,
}: {
  topic: HelpTopic
  entries: HelpEntry[]
  base: string
  /** The entries clicked: opened normally, folded shut while searching. */
  open: Set<string>
  searching: boolean
  onToggle: (id: string) => void
}) {
  const Icon = topic.icon
  return (
    <section id={topic.id} className="scroll-mt-4">
      <Card className="overflow-hidden">
        <div className="flex flex-wrap items-start gap-3 border-b border-border-soft px-4 py-4 sm:px-5">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg border border-border bg-surface text-primary">
            <Icon className="h-4 w-4" strokeWidth={1.75} />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-[16px] font-semibold text-foreground">{topic.title}</h2>
            <p className="mt-0.5 text-[13px] leading-relaxed text-muted-foreground">
              <Inline text={topic.blurb} />
            </p>
          </div>
          {topic.path && (
            <Link href={`${base}/${topic.path}`} className="flex shrink-0 items-center gap-1 self-center rounded-md px-2 py-1 text-[12.5px] font-medium text-primary transition hover:bg-primary-soft">
              Open {topic.pathLabel ?? topic.title}
              <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          )}
        </div>
        {topic.video && !searching && <VideoCard video={topic.video} />}
        <div className="divide-y divide-border-soft">
          {entries.map((e) => {
            // `open` holds the clicked ones: opened normally, folded shut while searching.
            const shown = searching ? !open.has(e.id) : open.has(e.id)
            return (
              <div key={e.id}>
                <button
                  type="button"
                  onClick={() => onToggle(e.id)}
                  aria-expanded={shown}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-[13.5px] text-foreground transition hover:bg-foreground/[0.03] sm:px-5"
                >
                  <span className="flex-1 font-medium">{e.q}</span>
                  <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition', shown && 'rotate-180')} />
                </button>
                {shown && (
                  <div className="flex flex-col gap-2.5 px-4 pb-4 text-[13.5px] leading-relaxed text-foreground/85 sm:px-5">
                    {e.a.map((b, i) => (
                      <Block key={i} block={b} />
                    ))}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      </Card>
    </section>
  )
}

/** The topic's walkthrough: full width on a phone, a phone-sized player on a bigger screen. */
function VideoCard({ video }: { video: HelpVideo }) {
  return (
    <div className="flex flex-col gap-2.5 border-b border-border-soft px-4 py-4 sm:px-5">
      <p className="flex items-center gap-2 text-[13.5px] font-medium text-foreground">
        <span className="grid h-6 w-6 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
          <Play className="h-3 w-3 translate-x-px" fill="currentColor" />
        </span>
        <span className="min-w-0 flex-1">Watch: {video.title}</span>
        <span className="shrink-0 font-mono text-[12px] text-muted-foreground">{video.duration}</span>
      </p>
      <video
        controls
        playsInline
        preload="metadata"
        poster={video.poster}
        aria-label={`Video: ${video.title}`}
        className="block aspect-[4/5] w-full max-w-[360px] rounded-xl border border-border bg-black object-contain"
      >
        <source src={video.src} type="video/mp4" />
      </video>
    </div>
  )
}

function Block({ block }: { block: HelpBlock }) {
  if (typeof block === 'string') {
    return (
      <p>
        <Inline text={block} />
      </p>
    )
  }
  if ('steps' in block) {
    return (
      <ol className="flex flex-col gap-1.5">
        {block.steps.map((s, i) => (
          <li key={i} className="flex gap-2.5">
            <span className="mt-[1px] grid h-5 w-5 shrink-0 place-items-center rounded-md bg-muted font-mono text-[10.5px] font-semibold text-muted-foreground">{i + 1}</span>
            <span className="min-w-0">
              <Inline text={s} />
            </span>
          </li>
        ))}
      </ol>
    )
  }
  if ('bullets' in block) {
    return (
      <ul className="flex flex-col gap-1.5">
        {block.bullets.map((s, i) => (
          <li key={i} className="flex gap-2.5">
            <span className="mt-[9px] h-1 w-1 shrink-0 rounded-full bg-muted-foreground" />
            <span className="min-w-0">
              <Inline text={s} />
            </span>
          </li>
        ))}
      </ul>
    )
  }
  if ('tip' in block) {
    return (
      <p className="flex gap-2 rounded-lg border border-primary/25 bg-primary-soft px-3 py-2 text-[13px]">
        <Info className="mt-[3px] h-3.5 w-3.5 shrink-0 text-primary" />
        <span>
          <Inline text={block.tip} />
        </span>
      </p>
    )
  }
  if ('warn' in block) {
    return (
      <p className="flex gap-2 gos-note border-l-warning px-3 py-2 text-[13px]">
        <TriangleAlert className="mt-[3px] h-3.5 w-3.5 shrink-0 text-warning" />
        <span>
          <Inline text={block.warn} />
        </span>
      </p>
    )
  }
  // A text message, as it looks on the phone.
  return (
    <div className="flex flex-col gap-1">
      {block.label && <span className="eyebrow text-muted-foreground">{block.label}</span>}
      <span className="w-fit max-w-full rounded-2xl rounded-bl-md bg-primary px-3.5 py-2 font-mono text-[12.5px] text-primary-foreground">{block.text}</span>
    </div>
  )
}

/** **words** in the guide are what's on the screen: a button, a tab, a label. {login} is this Hub's sign-in page. */
function Inline({ text }: { text: string }) {
  const origin = useOrigin()
  const parts = text.replace(/\{login\}/g, `**${origin ? `${origin.replace(/^https?:\/\//, '')}/login` : 'the sign-in page'}**`).split(/\*\*(.+?)\*\*/g)
  return (
    <>
      {parts.map((p, i) =>
        i % 2 ? (
          <strong key={i} className="font-semibold text-foreground">
            {p}
          </strong>
        ) : (
          <Fragment key={i}>{p}</Fragment>
        ),
      )}
    </>
  )
}

function ContactCard({ base }: { base: string }) {
  return (
    <Card className="px-4 py-4 sm:px-5">
      <p className="text-[15px] font-semibold text-foreground">Still stuck?</p>
      <p className="mt-1 text-[13px] leading-relaxed text-muted-foreground">
        Send the Genisys team a ticket: changes to your website, your number, where calls ring, or anything in here that doesn’t make sense. You’ll see our answer in Support.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <Link href={`${base}/support?new=1`} className="gos-btn gos-btn-primary inline-flex items-center rounded-md px-3 py-1.5 text-[13px] font-medium">
          Send a ticket
        </Link>
        <a href={`mailto:${HELP_CONTACT.email}`} className="rounded-md border border-border bg-surface px-3 py-1.5 text-[13px] text-foreground transition hover:bg-muted">
          Email {HELP_CONTACT.email}
        </a>
        <a href={`sms:${HELP_CONTACT.phone}`} className="rounded-md border border-border bg-surface px-3 py-1.5 text-[13px] text-foreground transition hover:bg-muted">
          Text {HELP_CONTACT.phoneLabel}
        </a>
      </div>
    </Card>
  )
}
