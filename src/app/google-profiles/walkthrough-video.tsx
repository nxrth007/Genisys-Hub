'use client'

import { useState } from 'react'
import { Check, Copy, Download, Play, X } from 'lucide-react'
import { WALKTHROUGH } from '@/lib/gbp-walkthrough'

const btn = 'inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[12.5px] transition hover:bg-muted'
const length = `${Math.floor(WALKTHROUGH.seconds / 60)}:${String(WALKTHROUGH.seconds % 60).padStart(2, '0')}`

/** The walkthrough owners get on their setup page: watch it, or send anyone the link. It plays without a login. */
export function WalkthroughVideo() {
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState(false)
  async function copy() {
    const link = `${window.location.origin}${WALKTHROUGH.src}`
    try {
      await navigator.clipboard.writeText(link)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      window.prompt('Copy this link:', link)
    }
  }
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 text-[12.5px]">
        <span className="font-medium">Setup video</span>
        <span className="mr-1 text-muted-foreground">Shows an owner how to set up their Google profile. {length}, plays without a login.</span>
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className={btn}>
          {open ? <X className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} {open ? 'Close' : 'Watch'}
        </button>
        <button type="button" onClick={copy} className={btn}>
          {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />} {copied ? 'Copied' : 'Copy link'}
        </button>
        <a href={WALKTHROUGH.src} download="google-profile-setup.mp4" className={btn}>
          <Download className="h-3.5 w-3.5" /> Download
        </a>
      </div>
      {open && (
        <video controls autoPlay playsInline poster={WALKTHROUGH.poster} className="aspect-[4/5] max-h-[70vh] w-full max-w-md rounded-xl bg-black object-contain">
          <source src={WALKTHROUGH.src} type="video/mp4" />
        </video>
      )}
    </section>
  )
}
