'use client'

import { useEffect, useRef, useState } from 'react'
import { WhiteFire } from '@/components/genisys-os/white-fire'
import s from './os-page.module.css'

/**
 * Genisys OS itself, with the entrance's fire standing on its top edge (as it stands on the Dashboard's
 * results). The menu in the picture works: every screen was taken at one size, so the same five spots sit over
 * the menu in all of them, down the left on a computer and along the bottom on a phone.
 */
const SCREENS = [
  { key: 'dashboard', label: 'Dashboard', says: 'Every lead, call, text and booking, counted against the month before.' },
  { key: 'conversations', label: 'Conversations', says: 'Texts, calls and website leads. One thread for each customer.' },
  { key: 'calendars', label: 'Calendars', says: 'Your estimates and jobs. Book someone in or block time off.' },
  { key: 'contacts', label: 'Contacts', says: 'Everyone who called, texted or filled out your form, and how they found you.' },
  { key: 'opportunities', label: 'Opportunities', says: 'Every job as a card. Drag it from first call to finished.' },
] as const

type Key = (typeof SCREENS)[number]['key']

export function HeroStage() {
  const [on, setOn] = useState<Key>('conversations')
  // The other four screens load once the page has settled.
  const [warm, setWarm] = useState(false)
  const never = useRef(false)

  useEffect(() => {
    const t = window.setTimeout(() => setWarm(true), 1200)
    return () => window.clearTimeout(t)
  }, [])

  const open = (key: Key) => {
    setWarm(true)
    setOn(key)
  }

  return (
    <div className={s.stage}>
      <div className={s.fire} aria-hidden>
        <WhiteFire leaving={never} center={0.5} fps={30} />
      </div>
      <div className={`gos-brackets ${s.window}`}>
        {SCREENS.map((x) =>
          warm || x.key === on ? (
            <picture key={x.key} className={x.key === on ? s.shown : s.hidden}>
              <source media="(max-width: 820px)" srcSet={`/os/phone-${x.key}.webp`} width={780} height={1688} />
              <img
                src={`/os/desk-${x.key}-s.webp`}
                srcSet={`/os/desk-${x.key}-s.webp 1440w, /os/desk-${x.key}.webp 2560w`}
                sizes="(max-width: 1296px) 94vw, 1200px"
                width={2560}
                height={1600}
                alt={`${x.label} in Genisys OS. ${x.says}`}
                fetchPriority={x.key === 'conversations' ? 'high' : 'auto'}
              />
            </picture>
          ) : null,
        )}
        {SCREENS.map((x, i) => (
          <button key={x.key} type="button" className={s.spot} style={{ '--i': i } as React.CSSProperties} aria-pressed={x.key === on} aria-label={`Show ${x.label}`} onClick={() => open(x.key)} />
        ))}
      </div>
      <div className={s.caption}>
        <p aria-live="polite">
          <b>{SCREENS.find((x) => x.key === on)?.label}.</b> {SCREENS.find((x) => x.key === on)?.says}
        </p>
        <p className={s.hint}>
          <i className="gos-pip gos-pip-live" aria-hidden />
          The menu works. Try it.
        </p>
      </div>
      <p className={s.fine}>The real app, filled in for a made-up roofing company.</p>
    </div>
  )
}
