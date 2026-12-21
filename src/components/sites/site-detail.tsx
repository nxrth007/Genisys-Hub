'use client'

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { AppWindow, ArrowLeft, Check, Copy, ExternalLink, Flame, Folder, Hammer, Loader2, Phone, PhoneForwarded, MessageSquareShare, RotateCcw } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { GhlRegistrationView, SiteDetail } from '@/lib/sites'
import { flagLine, type GoogleVerdict } from '@/lib/seo/google-verdict'
import { cantTextYet } from '@/lib/ghl-number/census-plan'
import { SITE_STATUS_LABEL, siteHost, siteHref, textingLine } from '@/lib/site-status'
import { StatusBadge } from './sites-grid'
import { BuilderWindow, DomainCodeBox } from './builder-window'
import { ConfirmDialog, postAction } from './confirm-dialog'
import { DomainCard } from './domain-card'
import { ClientReportCard } from './client-report-card'
import { SiteUpdateButton } from './site-update-button'
import { SeoWorkCard } from './seo-work-card'
import { UploadsCard } from './uploads-card'
import { ChangeRequestsCard } from './change-requests-card'
import { RepoSelect, SiteLink, useRepoGuesses, type PickerClient, type RepoMatchClient } from '@/components/clients/site-repo-pickers'
import { StripeStatus } from '@/components/clients/subscriptions-panel'

/** "+18556762067" → "(855) 676-2067". */
function pretty(n: string | null | undefined): string {
  const d = (n ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : (n ?? '')
}

const STAGE_STYLE: Record<string, string> = {
  done: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  in_progress: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  blocked: 'bg-red-500/15 text-red-600 dark:text-red-400',
  pending: 'bg-muted text-muted-foreground',
  not_needed: 'bg-muted text-muted-foreground',
  none: 'text-muted-foreground/70',
}
const STAGE_WORD: Record<string, string> = { done: 'Done', in_progress: 'In progress', blocked: 'Blocked', pending: 'Not started', not_needed: 'Not needed', none: 'No record' }

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value)
          setCopied(true)
          setTimeout(() => setCopied(false), 1500)
        } catch {
          // Clipboard blocked: the value is on screen to copy by hand.
        }
      }}
      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-border px-2 py-1 text-[11.5px] font-medium text-muted-foreground transition hover:bg-muted hover:text-foreground"
      aria-label={`Copy ${label}`}
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
      {copied ? 'Copied' : 'Copy'}
    </button>
  )
}

function Card({ title, children, className, id }: { title: string; children: React.ReactNode; className?: string; id?: string }) {
  return (
    <section id={id} className={cn('flex flex-col gap-3 rounded-xl border border-border bg-card p-4', className)}>
      <h2 className="text-[14px] font-semibold text-foreground">{title}</h2>
      {children}
    </section>
  )
}

const REG_WORD: Record<string, string> = {
  none: 'Not started',
  waiting_site: 'Waits for the site',
  queued: 'Queued',
  review: 'Waiting for an OK',
  approved: 'Sending',
  submitted: 'Sent',
  held: 'On hold',
  needs_human: 'Stopped',
}
const REG_STYLE: Record<string, string> = {
  submitted: STAGE_STYLE.done,
  review: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  approved: STAGE_STYLE.in_progress,
  queued: STAGE_STYLE.in_progress,
  needs_human: STAGE_STYLE.blocked,
}
const STEP_TITLE: Record<number, string> = { 1: 'Business and contact', 2: 'Business location', 3: 'Messaging use case' }

function registrationLine(r: GhlRegistrationView): string {
  if (r.running) return 'The worker is filling GHL’s toll-free form now.'
  switch (r.state) {
    case 'waiting_site':
      return 'Waits for the site link: GHL’s reviewers check the live site.'
    case 'queued':
      return 'Queued: the worker fills GHL’s form next, then asks in the Office before sending.'
    case 'review':
      return 'Filled and stopped before sending. Echo is asking in the Office: Send it, or Not now.'
    case 'approved':
      return 'Approved: the worker fills the form again and sends it.'
    case 'submitted':
      return 'Sent to GHL. GHL says reviews can take up to 4–6 weeks.'
    case 'held':
      return 'On hold. Fill it again once the details are right.'
    case 'needs_human':
      return 'Stopped. Fix what it says, then fill it again.'
    default:
      return 'Starts by itself once the number is in GHL and the site link is in.'
  }
}

/** GHL's toll-free registration for a number in GHL: where it stands, what was filled, and pictures of the form. */
function GhlRegistrationCard({ clientId, r, canAct }: { clientId: string; r: GhlRegistrationView; canAct: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  async function fillAgain() {
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch('/api/office/approvals', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: r.jobId, kind: 'registration', decision: 'retry' }),
      })
      const out = (await res.json().catch(() => ({}))) as { detail?: string; error?: string }
      setMsg(res.ok ? out.detail || 'Queued.' : out.error || `HTTP ${res.status}`)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }
  const steps = [1, 2, 3].map((step) => ({ step, rows: r.rows.filter((x) => x.step === step) })).filter((x) => x.rows.length)
  const showDetail = !!r.detail && (r.state === 'needs_human' || r.state === 'held' || /changed|Dry-run/.test(r.detail))
  return (
    <Card title="Toll-free registration in GHL" id="ghl-registration" className="scroll-mt-6">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', r.running ? STAGE_STYLE.in_progress : (REG_STYLE[r.state] ?? STAGE_STYLE.pending))}>
          {r.running ? 'Filling now' : (REG_WORD[r.state] ?? r.state)}
        </span>
        {r.at && (
          <span className="text-[11.5px] text-muted-foreground" suppressHydrationWarning>
            Last run {new Date(r.at).toLocaleString()}
          </span>
        )}
      </div>
      <p className="text-[12.5px] text-foreground/90">{registrationLine(r)}</p>
      {showDetail && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12.5px] leading-snug">{r.detail}</p>}
      {steps.length > 0 && (
        <div className="flex flex-col gap-3">
          <p className="text-[11.5px] text-muted-foreground">
            What the Hub put in GHL’s form{r.state === 'submitted' ? '' : '. Send it sends exactly this; if the client’s details change first, Echo asks again'}:
          </p>
          {steps.map(({ step, rows }) => (
            <div key={step}>
              <h3 className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Step {step} · {STEP_TITLE[step] ?? ''}
              </h3>
              <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[minmax(150px,210px)_1fr]">
                {rows.map((x) => (
                  <div key={x.label} className="contents">
                    <dt className="text-[12px] text-muted-foreground">{x.label}</dt>
                    <dd className="whitespace-pre-wrap break-words text-[12.5px] text-foreground">{x.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      )}
      {r.shots.length > 0 && (
        <div className="flex flex-wrap gap-3">
          {r.shots.map((s) => (
            <a key={s.id} href={`/api/clients/${clientId}/ghl-number/shots/${s.id}`} target="_blank" rel="noopener noreferrer" className="group flex w-[176px] flex-col gap-1">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`/api/clients/${clientId}/ghl-number/shots/${s.id}`}
                alt={s.step}
                loading="lazy"
                className="h-[104px] w-full rounded-md border border-border object-cover object-top transition group-hover:opacity-90"
              />
              <span className="truncate text-[11px] text-muted-foreground" title={s.step}>
                {s.step}
              </span>
            </a>
          ))}
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {r.state === 'review' && (
          <Link href="/office" className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px] font-medium hover:bg-muted">
            Answer it in the Office
          </Link>
        )}
        {canAct && !r.running && (r.state === 'held' || r.state === 'needs_human') && (
          <button
            type="button"
            onClick={fillAgain}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Fill it again
          </button>
        )}
      </div>
      {msg && <p className="text-[12px] text-muted-foreground">{msg}</p>}
    </Card>
  )
}

/** What the folder says when the client has no number the Hub bought: what GHL shows, from the daily read. */
function ghlNumbersLine(d: SiteDetail): string {
  const g = d.ghlNumbers
  if (!g) return 'No toll-free number yet. Echo asks about one in the Office right after onboarding (Genisys OS).'
  if (d.phone === 'needs') return 'GHL shows no number on this sub-account yet, so it needs one.'
  if (d.phone === 'no_phone_system') return 'GHL says this sub-account’s phone system requires configuration (GHL support sets that up). A Genisys OS number works without it.'
  // The daily GHL read is paused (2026-11-13), so most older clients were never read.
  if (g.state === 'error') return `No toll-free number yet, and the Hub couldn’t read this client’s GHL numbers${g.detail ? ` (${g.detail})` : ''}. Check their GHL sub-account for a number before asking.`
  return 'No toll-free number yet. The Hub hasn’t checked their GHL sub-account for a number, so look there before asking.'
}

/** Numbers already in their GHL sub-account (the daily read): set up, so Echo doesn't ask about one. */
function GhlNumbersList({ g, offerHellLevel = false }: { g: NonNullable<SiteDetail['ghlNumbers']>; offerHellLevel?: boolean }) {
  const unverified = cantTextYet(g.numbers)
  return (
    <>
      <ul className="flex flex-col gap-2">
        {g.numbers.map((x) => (
          <li key={x.number} className="flex flex-wrap items-center gap-2">
            <span className="text-[22px] font-semibold tabular-nums tracking-tight text-foreground">{pretty(x.number)}</span>
            <CopyButton value={pretty(x.number)} label="the number" />
            <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">In GHL · {x.tollFree ? 'Toll-free' : 'Local'}</span>
            {x.isDefault && g.numbers.length > 1 && <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">Default</span>}
            {x.verificationRequired && (
              <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-600 dark:text-amber-400">Verification Required</span>
            )}
          </li>
        ))}
      </ul>
      <p className="text-[12.5px] text-muted-foreground">
        {offerHellLevel
          ? 'In GHL: texts and calls land in GHL’s Conversations.'
          : 'Already set up in GHL, so Echo doesn’t ask about a number for this client. Texts and calls land in GHL’s Conversations.'}
      </p>
      {unverified.length > 0 && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12.5px] leading-snug">
          Can’t text yet: GHL shows “Verification Required” on {unverified.length === 1 ? pretty(unverified[0].number) : `${unverified.length} of these numbers`}. No texts go out from {unverified.length === 1 ? 'it' : 'them'}, replies and this client’s texting automations included, until the registration is filed in GHL.
        </p>
      )}
      {g.checkedAt && (
        <p className="text-[11.5px] text-muted-foreground" suppressHydrationWarning>
          Read from GHL {new Date(g.checkedAt).toLocaleString()}.
        </p>
      )}
    </>
  )
}

/** The snapshot's site form, made the client's own in GHL (src/lib/ghl-form), and the button that runs it. */
const GOOGLE_WORD: Record<NonNullable<SiteDetail['google']>['status'], string> = {
  ok: 'Ready',
  fixing: 'Fixing',
  needs_person: 'Needs you',
  waiting: 'Waits for domain',
  unchecked: 'Not checked yet',
}
const GOOGLE_STYLE: Record<NonNullable<SiteDetail['google']>['status'], string> = {
  ok: STAGE_STYLE.done,
  fixing: STAGE_STYLE.in_progress,
  needs_person: STAGE_STYLE.blocked,
  waiting: STAGE_STYLE.pending,
  unchecked: STAGE_STYLE.pending,
}

const VERDICT_STYLE: Record<GoogleVerdict['tone'], string> = { good: STAGE_STYLE.done, wait: STAGE_STYLE.in_progress, bad: STAGE_STYLE.blocked, idle: STAGE_STYLE.pending }

const day = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

/**
 * Two questions, kept apart. Our side: does the live site tell Google its own domain? The domain
 * guard (src/lib/seo/domain-guard.ts) looks twice a day and fixes the code and publishes it when the
 * canonical links or sitemap name another domain or none. Google's side: has Google indexed it? The
 * daily Search Console check (src/lib/seo/google-verdict.ts); a site still not indexed a week after its
 * domain was connected is flagged here and on the Sites list.
 */
function GoogleCard({ g, canCheck }: { g: NonNullable<SiteDetail['google']>; canCheck: boolean }) {
  const v = g.verdict
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  async function check() {
    setBusy(true)
    setMsg(null)
    try {
      const r = await postAction('/api/seo/domain-guard', { siteId: g.siteId })
      if (!r.ok) setMsg(r.reason)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }
  const line =
    g.detail ??
    'Not checked yet. The Hub looks at every live site’s canonical links and sitemap on its own and fixes them when they name another domain.'
  return (
    <Card title="On Google" id="on-google">
      <div className="flex items-start justify-between gap-3">
        <p className={cn('text-[12.5px] leading-snug', g.status === 'needs_person' ? 'text-foreground' : 'text-foreground/90')}>{line}</p>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', GOOGLE_STYLE[g.status])}>{GOOGLE_WORD[g.status]}</span>
      </div>
      {v && (
        <div className="flex flex-col gap-1 border-t border-border/60 pt-2.5">
          <div className="flex items-start justify-between gap-3">
            <p className="text-[12.5px] leading-snug text-foreground/90">
              <span className="text-muted-foreground">Google’s answer: </span>
              {v.text}
            </p>
            <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', VERDICT_STYLE[v.tone])}>{v.label}</span>
          </div>
          {v.flagged && (
            <p className="text-[12px] font-medium text-destructive" suppressHydrationWarning>
              {flagLine(v)}
              {v.connectedAt ? ` (${day(v.connectedAt)})` : ''}.
            </p>
          )}
          {(v.lastLooked || v.checkedAt) && (
            <p className="text-[11.5px] text-muted-foreground" suppressHydrationWarning>
              {v.lastLooked ? `Google last looked ${day(v.lastLooked)}. ` : ''}
              {v.checkedAt ? `The Hub asked ${new Date(v.checkedAt).toLocaleString()}; it asks every day.` : ''}
            </p>
          )}
        </div>
      )}
      <ul className="flex flex-col gap-1 text-[12px] text-muted-foreground">
        {/* Not added: Google's answer above already says so, and why. */}
        {(g.searchConsole || v?.state !== 'not_added') && (
          <li>
            Search Console: {g.searchConsole ? <span className="text-foreground/90">added ({g.searchConsole.replace(/^https?:\/\//, '').replace(/\/$/, '')})</span> : 'not added yet (the Hub adds live sites on its own)'}
          </li>
        )}
        {g.fixedAt && (
          <li suppressHydrationWarning>
            Fixed {new Date(g.fixedAt).toLocaleDateString()}
            {g.submitted ? `. ${g.submitted}.` : '.'}
          </li>
        )}
      </ul>
      <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
        {g.prUrl && (
          <a href={g.prUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-foreground hover:underline">
            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> The change on GitHub
          </a>
        )}
        {g.checkedAt && (
          <span className="text-[11.5px] text-muted-foreground" suppressHydrationWarning>
            Last checked {new Date(g.checkedAt).toLocaleString()}
          </span>
        )}
        {canCheck && (
          <button
            type="button"
            onClick={check}
            disabled={busy}
            className="ml-auto inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px] font-medium text-foreground transition hover:bg-muted disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} Check now
          </button>
        )}
      </div>
      {msg && <p className="text-[12px] text-muted-foreground">{msg}</p>}
    </Card>
  )
}

function SiteFormCard({ clientId, f, canAct }: { clientId: string; f: NonNullable<SiteDetail['siteForm']>; canAct: boolean }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const working = f.status === 'queued' || f.status === 'running'
  async function fix() {
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch(`/api/clients/${clientId}/ghl-form`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'fix' }) })
      const out = (await res.json().catch(() => ({}))) as { reason?: string; error?: string }
      setMsg(res.ok ? out.reason || 'Queued.' : out.error || `HTTP ${res.status}`)
      router.refresh()
    } finally {
      setBusy(false)
    }
  }
  const line = working
    ? 'The worker is making the form theirs in GHL: their name in the consent checkboxes, no A Plus logo or links.'
    : f.status === 'succeeded'
      ? 'Theirs: the consent checkboxes name the client, with no A Plus logo or links (checked on the public form).'
      : f.status === 'needs_human' || f.status === 'failed'
        ? 'The last run stopped before saving anything half-done:'
        : 'Not made theirs yet. The Hub does it right after a new sub-account’s snapshot loads; for this one, press Fix the form in GHL.'
  return (
    <Card title="Form for the site" id="site-form">
      <p className="text-[12.5px] text-foreground/90">{line}</p>
      {(f.status === 'needs_human' || f.status === 'failed') && f.detail && (
        <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[12.5px] leading-snug">{f.detail}</p>
      )}
      <div className="flex flex-wrap items-center gap-3 text-[12.5px]">
        {f.formUrl && (
          <a href={f.formUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-foreground hover:underline">
            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> Public form
          </a>
        )}
        {f.hasShot && (f.status === 'needs_human' || f.status === 'failed') && (
          <a href={`/api/clients/${clientId}/ghl-form/shot`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-foreground hover:underline">
            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> Where it stopped
          </a>
        )}
        {f.at && (
          <span className="text-[11.5px] text-muted-foreground" suppressHydrationWarning>
            Last run {new Date(f.at).toLocaleString()}
          </span>
        )}
      </div>
      {canAct && !working && (
        <div>
          <button
            type="button"
            onClick={fix}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RotateCcw className="h-3.5 w-3.5" />} {f.status === 'succeeded' ? 'Check the form again' : 'Fix the form in GHL'}
          </button>
        </div>
      )}
      {msg && <p className="text-[12px] text-muted-foreground">{msg}</p>}
    </Card>
  )
}

/** A build Forge is under way on (Lovable building, publishing, connecting): nothing to press meanwhile. */
const BUILD_WORKING = ['filling', 'copying', 'sending', 'building', 'waiting_on_lovable', 'publishing', 'connecting']
/** Built, not published: Publish it can be pressed here as well as in the Office. */
const BUILD_PUBLISHABLE = ['built', 'held']

/** Connecting their domain waits for what Lovable shows for it (Settings → Domains → Connect domain → manual). */
function wantsLovableCode(d: SiteDetail): boolean {
  const b = d.build
  return !!b && b.status === 'connecting' && ['records', 'asking', 'lovable'].includes(b.domainStep ?? '') && !b.hasCode
}

/** Forge's website build: where it stands, the copy in Lovable, the one-shot it sent, and Build site (the Office's question answered here). */
type Pause = NonNullable<NonNullable<SiteDetail['build']>['pause']>

/**
 * What Lovable paused the build on, for a person (src/lib/hl/site-pause.ts): its questions with
 * Forge's suggestion picked, or a tool it wants to run. The answer goes to Lovable as theirs.
 */
function LovablePauseBox({ clientId, pause, editorUrl, canAct }: { clientId: string; pause: Pause; editorUrl: string | null; canAct: boolean }) {
  const router = useRouter()
  const suggested = pause.forge?.answers ?? {}
  const [answers, setAnswers] = useState<Record<string, string | string[]>>(() =>
    Object.fromEntries(pause.questions.map((q) => [q.key, suggested[q.key] ?? (q.multi ? [] : '')])),
  )
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const inHub = pause.kind !== 'editor' && !!pause.eventId

  async function send(decision: 'answer' | 'skip' | 'approve' | 'decline') {
    setBusy(true)
    setMsg(null)
    const r = await postAction(`/api/clients/${clientId}/hl-site`, { action: 'answer', eventId: pause.eventId, decision, answers })
    setBusy(false)
    if (!r.ok) return setMsg(r.reason)
    setMsg(typeof r.data.detail === 'string' ? r.data.detail : 'Sent.')
    router.refresh()
  }

  const pick = (key: string, label: string, multi: boolean) =>
    setAnswers((a) => {
      if (!multi) return { ...a, [key]: label }
      const now = Array.isArray(a[key]) ? (a[key] as string[]) : []
      return { ...a, [key]: now.includes(label) ? now.filter((x) => x !== label) : [...now, label] }
    })

  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2.5">
      <p className="text-[12.5px] font-semibold text-foreground">Lovable is asking</p>
      {pause.kind === 'questions' &&
        pause.questions.map((q) => (
          <fieldset key={q.key} className="flex flex-col gap-1.5">
            <legend className="mb-1 text-[12.5px] text-foreground">{q.text}</legend>
            {q.options.map((o) => {
              const on = q.multi ? Array.isArray(answers[q.key]) && (answers[q.key] as string[]).includes(o.label) : answers[q.key] === o.label
              const forge = Array.isArray(suggested[q.key]) ? (suggested[q.key] as string[]).includes(o.label) : suggested[q.key] === o.label
              return (
                <label key={o.label} className="flex cursor-pointer items-start gap-2 text-[12.5px]">
                  <input type={q.multi ? 'checkbox' : 'radio'} name={`q-${q.key}`} checked={on} onChange={() => pick(q.key, o.label, q.multi)} disabled={!canAct || busy} className="mt-0.5" />
                  <span className="min-w-0">
                    <span className="text-foreground">{o.label}</span>
                    {forge && <span className="ml-1.5 rounded bg-foreground/10 px-1 py-px text-[10.5px] font-semibold text-foreground">Forge’s pick</span>}
                    {o.description && <span className="block text-[11.5px] text-muted-foreground">{o.description}</span>}
                  </span>
                </label>
              )
            })}
            {/* Lovable's card also takes a written answer ("Write your own…"). */}
            <input
              value={typeof answers[q.key] === 'string' && !q.options.some((o) => o.label === answers[q.key]) ? (answers[q.key] as string) : ''}
              onChange={(e) => setAnswers((a) => ({ ...a, [q.key]: e.target.value }))}
              placeholder={q.options.length ? 'Or write your own answer' : 'Write an answer'}
              disabled={!canAct || busy}
              className="rounded-md border border-border bg-card px-2 py-1 text-[12.5px] text-foreground"
            />
          </fieldset>
        ))}
      {pause.kind === 'tool' && (
        <p className="text-[12.5px] text-foreground">
          It wants to run “{pause.toolId ?? 'a tool'}”.
          {pause.params && <span className="mt-1 block break-words text-[11.5px] text-muted-foreground">{pause.params.slice(0, 400)}</span>}
        </p>
      )}
      {pause.kind === 'editor' && <p className="text-[12.5px] text-foreground">{pause.editorWhy ?? 'Only Lovable’s editor can answer this one.'}</p>}
      {pause.forge?.why && <p className="text-[11.5px] text-muted-foreground">Forge: {pause.forge.why}</p>}
      {msg && <p className="text-[12px] text-foreground">{msg}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {canAct && inHub && pause.kind === 'questions' && (
          <>
            <button type="button" onClick={() => send('answer')} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50">
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Send answer
            </button>
            <button type="button" onClick={() => send('skip')} disabled={busy} className="rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px] font-medium text-foreground transition hover:bg-muted disabled:opacity-50">
              Skip
            </button>
          </>
        )}
        {canAct && inHub && pause.kind === 'tool' && (
          <>
            <button type="button" onClick={() => send('approve')} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50">
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Approve
            </button>
            <button type="button" onClick={() => send('decline')} disabled={busy} className="rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px] font-medium text-foreground transition hover:bg-muted disabled:opacity-50">
              Decline
            </button>
          </>
        )}
        {editorUrl && (
          <a href={editorUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[12.5px] text-foreground hover:underline">
            <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> {inHub ? 'See it in Lovable' : 'Answer it in Lovable'}
          </a>
        )}
      </div>
    </div>
  )
}

/** Their Business Profile in Genisys OS, where the build's missing facts go. */
const profileHref = (d: SiteDetail) => (d.account ? `/genisys-os/${d.account.id}/settings?tab=business-profile` : null)

/** What the Hub's check of their onboarding form says to ask the client (src/lib/intake-tidy.ts). */
function AnswerChecksCard({ d }: { d: SiteDetail }) {
  const checks = d.answerChecks
  if (!checks) return null
  const href = profileHref(d)
  return (
    <Card title="Onboarding answers to check" id="answer-checks">
      <ul className="flex list-disc flex-col gap-1 pl-5 text-[13px] leading-snug text-foreground/90">
        {checks.doubts.map((x) => (
          <li key={x}>{x}</li>
        ))}
      </ul>
      <p className="text-[12px] text-muted-foreground">
        From the Hub’s check of their onboarding form on {day(checks.at)}. Put what they tell you in their{' '}
        {href ? (
          <Link href={href} className="font-medium text-foreground underline underline-offset-2 hover:text-primary">
            Business Profile
          </Link>
        ) : (
          'Business Profile'
        )}
        .
      </p>
    </Card>
  )
}

function SiteBuildCard({ d, canAct, onOpenBuilder }: { d: SiteDetail; canAct: boolean; onOpenBuilder: (() => void) | null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [prompt, setPrompt] = useState<string | null>(null)
  const b = d.build
  const working = !!b && BUILD_WORKING.includes(b.status)
  const publishable = !!b && BUILD_PUBLISHABLE.includes(b.status) && !!b.editorUrl
  const ready = d.siteDomain && 'name' in d.siteDomain ? d.siteDomain : null
  const moving = d.siteDomain && 'waiting' in d.siteDomain ? d.siteDomain.waiting : null
  const connectable = !!b && b.status === 'published' && !!ready
  const domainAsked = d.domainQuestion?.status === 'awaiting_approval' || d.domainQuestion?.status === 'buying'
  const wantsCode = wantsLovableCode(d)
  const build = d.actions.build
  const [buildOpen, setBuildOpen] = useState(false)
  // What the build would use, read when its confirmation opens (no cost): photos, domain, phone, and what stops it.
  const [pre, setPre] = useState<{ text: string; missing: string[]; copySources?: { clientId: string; name: string }[] } | null>(null)
  // Another client's finished site to start from instead of the template ('' = the template).
  const [copyFrom, setCopyFrom] = useState('')
  const copyName = pre?.copySources?.find((s) => s.clientId === copyFrom)?.name ?? null

  async function openBuild() {
    setPre(null)
    setCopyFrom('')
    setBuildOpen(true)
    try {
      const res = await fetch(`/api/clients/${d.client.id}/hl-site?preflight=1`, { cache: 'no-store' })
      const out = (await res.json().catch(() => ({}))) as { preflight?: { text: string; missing: string[]; copySources?: { clientId: string; name: string }[] } }
      setPre(out.preflight ?? { text: 'Couldn’t read what the build would use; the Hub checks again when you press Build it.', missing: [] })
    } catch {
      setPre({ text: 'Couldn’t read what the build would use; the Hub checks again when you press Build it.', missing: [] })
    }
  }

  /** Build site: Forge's Build it, from here (Claude and Lovable credits; nothing is published). */
  async function startBuild(): Promise<string | null> {
    if (build.kind !== 'build') return null
    const r = await postAction(`/api/clients/${d.client.id}/hl-site`, { action: 'build', overrideGhl: build.overrideGhl, copyFrom: copyFrom || undefined })
    router.refresh()
    if (!r.ok) return r.reason
    setMsg(typeof r.data.detail === 'string' && r.data.detail ? r.data.detail : 'Started.')
    return null
  }

  async function act(action: 'publish' | 'connect') {
    setBusy(true)
    setMsg(null)
    try {
      const res = await fetch(`/api/clients/${d.client.id}/hl-site`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action }) })
      const out = (await res.json().catch(() => ({}))) as { ok?: boolean; reason?: string; detail?: string | null; error?: string }
      setMsg(out.ok ? out.detail || 'Started.' : out.reason || out.error || (action === 'publish' ? 'Couldn’t publish.' : 'Couldn’t connect it.'))
      router.refresh()
    } finally {
      setBusy(false)
    }
  }

  async function showPrompt() {
    if (prompt) return setPrompt(null)
    const res = await fetch(`/api/clients/${d.client.id}/hl-site`, { cache: 'no-store' })
    const out = (await res.json().catch(() => ({}))) as { request?: { prompt?: string | null } | null }
    setPrompt(out.request?.prompt ?? 'No one-shot saved.')
  }

  return (
    <Card title="Website build">
      <p className="text-[13px] text-foreground/90">
        {b ? b.label : d.ghlLinked ? 'Set up in GHL: their site is built by hand, with GHL’s form.' : 'Forge hasn’t asked about their website yet.'}
      </p>
      {b?.detail && <p className="text-[12.5px] leading-snug text-muted-foreground">{b.detail}</p>}
      {d.buildMissing.length > 0 && (!b || ['awaiting_approval', 'declined', 'failed'].includes(b.status)) && (
        <p className="text-[12.5px] leading-snug text-amber-600 dark:text-amber-400">
          Can’t build yet: no {d.buildMissing.join(' or ')} on file. {b ? 'Add' : 'Forge asks once'} {d.buildMissing.length > 1 ? (b ? 'them' : 'they’re') : b ? 'it' : 'it’s'} in their{' '}
          {profileHref(d) ? (
            <Link href={profileHref(d)!} className="font-medium underline underline-offset-2 hover:text-primary">
              Business Profile
            </Link>
          ) : (
            'Business Profile'
          )}
          {b ? ', then press Build site.' : '.'}
        </p>
      )}
      <p className="text-[12.5px] leading-snug text-muted-foreground">
        {ready
          ? `Domain: ${ready.name}${ready.managed ? '' : ' (its DNS is managed outside the Hub)'}${
              b?.status === 'connected'
                ? ', connected.'
                : b?.status === 'connecting'
                  ? ', being connected.'
                  : b?.status === 'published'
                    ? b.domainStep === 'held'
                      ? '. Not connected (Not now): connect it from here.'
                      : '. Forge asks in the Office to connect it.'
                    : '. Forge connects it once the site is published.'
            }`
          : moving
            ? `Domain: ${moving} is still moving into their Genisys OS Domains. Forge connects it once it has.`
            : domainAsked
              ? 'Domain: pick one of Forge’s suggestions above (Domain for the site).'
              : 'Domain: none yet. Pick one above (Domain for the site), or add theirs in Genisys OS → Domains.'}
      </p>
      {(onOpenBuilder || b?.hasPrompt || b?.liveUrl) && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px]">
          {onOpenBuilder && (
            <button type="button" onClick={onOpenBuilder} className="inline-flex items-center gap-1.5 text-foreground hover:underline">
              <AppWindow className="h-3.5 w-3.5 text-muted-foreground" /> Open website in builder
            </button>
          )}
          {b?.liveUrl && (
            <a href={b.liveUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-foreground hover:underline">
              <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> {b.liveUrl.replace(/^https?:\/\//, '')}
            </a>
          )}
          {b?.hasPrompt && (
            <button type="button" onClick={showPrompt} className="text-foreground hover:underline">
              {prompt ? 'Hide the one-shot' : 'See the one-shot'}
            </button>
          )}
        </div>
      )}
      {wantsCode && <DomainCodeBox clientId={d.client.id} domain={b?.domain ?? null} inputId="lovable-code" />}
      {b?.pause && <LovablePauseBox clientId={d.client.id} pause={b.pause} editorUrl={b.editorUrl} canAct={canAct} />}
      {canAct && !working && d.account && (publishable || (connectable && ready) || build.kind === 'build') && (
        <div className="flex flex-wrap items-center gap-2">
          {publishable && (
            <button
              type="button"
              onClick={() => act('publish')}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Publish it
            </button>
          )}
          {connectable && ready && (
            <button
              type="button"
              onClick={() => act('connect')}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50"
            >
              {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} Connect {ready.name}
            </button>
          )}
          {build.kind === 'build' && (
            <button
              type="button"
              onClick={openBuild}
              disabled={busy}
              className={
                publishable
                  ? 'inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px] font-medium text-foreground transition hover:bg-muted disabled:opacity-50'
                  : 'inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50'
              }
            >
              <Hammer className="h-3.5 w-3.5" /> {build.again ? 'Build it again' : build.overrideGhl ? 'Build site (Genisys OS form and chat)' : 'Build site'}
            </button>
          )}
        </div>
      )}
      {canAct && build.kind === 'none' && !b && <p className="text-[12.5px] text-muted-foreground">{build.reason}</p>}
      {msg && <p className="text-[12px] text-muted-foreground">{msg}</p>}
      {prompt && <pre className="max-h-[420px] overflow-auto whitespace-pre-wrap rounded-lg bg-background px-3 py-2.5 font-mono text-[11.5px] leading-relaxed text-muted-foreground">{prompt}</pre>}
      <ConfirmDialog
        open={buildOpen}
        title={`Build ${d.client.name}’s website?`}
        confirmLabel="Build it"
        disabled={!pre || pre.missing.length > 0}
        onConfirm={startBuild}
        onClose={() => setBuildOpen(false)}
      >
        <p>
          Claude fills Ethan’s one-shot from their onboarding answers and photos (about $0.50), with their Genisys OS quote form and chat widget. Then the Hub copies{' '}
          {copyName ? `${copyName}’s site` : 'Robert Taylor’s site'} in Lovable (free) and sends it the one-shot: Lovable credits (the last build used about 19) and about 20 minutes.
        </p>
        {!!pre?.copySources?.length && (
          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">Start from</span>
            <select
              value={copyFrom}
              onChange={(e) => setCopyFrom(e.target.value)}
              className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-[12.5px] text-foreground"
            >
              <option value="">Forge’s template (Robert Taylor’s site)</option>
              {pre.copySources.map((s) => (
                <option key={s.clientId} value={s.clientId}>
                  {s.name}’s site
                </option>
              ))}
            </select>
            {copyName && (
              <span className="text-[12px] leading-snug text-muted-foreground">
                Keeps {copyName}’s design. The one-shot also tells Lovable to remove everything of theirs: words, photos, articles, domain, form and chat. Their own site isn’t touched.
              </span>
            )}
          </label>
        )}
        <p className={pre?.missing.length ? 'rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2' : 'text-muted-foreground'}>
          {pre ? pre.text : 'Checking what it would use…'}
        </p>
        {build.kind === 'build' && build.overrideGhl && <p>They’re set up in GHL: this site gets Genisys OS’s quote form and chat, not GHL’s.</p>}
        {build.kind === 'build' && build.again && <p>The earlier copy stays in Lovable; Forge works on the new one.</p>}
        <p className="text-muted-foreground">
          Nothing is published: Forge asks before it publishes.{build.kind === 'build' && build.answersOffice ? ' This answers Forge’s question in the Office.' : ''}
        </p>
      </ConfirmDialog>
    </Card>
  )
}

/**
 * One client's folder, opened: the Site and Repo pickers at the top (the same as the Clients page's
 * columns), their status, their site, and what the site build needs. `openBuilder` opens the builder
 * window straight away (?builder=1, the Office's link).
 */
export function SiteDetailView({
  d,
  canAsk,
  canCheckGoogle = false,
  canOpenOs = false,
  openBuilder = false,
  backHref = '/sites',
}: {
  d: SiteDetail
  canAsk: boolean
  canCheckGoogle?: boolean
  /** The viewer can open Genisys OS (its allowlist): shows "Open Genisys Sub-Account". */
  canOpenOs?: boolean
  openBuilder?: boolean
  /** Where "All sites" goes: the Sites view this folder was opened from. */
  backHref?: string
}) {
  const router = useRouter()
  // Every client's site link, repo and addresses, so the Repo dropdown greys out a repo another client
  // holds and shows the Hub's guess in green, as on the Clients page.
  const repoContext = useQuery<{ clients: RepoMatchClient[] }>({
    queryKey: ['clients-repo-context'],
    queryFn: async () => {
      const res = await fetch('/api/clients/repo-context')
      if (!res.ok) throw new Error(`Couldn’t load the repo list (${res.status})`)
      return res.json()
    },
    staleTime: 60_000,
  })
  const matchClients = useMemo(() => repoContext.data?.clients ?? [], [repoContext.data])
  const { repoOwners, suggestions } = useRepoGuesses(matchClients)
  // The server's copy until the list is in; a save refreshes both.
  const picker: PickerClient = matchClients.find((c) => c.id === d.client.id) ?? {
    id: d.client.id,
    name: d.client.name,
    siteUrl: d.client.siteUrl,
    archivedAt: d.client.archivedAt,
    seo: d.seo && !d.seo.archived ? { siteId: d.seo.siteId, repoFullName: d.seo.repo } : null,
  }
  const [askMsg, setAskMsg] = useState<string | null>(null)
  const [buyOpen, setBuyOpen] = useState(false)
  const [builderOpen, setBuilderOpen] = useState(openBuilder && !!d.builder)
  const live = d.status === 'live'
  const req = d.request
  const ready = d.siteDomain && 'name' in d.siteDomain ? d.siteDomain : null
  const connectDomain = wantsLovableCode(d) ? (d.build?.domain ?? null) : null
  // Buy toll-free number: Echo's question answered here (src/lib/hl/folder-plan.ts says when it applies;
  // never when their GHL sub-account has a number: Alex's rule, set up already).
  const numberAction = d.actions.number

  async function buyNumber(): Promise<string | null> {
    const r = await postAction(`/api/clients/${d.client.id}/hl-number`, { action: 'buy' })
    router.refresh()
    if (!r.ok) return r.reason
    setAskMsg(typeof r.data.detail === 'string' && r.data.detail ? r.data.detail : 'Bought.')
    return null
  }

  const details: { label: string; value: string | null }[] = [
    { label: 'Business name', value: d.account?.businessName ?? null },
    { label: 'Business phone', value: d.account?.businessPhone ?? null },
    { label: 'Email', value: d.account?.notifyEmail ?? null },
    { label: 'Address', value: d.account?.address ?? null },
  ]

  return (
    <div className="mx-auto flex max-w-[1080px] flex-col gap-5">
      <Link href={backHref} className="inline-flex w-fit items-center gap-1.5 text-[12.5px] text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> All sites
      </Link>

      <header className="flex flex-wrap items-center gap-4">
        <span className="relative">
          <Folder className="h-16 w-16" style={{ color: d.client.color, fill: `${d.client.color}2e` }} strokeWidth={1.25} aria-hidden />
          <StatusBadge status={d.status} size="lg" className="absolute -right-2 top-0" />
        </span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-[24px] font-semibold tracking-tight text-foreground">{d.client.name}</h1>
          {d.client.person && <p className="truncate text-[14px] text-foreground/80">{d.client.person}</p>}
          <p className={cn('text-[13px]', live ? 'text-muted-foreground' : 'text-amber-600 dark:text-amber-400')}>
            {SITE_STATUS_LABEL[d.status]}
            {live && d.client.siteUrl ? ` · ${siteHost(d.client.siteUrl)}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {d.builder && (
            <button
              type="button"
              onClick={() => setBuilderOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-4 py-2 text-[13px] font-medium text-background transition hover:opacity-90"
            >
              <AppWindow className="h-4 w-4" /> Open website in builder
            </button>
          )}
          {live && d.client.siteUrl && (
            <a
              href={siteHref(d.client.siteUrl)}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-medium transition',
                d.builder ? 'border border-border bg-card text-foreground hover:bg-muted' : 'border border-foreground/20 bg-foreground text-background hover:opacity-90',
              )}
            >
              <ExternalLink className="h-4 w-4" /> Open website
            </a>
          )}
          {/* Straight into their sub-account in Genisys OS, past its entrance splash (src/lib/site-status.ts subAccountHref). */}
          {canOpenOs && d.osHref && (
            <Link
              href={d.osHref}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-medium transition',
                d.builder || (live && d.client.siteUrl) ? 'border border-border bg-card text-foreground hover:bg-muted' : 'border border-foreground/20 bg-foreground text-background hover:opacity-90',
              )}
            >
              <Flame className="h-4 w-4" /> Open Genisys Sub-Account
            </Link>
          )}
        </div>
      </header>

      {/* Where the site lives (the Clients page's Site and Repo columns), where they stand in Stripe, and Send Site Update. */}
      <section aria-label="Site, repo and Stripe" className="flex flex-wrap items-start gap-x-8 gap-y-3 rounded-xl border border-border bg-card px-4 py-3">
        <div className="flex items-start gap-3">
          <span className="eyebrow flex h-9 w-10 shrink-0 items-center text-muted-foreground">Site</span>
          <div className="flex min-h-9 items-center">
            <SiteLink client={picker} size="md" onSaved={() => router.refresh()} />
          </div>
        </div>
        <div className="flex items-start gap-3">
          <span className="eyebrow flex h-9 w-10 shrink-0 items-center text-muted-foreground">Repo</span>
          <div className="flex min-h-9 items-center">
            <RepoSelect client={picker} repoOwners={repoOwners} suggestion={suggestions.get(picker.id)} size="md" onSaved={() => router.refresh()} />
          </div>
        </div>
        <div className="flex items-start gap-3">
          <span className="eyebrow flex h-9 shrink-0 items-center text-muted-foreground">Stripe</span>
          <div className="flex min-h-9 items-center">
            <StripeStatus clientId={d.client.id} />
          </div>
        </div>
        {/* Once the site is live on their own domain: text the owner the first draft and their Genisys OS login. */}
        <SiteUpdateButton clientId={d.client.id} />
      </section>

      {d.builder && (
        <BuilderWindow
          open={builderOpen}
          onClose={() => setBuilderOpen(false)}
          clientId={d.client.id}
          clientName={d.client.name}
          site={d.builder}
          connect={connectDomain ? { domain: connectDomain, managed: ready && ready.name === connectDomain ? ready.managed : true } : null}
          detail={d.build?.detail ?? null}
        />
      )}

      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <Card title="Toll-free number for the site">
          {d.number ? (
            <>
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-[26px] font-semibold tabular-nums tracking-tight text-foreground">{pretty(d.number.number)}</span>
                <CopyButton value={pretty(d.number.number)} label="the toll-free number" />
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">{d.number.where === 'ghl' ? 'In GHL' : 'Genisys OS'}</span>
              </div>
              <p className="text-[12.5px] text-muted-foreground">Put this number on their site. Leads who call or text it reach the client, and every lead goes through Genisys OS’s automations.</p>
              <ul className="flex flex-col gap-1.5 text-[12.5px] text-foreground/90">
                <li className="flex items-center gap-2">
                  <PhoneForwarded className="h-4 w-4 shrink-0 text-muted-foreground" />
                  {d.number.forwardTo ? `Calls ring ${pretty(d.number.forwardTo)}.` : 'Calls aren’t forwarded: every call counts as missed and gets the text-back.'}
                </li>
                <li className="flex items-center gap-2">
                  <MessageSquareShare className="h-4 w-4 shrink-0 text-muted-foreground" />
                  {d.number.where === 'ghl'
                    ? 'Texts land in GHL’s Conversations for the sub-account.'
                    : d.number.forwardTextsTo
                      ? `Texts are forwarded to ${pretty(d.number.forwardTextsTo)}.`
                      : 'Texts aren’t forwarded (set it in Genisys OS → Settings → Phone Numbers).'}
                </li>
              </ul>
              <p
                className={cn(
                  'rounded-lg border px-3 py-2 text-[12.5px] leading-snug',
                  d.number.verificationStatus === 'approved'
                    ? 'border-emerald-500/30 bg-emerald-500/10'
                    : d.number.verificationStatus === 'rejected'
                      ? 'border-red-500/30 bg-red-500/10'
                      : 'border-border bg-surface',
                )}
              >
                {textingLine({ verificationStatus: d.number.verificationStatus, verificationNote: d.number.verificationNote, siteLive: live })}
                {req?.verifyNote && d.number.verificationStatus !== 'rejected' ? ` Waiting on: ${req.verifyNote}` : ''}
              </p>
            </>
          ) : d.phone === 'ghl' && d.ghlNumbers?.numbers.length ? (
            <>
              <GhlNumbersList g={d.ghlNumbers} offerHellLevel={numberAction.kind === 'buy' && numberAction.overGhl} />
              {canAsk && numberAction.kind === 'buy' && numberAction.overGhl && (
                <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface px-3 py-3">
                  <p className="text-[12.5px] leading-snug text-foreground/90">
                    Get them texting from Genisys OS instead: buy a toll-free number on Genisys’s Twilio and file its texting verification
                    {live ? ' right away (their site is live).' : ' as soon as their site link is in.'} Their GHL number stays as it is.
                  </p>
                  <div>
                    <button
                      type="button"
                      onClick={() => setBuyOpen(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50"
                    >
                      <Phone className="h-3.5 w-3.5" /> Purchase and verify
                    </button>
                  </div>
                </div>
              )}
              {askMsg && <p className="text-[12px] text-muted-foreground">{askMsg}</p>}
            </>
          ) : (
            <>
              <p className="text-[13px] text-foreground/90">
                {req?.status === 'awaiting_approval'
                  ? 'Echo asked in the Office whether to buy a Genisys OS toll-free number.'
                  : req?.status === 'awaiting_identity'
                    ? 'GHL chosen: waiting for the ID check, then Identification complete in the Office.'
                    : req?.status === 'ghl_working' || req?.status === 'buying'
                      ? 'Getting the number now.'
                  : req?.status === 'declined'
                    ? 'Someone answered No in the Office.'
                    : req?.status === 'failed'
                      ? `The last try failed${req.detail ? `: ${req.detail}` : '.'}`
                      : ghlNumbersLine(d)}
              </p>
              {(req?.status === 'declined' || req?.status === 'failed') && <p className="text-[12.5px] text-muted-foreground">{ghlNumbersLine(d)}</p>}
              <div className="flex flex-wrap items-center gap-2">
                {canAsk && numberAction.kind === 'buy' ? (
                  <button
                    type="button"
                    onClick={() => setBuyOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50"
                  >
                    <Phone className="h-3.5 w-3.5" /> Buy toll-free number
                  </button>
                ) : req?.status === 'awaiting_approval' || req?.status === 'awaiting_identity' ? (
                  <Link href="/office" className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px] font-medium hover:bg-muted">
                    Answer it in the Office
                  </Link>
                ) : null}
              </div>
              {canAsk && numberAction.kind === 'none' && (!req || req.status === 'declined' || req.status === 'failed') && (
                <p className="text-[12.5px] text-muted-foreground">{numberAction.reason}</p>
              )}
              {askMsg && <p className="text-[12px] text-muted-foreground">{askMsg}</p>}
            </>
          )}
          {numberAction.kind === 'buy' && (
            <ConfirmDialog
              open={buyOpen}
              title={numberAction.overGhl ? `Purchase and verify a toll-free number for ${d.client.name}?` : `Buy a toll-free number for ${d.client.name}?`}
              confirmLabel={numberAction.overGhl ? 'Purchase and verify' : 'Buy it'}
              onConfirm={buyNumber}
              onClose={() => setBuyOpen(false)}
            >
              <p>About $2.15/month on Genisys’s Twilio (Genisys OS), no ID check. Twilio picks an available toll-free number.</p>
              <p>
                {d.numberTo.ring
                  ? `Calls ring ${pretty(d.numberTo.ring)}; whoever answers presses a key to take the call.`
                  : 'No business phone is on file, so every call to it counts as missed and gets the text-back.'}
                {d.numberTo.texts ? ` Texts to it are forwarded to ${pretty(d.numberTo.texts)}.` : ''}
              </p>
              <p className="text-muted-foreground">
                {live
                  ? 'Its texting verification is filed with Twilio right after (free; Twilio reviews it in about 3 business days).'
                  : 'Its texting verification is filed once their site link is in (free; Twilio reviews it in about 3 business days).'}
                {numberAction.answersOffice ? ' This answers Echo’s question in the Office.' : ''}
              </p>
              {numberAction.overGhl && (
                <p className="text-muted-foreground">
                  Their GHL number stays in GHL, unchanged. Put the new number on their site, and leads reach Genisys OS once the site uses Genisys OS’s form and chat.
                </p>
              )}
            </ConfirmDialog>
          )}
        </Card>

        <Card title="Status">
          <ul className="flex flex-col divide-y divide-border">
            {d.journey.map((s) => (
              <li key={s.stage} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0">
                <span className="min-w-0">
                  {s.href ? (
                    <Link href={s.href} className="text-[13px] font-medium text-foreground underline-offset-2 hover:text-primary hover:underline">
                      {s.label}
                    </Link>
                  ) : (
                    <span className="text-[13px] font-medium text-foreground">{s.label}</span>
                  )}
                  {s.note && <span className="block truncate text-[11.5px] text-muted-foreground" title={s.note}>{s.note}</span>}
                </span>
                <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold', STAGE_STYLE[s.status] ?? STAGE_STYLE.pending)}>{STAGE_WORD[s.status] ?? s.status}</span>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <ClientReportCard clientId={d.client.id} canAct={canAsk} />

      {d.ghlRegistration && <GhlRegistrationCard clientId={d.client.id} r={d.ghlRegistration} canAct={canAsk} />}

      {d.siteForm && <SiteFormCard clientId={d.client.id} f={d.siteForm} canAct={canAsk} />}

      <DomainCard d={d} canAct={canAsk} />

      {d.google && live && <GoogleCard g={d.google} canCheck={canCheckGoogle} />}

      <AnswerChecksCard d={d} />

      <SiteBuildCard d={d} canAct={canAsk} onOpenBuilder={d.builder ? () => setBuilderOpen(true) : null} />

      {/* Website changes they asked for (Sites → Changes Board), when there are any. */}
      <ChangeRequestsCard clientId={d.client.id} />

      {/* What they attached on the onboarding form, so the build needs no trip to Clients. */}
      <UploadsCard clientId={d.client.id} uploads={d.uploads} />

      <div className="grid gap-5 lg:grid-cols-[1.1fr_1fr]">
        <Card title="Details for the site">
          <dl className="flex flex-col gap-2">
            {details.map((x) => (
              <div key={x.label} className="flex items-center justify-between gap-3">
                <span className="min-w-0">
                  <dt className="text-[11.5px] text-muted-foreground">{x.label}</dt>
                  <dd className="truncate text-[13px] text-foreground">{x.value || '—'}</dd>
                </span>
                {x.value && <CopyButton value={x.value} label={x.label.toLowerCase()} />}
              </div>
            ))}
          </dl>
        </Card>

        <Card title="Links">
          <ul className="flex flex-col gap-1.5 text-[13px]">
            {d.client.siteUrl && (
              <li>
                <a href={siteHref(d.client.siteUrl)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-foreground hover:underline">
                  <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> Website · {siteHost(d.client.siteUrl)}
                </a>
              </li>
            )}
            {d.seo?.lovableProjectId && (
              <li>
                <a href={`https://lovable.dev/projects/${d.seo.lovableProjectId}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-foreground hover:underline">
                  <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> Lovable project
                </a>
              </li>
            )}
            {d.seo?.repo && (
              <li>
                <a href={`https://github.com/${d.seo.repo}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-foreground hover:underline">
                  <ExternalLink className="h-3.5 w-3.5 text-muted-foreground" /> GitHub · {d.seo.repo}
                </a>
              </li>
            )}
            {d.account && (
              <li>
                <Link href={`/genisys-os/${d.account.id}/settings?tab=phone-numbers`} className="text-foreground hover:underline">
                  Genisys OS sub-account · Phone Numbers
                </Link>
              </li>
            )}
            <li>
              <Link href={`/automation-copy/${d.client.id}`} className="text-foreground hover:underline">
                Automation Copy
              </Link>
            </li>
            <li>
              <Link href={`/clients?focus=${d.client.id}`} className="text-foreground hover:underline">
                Client record
              </Link>
            </li>
          </ul>
        </Card>
      </div>

      <SeoWorkCard clientId={d.client.id} />
    </div>
  )
}
