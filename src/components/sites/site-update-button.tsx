'use client'

import { useEffect, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Loader2, MessageSquareShare, X } from 'lucide-react'
import { packetLines } from '@/lib/delivery-packet/plan'
import { checkBody, checkEmailTo, googleStepLines, prettyPhone, SITE_UPDATE_EMAIL_FROM, siteUpdateBody, siteUpdateBodyMax, siteUpdateLoginLines, type GoogleStepKind, type SiteUpdateSent, type SiteUpdateView } from '@/lib/hl/site-update-plan'
import { postAction } from './confirm-dialog'

const when = (iso: string) => new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })

/** " and owner@example.com" when the email copy went; a note when it was asked for and didn't. */
const emailNote = (e: SiteUpdateSent['email']) => (!e ? '' : e.ok ? ` and ${e.to}` : ` (the email to ${e.to} didn’t go: ${e.detail ?? 'failed'})`)

/** ", with the Google step, the packet and a login" for a send's line; blank when none went. */
const extras = (google: boolean, packet: boolean, login: string | null, o: { named?: boolean } = {}) => {
  const parts = [google && 'the Google step', packet && (o.named ? 'the Delivery Packet' : 'the packet'), login && (o.named ? `a login for ${login}` : 'a login')].filter(Boolean)
  return parts.length ? `, with ${parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0]}` : ''
}

/** What ticking the Google step sends. */
const GOOGLE_STEP: Record<GoogleStepKind, string> = {
  setup: 'Their setup page: every answer written, the video, and how to verify.',
  claim: 'Their setup page: how to claim the listing, every answer written, and the video.',
  link: 'The steps, in the Google Maps app.',
}

/**
 * "Send Site Update" (Alex, 2026-11-25), at the right end of the folder's Site/Repo/Stripe strip
 * once the site is live on their own domain: a text to the owner from Lead Genisys's GHL
 * sub-account with the first draft's link, what they still have to do on Google (2026-12-29), their
 * Delivery Packet PDF (2026-12-10) and their Genisys OS login. Nothing is sent without the press in the preview; the last send shows under
 * the button.
 */
export function SiteUpdateButton({ clientId }: { clientId: string }) {
  const [open, setOpen] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const q = useQuery<SiteUpdateView>({
    queryKey: ['site-update', clientId],
    queryFn: async () => {
      const res = await fetch(`/api/clients/${clientId}/site-update`, { cache: 'no-store' })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return res.json()
    },
    staleTime: 30_000,
    retry: false,
  })
  const view = q.data
  if (!view?.ready) return null
  const last = view.last
  return (
    <div className="ml-auto flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[13px] font-medium text-foreground transition hover:bg-muted"
      >
        <MessageSquareShare className="h-4 w-4" /> Send Site Update
      </button>
      {msg ? (
        <p className="text-[11.5px] text-foreground/90">{msg}</p>
      ) : last ? (
        <p className="max-w-[320px] text-right text-[11.5px] text-muted-foreground">
          {last.ok ? `Sent ${when(last.at)} to ${prettyPhone(last.to)}${emailNote(last.email)} by ${last.by}${extras(!!last.google, !!last.packet, last.login)}` : `Didn’t go out ${when(last.at)}: ${last.detail ?? 'failed'}`}
        </p>
      ) : null}
      {open && (
        <SendDialog
          clientId={clientId}
          view={view}
          onClose={() => setOpen(false)}
          onSent={(m) => {
            setMsg(m)
            setOpen(false)
            void q.refetch()
          }}
        />
      )}
    </div>
  )
}

/**
 * Who to, the message (Alex's words to start with, and his to change: "let me edit that text message",
 * 2026-11-28), and whether the Google step, the Delivery Packet and their login go after it; then the press. The lines
 * added after the message aren't editable: their links are made only when the text goes.
 */
function SendDialog({ clientId, view, onClose, onSent }: { clientId: string; view: SiteUpdateView; onClose: () => void; onSent: (msg: string) => void }) {
  const [to, setTo] = useState(view.to ? prettyPhone(view.to) : '')
  const [email, setEmail] = useState(view.email ?? '')
  const [withLogin, setWithLogin] = useState(view.canLogin && !!view.email)
  const [withPacket, setWithPacket] = useState(true)
  const [withGoogle, setWithGoogle] = useState(view.google.on)
  const [withEmail, setWithEmail] = useState(!!view.email)
  const usual = siteUpdateBody({ firstName: view.firstName, siteUrl: view.siteUrl ?? '' })
  const [body, setBody] = useState(usual)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const hasLogin = view.logins.includes(email.trim().toLowerCase())
  const hasPassword = view.passworded.includes(email.trim().toLowerCase())
  const step = withGoogle ? view.google.kind : null
  const max = siteUpdateBodyMax(!!step)
  const checked = checkBody(body, !!step)
  const tooLong = body.trim().length > max
  const emailCheck = withEmail ? checkEmailTo(email) : null
  const emailError = emailCheck && 'error' in emailCheck && email.trim() ? emailCheck.error : null

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !busy && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  // The links here are stand-ins: the real ones are made only when it's sent.
  const added = [
    step ? googleStepLines(step, { link: '(the link to their Google setup page)', siteUrl: view.siteUrl ?? '' }) : null,
    withPacket ? packetLines('(the link to their packet)') : null,
    withLogin ? siteUpdateLoginLines({ link: hasPassword ? null : '(their link to choose a password)', email: email.trim() || 'their email', signInUrl: view.signInUrl }) : null,
  ]
    .filter(Boolean)
    .join('\n\n')
  const previewHref = `/api/clients/${clientId}/delivery-packet${withLogin && !hasPassword ? '?login=1' : ''}`

  async function send() {
    setBusy(true)
    setError(null)
    const r = await postAction(`/api/clients/${clientId}/site-update`, { to, email: email.trim() || null, includeLogin: withLogin, includePacket: withPacket, includeGoogle: !!step, emailToo: withEmail, message: body })
    setBusy(false)
    if (!r.ok) return setError(r.reason)
    const emailed = r.data.emailed ? { to: String(r.data.emailed), ok: true, detail: null } : r.data.emailError ? { to: email.trim(), ok: false, detail: String(r.data.emailError) } : undefined
    onSent(`Sent to ${String(r.data.to ?? to)}${emailNote(emailed)}${extras(!!r.data.google, r.data.packet === true, r.data.login ? String(r.data.login) : null, { named: true })}.`)
  }

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 pt-[6vh] backdrop-blur-sm" onMouseDown={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label="Send the site update" className="w-full max-w-xl rounded-xl border border-border bg-popover text-left shadow-pop" onMouseDown={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-4 px-5 pt-4">
          <h2 className="text-[15px] font-semibold text-foreground">Send {view.business} their site update?</h2>
          <button type="button" onClick={onClose} disabled={busy} className="grid h-8 w-8 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex flex-col gap-3 px-5 py-3 text-[13px] text-foreground/90">
          <p className="text-[12.5px] text-muted-foreground">
            The text goes out from Lead Genisys’s GHL sub-account, the line our texts to clients come from{withEmail ? `; the email from ${SITE_UPDATE_EMAIL_FROM}, so their replies come to you` : ''}.
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">To (the owner’s cell)</span>
            <input
              type="tel"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              placeholder="(555) 123-4567"
              className="h-9 rounded-lg border border-border bg-card px-3 text-[13px] text-foreground outline-none focus:border-foreground/40"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[12px] text-muted-foreground">Their email (the email copy goes here, and it’s what they sign in with)</span>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="owner@example.com"
              className="h-9 rounded-lg border border-border bg-card px-3 text-[13px] text-foreground outline-none focus:border-foreground/40"
            />
            {emailError && <span className="text-[12px] text-red-500">{emailError}</span>}
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={withEmail} onChange={(e) => setWithEmail(e.target.checked)} className="mt-0.5" />
            <span>Email it to them too (the same message, with the same links)</span>
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={!!step} disabled={!view.google.kind} onChange={(e) => setWithGoogle(e.target.checked)} className="mt-0.5" />
            <span>
              Tell them what to do on Google
              <span className="block text-[12px] text-muted-foreground">
                {view.google.why}
                {view.google.kind && ` ${GOOGLE_STEP[view.google.kind]}`}
              </span>
            </span>
          </label>
          <div className="flex items-start gap-2">
            <input id="site-update-packet" type="checkbox" checked={withPacket} onChange={(e) => setWithPacket(e.target.checked)} className="mt-0.5" />
            <span>
              <label htmlFor="site-update-packet">Send Delivery Packet PDF</label>
              <span className="block text-[12px] text-muted-foreground">
                A plain-English PDF of what we’ve built for them, how their SEO works and what the plan covers.{' '}
                <a href={previewHref} target="_blank" rel="noreferrer" className="text-foreground/80 underline underline-offset-2 hover:text-foreground">
                  Preview
                </a>
              </span>
            </span>
          </div>
          <label className="flex items-start gap-2">
            <input type="checkbox" checked={withLogin} disabled={!view.canLogin} onChange={(e) => setWithLogin(e.target.checked)} className="mt-0.5" />
            <span>
              Include their Genisys OS login ({hasPassword ? 'where to sign in' : 'a link to choose their password, good for 7 days'})
              {!view.canLogin && <span className="block text-[12px] text-muted-foreground">They have no Genisys OS sub-account yet, so there’s no login to send.</span>}
              {hasPassword && withLogin && <span className="block text-[12px] text-muted-foreground">{email.trim()} has already chosen a password, so no new link goes.</span>}
              {hasLogin && !hasPassword && withLogin && <span className="block text-[12px] text-muted-foreground">{email.trim()} already has a login: this sends a fresh link and the old one stops working.</span>}
            </span>
          </label>
          <label className="flex flex-col gap-1">
            <span className="flex items-baseline justify-between gap-3 text-[12px] text-muted-foreground">
              <span>The message (change it to say what you need)</span>
              <span className="flex items-baseline gap-3">
                {body !== usual && (
                  <button type="button" onClick={() => setBody(usual)} className="text-[12px] text-foreground/80 underline underline-offset-2 hover:text-foreground">
                    Put the usual message back
                  </button>
                )}
                <span className={tooLong ? 'text-red-500' : undefined}>
                  {body.trim().length.toLocaleString('en-US')}/{max.toLocaleString('en-US')}
                </span>
              </span>
            </span>
            <textarea
              value={body}
              onChange={(e) => setBody(e.target.value)}
              rows={10}
              className="max-h-[360px] min-h-[160px] resize-y rounded-lg border border-border bg-card px-3 py-2.5 font-sans text-[12.5px] leading-relaxed text-foreground outline-none focus:border-foreground/40"
            />
          </label>
          {added && (
            <div className="flex flex-col gap-1">
              <span className="text-[12px] text-muted-foreground">Added after your message when it sends (the links are made then):</span>
              <pre className="whitespace-pre-wrap break-words rounded-lg border border-dashed border-border bg-muted/40 px-3 py-2.5 font-sans text-[12.5px] leading-relaxed text-foreground/75">{added}</pre>
            </div>
          )}
        </div>
        {(error || 'error' in checked) && <p className="mx-5 mb-3 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-[12.5px] leading-snug text-foreground">{error ?? ('error' in checked ? checked.error : '')}</p>}
        <div className="flex justify-end gap-2 border-t border-border px-5 py-3">
          <button type="button" onClick={onClose} disabled={busy} className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-card px-3 py-1.5 text-[12.5px] font-medium text-foreground transition hover:bg-muted disabled:opacity-50">
            Cancel
          </button>
          <button
            type="button"
            onClick={send}
            disabled={busy || !to.trim() || (withLogin && !email.trim()) || (!!emailCheck && 'error' in emailCheck) || 'error' in checked}
            className="inline-flex items-center gap-1.5 rounded-lg border border-foreground/20 bg-foreground px-3 py-1.5 text-[12.5px] font-medium text-background transition hover:opacity-90 disabled:opacity-50"
          >
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />} {busy && withPacket ? 'Making the packet and sending…' : withEmail ? 'Send the text and email' : 'Send the text'}
          </button>
        </div>
      </div>
    </div>
  )
}
