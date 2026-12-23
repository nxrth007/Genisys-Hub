'use client'

import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import { ArrowLeft, ArrowRight, Check, ChevronDown, Copy, ExternalLink, ListChecks, Loader2, MapPin, Play, Rows3 } from 'lucide-react'
import type { OwnerField } from '@/lib/gbp-kit'
import type { PublicSetup } from '@/lib/gbp-setup'
import { cn } from '@/lib/utils'

const CREATE_URL = 'https://business.google.com/create'
/** Google's own way in to an existing listing: type the name, pick it, and Google offers Claim, or Request access when someone else has it. */
const ADD_URL = 'https://business.google.com/add'
/** The walkthrough (built in videos/, see videos/README.md). Keep `seconds` in step with the file when it's re-rendered. */
const WALKTHROUGH = { src: '/videos/gbp-setup.mp4', poster: '/videos/gbp-setup.jpg', seconds: 106 }
const STEPS = 5

const BIG = 'inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl px-5 text-[16px] font-semibold transition active:scale-[0.99] disabled:opacity-50'
const PRIMARY = cn(BIG, 'bg-emerald-600 text-white hover:bg-emerald-700')
const SECONDARY = cn(BIG, 'border border-border bg-card text-foreground hover:bg-muted')

/** Step 2's answers, a few at a time, in about the order Google asks for them. */
const PARTS: { title: string; ids: string[] }[] = [
  { title: 'Name and category', ids: ['name', 'category'] },
  { title: 'Where you work', ids: ['areas', 'address'] },
  { title: 'Phone and website', ids: ['phone', 'website'] },
  { title: 'Hours and services', ids: ['hours', 'services'] },
  { title: 'About the business', ids: ['description', 'extra'] },
]

type Choice = 'claim' | 'new'
type Progress = { step: number; part: number; choice: Choice | null; all: boolean }

// ---------------------------------------------------------------------------------------------------------------
// Where they are, kept on this phone per link, so a reload (or coming back from Google) lands on the same step.
// ---------------------------------------------------------------------------------------------------------------

const CHANGED = 'gbp-setup-progress'
/** When the browser won't keep anything (some private modes), progress lasts as long as the page. */
const memory = new Map<string, string>()

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return memory.get(key) ?? null
  }
}

function writeStored(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    memory.set(key, value)
  }
  window.dispatchEvent(new Event(CHANGED))
}

function subscribe(cb: () => void) {
  window.addEventListener(CHANGED, cb)
  window.addEventListener('storage', cb)
  return () => {
    window.removeEventListener(CHANGED, cb)
    window.removeEventListener('storage', cb)
  }
}

function parseProgress(raw: string | null, fallback: Progress): Progress {
  if (!raw) return fallback
  try {
    const p = JSON.parse(raw) as Partial<Progress>
    const step = typeof p.step === 'number' && Number.isInteger(p.step) && p.step >= 1 && p.step <= STEPS ? p.step : fallback.step
    const part = typeof p.part === 'number' && Number.isInteger(p.part) && p.part >= 0 ? p.part : 0
    const choice = p.choice === 'claim' || p.choice === 'new' ? p.choice : fallback.choice
    return { step, part, choice, all: p.all === true }
  } catch {
    return fallback
  }
}

function useProgress(token: string, fallback: Progress) {
  const key = `gbp-setup:${token}`
  const raw = useSyncExternalStore(
    subscribe,
    () => readStored(key),
    () => null,
  )
  const progress = useMemo(() => parseProgress(raw, fallback), [raw, fallback])
  const save = useCallback((next: Progress) => writeStored(key, JSON.stringify(next)), [key])
  return [progress, save] as const
}

/** The page jumps back to the top of the step after Next or Back (the step's start, not the walkthrough above it). */
function toTop() {
  const el = document.getElementById('gbp-step')
  if (!el) return
  const y = el.getBoundingClientRect().top + window.scrollY - 12
  if (window.scrollY > y) window.scrollTo({ top: Math.max(0, y), behavior: 'smooth' })
}

/**
 * The client-facing page: one step at a time on a phone, every answer one big tap to copy, and the walkthrough
 * video up top. Google's listing for them, when there is one, comes first: claim it instead of making a second.
 */
/** `connect`: ask them to connect Google once they're done (Connect Google is switched on). */
export function SetupView({ token, setup, connect }: { token: string; setup: PublicSetup; connect: boolean }) {
  const [url, setUrl] = useState('')
  const [state, setState] = useState<'idle' | 'sending' | 'done' | 'error'>(setup.done ? 'done' : 'idle')
  const [error, setError] = useState<string | null>(null)
  const [videoOpen, setVideoOpen] = useState(false)

  async function submit() {
    setState('sending')
    setError(null)
    try {
      const res = await fetch(`/api/public/gbp/${token}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profileUrl: url }),
      })
      const out = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }
      if (!res.ok || !out.ok) throw new Error(out.error || 'Something went wrong. Try again, or text us the link.')
      setState('done')
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
      setState('error')
    }
  }

  const first = setup.ownerFirstName || 'there'
  const claim = setup.mode === 'claim'
  const maybe = setup.mode === 'maybe'

  const parts = useMemo(() => {
    const known = new Set(PARTS.flatMap((p) => p.ids))
    const list = PARTS.map((p) => ({ title: p.title, fields: setup.fields.filter((f) => p.ids.includes(f.id)) })).filter((p) => p.fields.length)
    const rest = setup.fields.filter((f) => !known.has(f.id))
    if (rest.length) list.push({ title: 'Anything else', fields: rest })
    return list
  }, [setup.fields])

  const fallback = useMemo<Progress>(() => ({ step: setup.done ? STEPS : 1, part: 0, choice: claim || maybe ? 'claim' : 'new', all: false }), [setup.done, claim, maybe])
  const [progress, save] = useProgress(token, fallback)
  const step = progress.step
  const part = Math.min(progress.part, Math.max(0, parts.length - 1))

  const go = (next: Partial<Progress>) => {
    save({ ...progress, part, ...next })
    toTop()
  }
  const onNext = () => (step === 2 && part < parts.length - 1 ? go({ part: part + 1 }) : go({ step: Math.min(STEPS, step + 1), part: 0 }))
  const onBack = () => (step === 2 && part > 0 ? go({ part: part - 1 }) : go({ step: Math.max(1, step - 1), part: step === 3 ? parts.length - 1 : 0 }))

  const titles = [
    claim ? 'Claim your listing' : maybe ? 'Is this your business?' : 'Find or start your profile',
    claim ? 'Check your details' : 'Copy in your answers',
    'Add Genisys as a manager',
    'Verify with Google',
    'Send us your profile link',
  ]

  const stepBody = (n: number, all = false) => {
    switch (n) {
      case 1:
        return <StepClaimOrNew setup={setup} choice={progress.choice} onChoose={(choice) => save({ ...progress, part, choice })} />
      case 2:
        return all ? (
          <div className="flex flex-col gap-6">
            <AnswersIntro claim={claim} />
            {parts.map((p) => (
              <div key={p.title} className="flex flex-col gap-3">
                <h3 className="text-[13px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{p.title}</h3>
                <Answers fields={p.fields} claim={claim} />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <AnswersIntro claim={claim} />
            {parts.length > 1 && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-[13px] font-medium text-muted-foreground">
                  Part {part + 1} of {parts.length}: <span className="text-foreground">{parts[part].title}</span>
                </p>
                <span className="flex shrink-0 gap-1" aria-hidden>
                  {parts.map((p, i) => (
                    <span key={p.title} className={cn('h-2 w-2 rounded-full transition-colors', i <= part ? 'bg-emerald-500' : 'bg-border')} />
                  ))}
                </span>
              </div>
            )}
            {parts[part] && <Answers fields={parts[part].fields} claim={claim} />}
          </div>
        )
      case 3:
        return <StepManager email={setup.managerEmail} />
      case 4:
        return <StepVerify />
      default:
        return <StepLink state={state} url={url} setUrl={setUrl} error={error} submit={submit} connect={connect ? `/gbp-setup/${token}/connect` : null} />
    }
  }

  return (
    <main className="min-h-screen bg-background text-foreground">
      <div className={cn('mx-auto flex max-w-xl flex-col gap-5 px-4 pt-6', progress.all ? 'pb-10' : 'pb-32')}>
        <header className="flex flex-col gap-2">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">Genisys</p>
          <h1 className="text-[26px] font-semibold leading-tight tracking-tight">{claim ? 'Claim your Google Business Profile' : 'Set up your Google Business Profile'}</h1>
          <p className="text-[15px] leading-relaxed text-muted-foreground">
            {claim
              ? `Hi ${first}. Google Maps already lists ${setup.businessName}. Claim it and it’s yours to manage: it’s how people find you in local search, and where customers leave reviews. About 10 minutes, and we’ve written every answer for you.`
              : `Hi ${first}. This puts ${setup.businessName} on Google Maps and in local search, where customers leave reviews. About 10 minutes: we’ve written every answer, so you just tap Copy and paste.`}
          </p>
        </header>

        {progress.all || step === 1 || videoOpen ? (
          <Walkthrough onClose={!progress.all && step !== 1 ? () => setVideoOpen(false) : undefined} />
        ) : (
          <button
            type="button"
            onClick={() => setVideoOpen(true)}
            className="flex min-h-12 w-full items-center gap-3 rounded-xl border border-border bg-card px-4 text-left text-[14.5px] font-medium transition hover:bg-muted"
          >
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
              <Play className="h-4 w-4 translate-x-px" fill="currentColor" />
            </span>
            <span className="flex-1">Watch the walkthrough</span>
            <span className="text-[13px] text-muted-foreground">{WALKTHROUGH.seconds} sec</span>
          </button>
        )}

        {progress.all ? (
          <div className="flex flex-col gap-5">
            {titles.map((title, i) => (
              <section key={title} className="flex flex-col gap-4 rounded-2xl border border-border bg-card p-4">
                <div>
                  <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-400">
                    Step {i + 1} of {STEPS}
                  </p>
                  <h2 className="mt-0.5 text-[20px] font-semibold leading-snug">{title}</h2>
                </div>
                {stepBody(i + 1, true)}
              </section>
            ))}
          </div>
        ) : (
          <section id="gbp-step" className="flex scroll-mt-3 flex-col gap-4 rounded-2xl border border-border bg-card p-4">
            <div className="flex flex-col gap-2.5">
              <div className="flex items-baseline justify-between gap-3">
                <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-emerald-600 dark:text-emerald-400">
                  Step {step} of {STEPS}
                </p>
                {state === 'done' && step !== STEPS && <p className="text-[12px] font-medium text-emerald-600 dark:text-emerald-400">Link sent ✓</p>}
              </div>
              <div className="flex gap-1.5" role="progressbar" aria-label="Setup progress" aria-valuemin={1} aria-valuemax={STEPS} aria-valuenow={step}>
                {Array.from({ length: STEPS }, (_, i) => (
                  <span key={i} className={cn('h-1.5 flex-1 rounded-full transition-colors', i < step ? 'bg-emerald-500' : 'bg-border')} />
                ))}
              </div>
              <h2 className="text-[21px] font-semibold leading-snug">{titles[step - 1]}</h2>
            </div>
            {stepBody(step)}
          </section>
        )}

        <button
          type="button"
          onClick={() => {
            save({ ...progress, part, all: !progress.all })
            if (progress.all) toTop()
          }}
          className="mx-auto inline-flex min-h-11 items-center gap-2 rounded-lg px-3 text-[13.5px] text-muted-foreground underline-offset-4 transition hover:text-foreground hover:underline"
        >
          {progress.all ? <Rows3 className="h-4 w-4" /> : <ListChecks className="h-4 w-4" />}
          {progress.all ? 'Go back to one step at a time' : 'View all steps on one page'}
        </button>

        <p className="text-center text-[13px] text-muted-foreground">Stuck on a step? Reply to our text or email and we’ll walk you through it.</p>
      </div>

      {!progress.all && (
        <nav className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-background/95 backdrop-blur" aria-label="Steps">
          <div className="mx-auto flex max-w-xl gap-3 px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
            <button type="button" onClick={onBack} disabled={step === 1 && part === 0} className={cn(SECONDARY, 'w-[38%] shrink-0')}>
              <ArrowLeft className="h-5 w-5" /> Back
            </button>
            {step < STEPS ? (
              <button type="button" onClick={onNext} className={cn(PRIMARY, 'flex-1')}>
                Next <ArrowRight className="h-5 w-5" />
              </button>
            ) : (
              <p className="flex flex-1 items-center justify-center text-center text-[13.5px] leading-snug text-muted-foreground">{state === 'done' ? 'All done. Thank you!' : 'Last step: paste your link above.'}</p>
            )}
          </div>
        </nav>
      )}
    </main>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// The walkthrough video
// ---------------------------------------------------------------------------------------------------------------

function Walkthrough({ onClose }: { onClose?: () => void }) {
  return (
    <section className="overflow-hidden rounded-2xl border border-border bg-card">
      <div className="flex items-center gap-2.5 px-4 py-3">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-emerald-600 text-white">
          <Play className="h-3.5 w-3.5 translate-x-px" fill="currentColor" />
        </span>
        <p className="flex-1 text-[15px] font-semibold leading-snug">Watch this {WALKTHROUGH.seconds}-second walkthrough first</p>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="Hide the video" className="grid h-10 w-10 shrink-0 place-items-center rounded-lg text-muted-foreground transition hover:bg-muted">
            <ChevronDown className="h-5 w-5 rotate-180" />
          </button>
        )}
      </div>
      <video controls playsInline preload="metadata" poster={WALKTHROUGH.poster} className="block aspect-[4/5] max-h-[70vh] w-full bg-black object-contain">
        <source src={WALKTHROUGH.src} type="video/mp4" />
      </video>
    </section>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Step 1: claim the listing Google has, or start a new profile
// ---------------------------------------------------------------------------------------------------------------

function StepClaimOrNew({ setup, choice, onChoose }: { setup: PublicSetup; choice: Choice | null; onChoose: (c: Choice) => void }) {
  const claim = setup.mode === 'claim'
  const maybe = setup.mode === 'maybe'
  const one = setup.listings.length === 1
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14.5px] leading-relaxed text-muted-foreground">
        {claim
          ? one
            ? 'Google Maps already has a listing for you. Claim it instead of making a second one.'
            : 'Google lists you more than once. Claim the right one instead of making another.'
          : maybe
            ? `Google Maps lists ${one ? 'a business that may be yours' : 'businesses that may be yours'}. Is ${one ? 'it' : 'one of them'} you?`
            : 'Check Google Maps first: if you’re already there, claim that listing so you don’t end up with two.'}
      </p>

      <ChoiceCard
        selected={choice === 'claim'}
        onSelect={() => onChoose('claim')}
        title={claim ? 'Claim your Google listing' : maybe ? (one ? 'Yes, that’s my business' : 'One of these is my business') : 'I’m already on Google Maps'}
        hint={setup.listings.length ? setup.listings.map((l) => l.name).join(' · ') : 'Find your business and claim it'}
      >
        <a href={ADD_URL} target="_blank" rel="noreferrer" className={PRIMARY}>
          Claim it on Google <ExternalLink className="h-4 w-4" />
        </a>
        <p className="text-[14px] leading-relaxed">
          Sign in with your own Google account, type your business name, and pick it when Google shows it in the list. Google takes you from there, and the profile will belong to you.
        </p>
        {setup.listings.length > 0 && (
          <ul className="flex flex-col gap-2.5">
            {setup.listings.map((l) => (
              <li key={l.mapsUrl} className="flex flex-col gap-3 rounded-xl border border-border-soft bg-surface p-3.5">
                <span className="min-w-0">
                  <span className="flex items-start gap-1.5 text-[15px] font-medium">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0" /> <span className="min-w-0 break-words">{l.name}</span>
                  </span>
                  {l.address && <span className="mt-0.5 block break-words pl-[22px] text-[13px] text-muted-foreground">{l.address}</span>}
                </span>
                <a href={l.mapsUrl} target="_blank" rel="noreferrer" className={cn(SECONDARY, 'min-h-11 text-[14.5px]')}>
                  See it on Google Maps <ExternalLink className="h-4 w-4" />
                </a>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[13px] leading-snug text-muted-foreground">
          Already looking at it on Google Maps? Tap <b>Claim this business</b> (on Google Search it says <b>Own this business?</b>), then <b>Manage now</b>.
        </p>
        <p className="text-[13px] leading-snug text-muted-foreground">
          If Google says someone else already manages it, tap <b>Request access</b>, then text us and we’ll help.
          {claim && !one && ' Claim just one: once it’s yours, text us and we’ll help get the extras removed.'}
        </p>
      </ChoiceCard>

      <ChoiceCard
        selected={choice === 'new'}
        onSelect={() => onChoose('new')}
        title={claim ? 'That’s not my business' : maybe ? (one ? 'No, that’s not me' : 'None of these is mine') : 'I’m not on Google yet'}
        hint="Start a new profile with your own Google account"
      >
        <p className="text-[14px] leading-relaxed">Open Google’s setup page and sign in with your own Google account (create one if you don’t have it). The profile will belong to you.</p>
        <a href={CREATE_URL} target="_blank" rel="noreferrer" className={PRIMARY}>
          Start a new profile <ExternalLink className="h-4 w-4" />
        </a>
      </ChoiceCard>

      <p className="text-[13px] leading-snug text-muted-foreground">Keep this page open. When Google starts asking questions, tap Next here for the answers.</p>
    </div>
  )
}

function ChoiceCard({ selected, onSelect, title, hint, children }: { selected: boolean; onSelect: () => void; title: string; hint: string; children: React.ReactNode }) {
  return (
    <div className={cn('rounded-2xl border-2 transition-colors', selected ? 'border-emerald-500 bg-emerald-500/[0.06]' : 'border-border bg-background')}>
      <button type="button" onClick={onSelect} aria-expanded={selected} className="flex min-h-16 w-full items-center gap-3 p-4 text-left">
        <span className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-full border-2', selected ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-muted-foreground/50')}>
          {selected && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16.5px] font-semibold leading-snug">{title}</span>
          <span className="mt-0.5 block break-words text-[13.5px] leading-snug text-muted-foreground">{hint}</span>
        </span>
      </button>
      {selected && <div className="flex flex-col gap-3 px-4 pb-4">{children}</div>}
    </div>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Step 2: the answers to copy into Google
// ---------------------------------------------------------------------------------------------------------------

function AnswersIntro({ claim }: { claim: boolean }) {
  return (
    <p className="text-[14.5px] leading-relaxed text-muted-foreground">
      {claim ? 'On your Google profile, open Edit profile and make each of these match. Tap Copy, switch to Google, and paste.' : 'Google asks these in about this order. For each one: tap Copy, switch to Google, and paste.'}
    </p>
  )
}

function Answers({ fields, claim }: { fields: OwnerField[]; claim: boolean }) {
  return (
    <div className="flex flex-col gap-3">
      {!claim && fields.some((f) => f.id === 'areas') && <StorefrontCallout />}
      {fields.map((f) => (
        <Answer key={f.id} field={f} />
      ))}
    </div>
  )
}

/** The one question contractors get wrong: a storefront puts their home address on Google Maps. */
function StorefrontCallout() {
  return (
    <div className="rounded-xl border border-amber-500/50 bg-amber-500/10 p-3.5">
      <p className="text-[12px] font-semibold uppercase tracking-[0.12em] text-amber-700 dark:text-amber-300">The #1 mistake</p>
      <p className="mt-1 text-[14px] leading-snug">
        Google asks: <b>“Do you want to add a location customers can visit?”</b>
      </p>
      <div className="mt-2.5 grid grid-cols-2 gap-2 text-[13px] leading-snug">
        <div className="rounded-lg border border-emerald-500/50 bg-emerald-500/10 p-2.5">
          <p className="text-[15px] font-bold text-emerald-700 dark:text-emerald-300">No</p>
          <p className="mt-0.5">You go to your customers. Add the towns you serve; your home address stays private.</p>
        </div>
        <div className="rounded-lg border border-border bg-card p-2.5">
          <p className="text-[15px] font-bold">Yes</p>
          <p className="mt-0.5 text-muted-foreground">Only if customers come to your shop or office.</p>
        </div>
      </div>
    </div>
  )
}

function Answer({ field }: { field: OwnerField }) {
  if (field.guide) {
    return (
      <div className="flex flex-col gap-1 rounded-xl border border-border-soft bg-surface p-3.5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{field.label}</p>
        <p className="text-[14.5px] leading-relaxed">{field.text}</p>
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border-soft bg-surface p-3.5">
      <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">{field.label}</p>
      <p className={cn('whitespace-pre-wrap break-words text-[15.5px] leading-relaxed', field.mono && 'font-mono text-[14.5px]')}>{field.text}</p>
      <CopyButton text={field.text} what={field.label} />
      {field.note && <p className="text-[13px] leading-snug text-muted-foreground">{field.note}</p>}
    </div>
  )
}

/** Copies, then says so: the button turns green and reads Copied ✓ (and a buzz on phones that can). */
function CopyButton({ text, what }: { text: string; what: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      aria-label={copied ? `Copied ${what}` : `Copy ${what}`}
      onClick={async () => {
        if (await copyText(text)) {
          navigator.vibrate?.(15)
          setCopied(true)
          setTimeout(() => setCopied(false), 1800)
        }
      }}
      className={cn(
        BIG,
        'border',
        copied ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-border bg-card text-foreground hover:bg-muted',
      )}
    >
      {!copied && <Copy className="h-5 w-5" />}
      <span aria-live="polite">{copied ? 'Copied ✓' : 'Copy'}</span>
    </button>
  )
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    // Older phones, or a page the browser won't give the clipboard to: copy through a hidden field instead.
    try {
      const el = document.createElement('textarea')
      el.value = text
      el.setAttribute('readonly', '')
      el.style.position = 'fixed'
      el.style.opacity = '0'
      document.body.appendChild(el)
      el.select()
      const ok = document.execCommand('copy')
      el.remove()
      return ok
    } catch {
      return false
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Steps 3 to 5
// ---------------------------------------------------------------------------------------------------------------

const TAP_PATH = ['3-dot menu', 'Business Profile settings', 'People and access', 'Add', 'Manager']

function StepManager({ email }: { email: string }) {
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[14.5px] leading-relaxed text-muted-foreground">So we can keep your profile up to date for you. First copy our email:</p>
      <div className="flex flex-col gap-2 rounded-xl border border-border-soft bg-surface p-3.5">
        <p className="text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">Genisys email</p>
        <p className="break-all font-mono text-[17px] font-medium">{email}</p>
        <CopyButton text={email} what="Genisys email" />
      </div>
      <div className="flex flex-col gap-2.5">
        <p className="text-[14.5px] leading-relaxed">Then, on your Google profile, tap:</p>
        <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
          {TAP_PATH.map((t, i) => (
            <li key={t} className="flex items-center gap-1.5">
              <span className="rounded-lg border border-border bg-background px-2.5 py-1.5 text-[14px] font-medium">{t === '3-dot menu' ? '⋮ 3-dot menu' : t}</span>
              {i < TAP_PATH.length - 1 && <ArrowRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}
            </li>
          ))}
        </ol>
        <p className="text-[13.5px] leading-snug text-muted-foreground">
          After <b>Add</b>, paste our email, choose <b>Manager</b>, then tap <b>Invite</b>.
        </p>
      </div>
    </div>
  )
}

const CLIP = ['Your business name: on your truck, a sign or paperwork', 'Your tools or equipment', 'You at work']

function StepVerify() {
  const [done, setDone] = useState<boolean[]>(CLIP.map(() => false))
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14.5px] leading-relaxed text-muted-foreground">
        Google needs to confirm the business is yours before the profile shows up. Tap <b className="text-foreground">Verify</b> on your profile and follow what it asks. It’s usually a short
        video: one unbroken clip, no cuts, that shows:
      </p>
      <ul className="flex flex-col gap-2">
        {CLIP.map((c, i) => (
          <li key={c}>
            <button
              type="button"
              aria-pressed={done[i]}
              onClick={() => setDone((d) => d.map((v, k) => (k === i ? !v : v)))}
              className={cn('flex min-h-14 w-full items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left text-[15px] leading-snug transition', done[i] ? 'border-emerald-500/60 bg-emerald-500/10' : 'border-border-soft bg-surface')}
            >
              <span className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-md border-2', done[i] ? 'border-emerald-500 bg-emerald-500 text-white' : 'border-muted-foreground/50')}>
                {done[i] && <Check className="h-4 w-4" strokeWidth={3} />}
              </span>
              {c}
            </button>
          </li>
        ))}
      </ul>
      <p className="text-[13px] leading-snug text-muted-foreground">Tick them off as you plan the clip, then record it all in one take.</p>
    </div>
  )
}

function StepLink({ state, url, setUrl, error, submit, connect }: { state: 'idle' | 'sending' | 'done' | 'error'; url: string; setUrl: (v: string) => void; error: string | null; submit: () => void; connect: string | null }) {
  if (state === 'done') {
    return (
      <div className="flex flex-col gap-4">
        <p className="flex items-center gap-2.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3.5 py-3 text-[15px] text-emerald-700 dark:text-emerald-300">
          <Check className="h-5 w-5 shrink-0" /> Got it, thank you!{connect ? '' : ' We’ll take it from here.'}
        </p>
        {connect && (
          <>
            <p className="text-[14.5px] leading-relaxed text-muted-foreground">
              One more tap and we’ll keep your profile up to date for you: your website, services, towns, job photos and a weekly update.
            </p>
            <a href={connect} className={PRIMARY}>
              Connect Google <ArrowRight className="h-5 w-5" />
            </a>
          </>
        )}
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-3">
      <p className="text-[14.5px] leading-relaxed text-muted-foreground">
        On your Google profile, tap <b className="text-foreground">Share</b>, copy the link, and paste it here so we know it’s done.
      </p>
      <input
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://maps.app.goo.gl/…"
        inputMode="url"
        autoCapitalize="off"
        autoCorrect="off"
        aria-label="Your Google profile link"
        className="h-12 w-full min-w-0 rounded-xl border border-border bg-background px-3.5 text-[16px] outline-none focus:border-foreground/40"
      />
      {error && <p className="text-[13.5px] text-destructive">{error}</p>}
      <button type="button" onClick={submit} disabled={state === 'sending' || !url.trim()} className={PRIMARY}>
        {state === 'sending' ? <Loader2 className="h-5 w-5 animate-spin" /> : <Check className="h-5 w-5" strokeWidth={3} />} I’m done
      </button>
    </div>
  )
}
