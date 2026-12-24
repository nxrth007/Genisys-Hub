'use client'

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { cn } from '@/lib/utils'
import s from './os-page.module.css'

/**
 * What runs on its own, played out on two phones: the customer's and the owner's. The texts are the ones that
 * really go out, cut short where marked: client-kit.ts (missed call, quote form, review request) and
 * owner-text-plan.ts (DONE, "Sent to …"). When one of those changes, change it here.
 */
type Text = { who: 'them' | 'you'; kind: 'in' | 'out' | 'event'; text: string }
type Step = { when: string; title: string; body: string; texts: Text[] }
type Scenario = { key: string; tab: string; customer: string; steps: Step[] }

const SCENARIOS: Scenario[] = [
  {
    key: 'missed',
    tab: 'You miss a call',
    customer: 'James',
    steps: [
      {
        when: '2:14 PM',
        title: 'James calls. You’re on a roof.',
        body: 'Your phone rings for about 25 seconds. Then James hears that you’ll text right back.',
        texts: [
          { who: 'them', kind: 'event', text: 'Called Summit Ridge Roofing. No answer.' },
          { who: 'you', kind: 'event', text: 'Missed call' },
        ],
      },
      {
        when: '2:15 PM',
        title: 'You hear about it',
        body: 'A text and an email, at any hour.',
        texts: [{ who: 'you', kind: 'in', text: 'Hey, Mike!\n\nYou just missed a call from\n\n(413) 555-0147. Please get back to them ASAP before lead gets cold.' }],
      },
      {
        when: '2:15 PM',
        title: 'James hears from you',
        body: 'From your business number, with a link to your website for a free quote.',
        texts: [{ who: 'them', kind: 'in', text: 'Hey, sorry I missed your call! I’ll get back to you asap.\n\nIf you want to give me a few details about the job that would be great. You can click this link for a free quote summitridge.example.com\n\n- Mike from Summit Ridge Roofing' }],
      },
      {
        when: '2:17 PM',
        title: 'No reply yet? One nudge.',
        body: 'Two minutes later, and only if they’ve gone quiet. James is already on your jobs board as a missed call lead.',
        texts: [
          { who: 'them', kind: 'in', text: 'Look forward to hearing from you. Any questions I can answer here for ya?' },
          { who: 'them', kind: 'out', text: 'Looking for a quote on new gutters for a ranch house' },
        ],
      },
    ],
  },
  {
    key: 'form',
    tab: 'Your website gets a lead',
    customer: 'Sarah',
    steps: [
      {
        when: '6:40 PM',
        title: 'Sarah asks for a quote on your website',
        body: 'On the form or in the chat box. Obvious sales pitches get held back.',
        texts: [{ who: 'them', kind: 'event', text: 'Sent your quote form: “Leak over my kitchen”' }],
      },
      {
        when: '6:41 PM',
        title: 'You get the details',
        body: 'Name, number and email, by text and by email.',
        texts: [{ who: 'you', kind: 'in', text: 'New lead from website!\n\nInfo:\n- Name: Sarah Mitchell\n- Email: sarah.mitchell@example.com\n- Phone: (413) 555-0123\n\nWe’ve let them know you’ll be in touch soon!' }],
      },
      {
        when: '6:41 PM',
        title: 'Sarah knows you got it',
        body: 'Before there’s time to try the next contractor on the list.',
        texts: [{ who: 'them', kind: 'in', text: 'Hey Sarah! Just got your quote form.\n\nI’ll be in touch with you shortly. Please feel free to reach out to us directly at (617) 555-0142\n\n- Mike Daniels at Summit Ridge Roofing' }],
      },
      {
        when: '6:48 PM',
        title: 'You answer from your own texts',
        body: 'Reply to the alert and it goes to Sarah from your business number, not your cell.',
        texts: [
          { who: 'you', kind: 'out', text: 'I can come by tomorrow at 9. Does that work?' },
          { who: 'you', kind: 'in', text: 'Sent to Sarah Mitchell.' },
          { who: 'them', kind: 'in', text: 'I can come by tomorrow at 9. Does that work?' },
        ],
      },
    ],
  },
  {
    key: 'done',
    tab: 'You finish a job',
    customer: 'Robert',
    steps: [
      {
        when: '3:00 PM',
        title: 'You text DONE',
        body: 'With the customer’s number. Dragging the job to Job Completed on your board does the same.',
        texts: [
          { who: 'you', kind: 'out', text: 'DONE 413-555-0178 Robert' },
          { who: 'you', kind: 'in', text: 'Got it. Robert gets Summit Ridge Roofing’s review request in about 20 minutes, then a reminder or two. Reply UNDO in the next 20 minutes to stop it.' },
        ],
      },
      {
        when: '3:20 PM',
        title: 'Robert gets asked for a review',
        body: 'By text, and by email if you have the address.',
        texts: [{ who: 'them', kind: 'in', text: 'Hey Robert 🙂 We appreciate your business and loved having you as a customer! It would mean the world to us if you could leave a few sentence review online for us!⭐️ […]\n\n- Mike at Summit Ridge Roofing' }],
      },
      {
        when: 'Next day',
        title: 'A reminder, if it’s needed',
        body: 'Once Robert opens the review link, the reminders stop.',
        texts: [{ who: 'them', kind: 'in', text: 'Hey not sure if you saw this but It’ll take less than 30 seconds and seriously has a huge impact for us […]' }],
      },
      {
        when: 'A week later',
        title: 'And one more',
        body: 'You never have to remember to ask.',
        texts: [{ who: 'them', kind: 'in', text: 'Hey we’d really appreciate it if you left us a review! […]' }],
      },
    ],
  },
]

/** How long each step is on screen before the next one plays. */
const STEP_MS = 2800

const STILL = '(prefers-reduced-motion: reduce)'
const onStill = (cb: () => void) => {
  const m = window.matchMedia(STILL)
  m.addEventListener('change', cb)
  return () => m.removeEventListener('change', cb)
}

export function Scenarios() {
  const [which, setWhich] = useState(0)
  const [step, setStep] = useState(0)
  // Plays by itself until someone picks a step; picking a scenario starts it over.
  const [playing, setPlaying] = useState(true)
  const [seen, setSeen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const still = useSyncExternalStore(onStill, () => window.matchMedia(STILL).matches, () => false)

  const sc = SCENARIOS[which]
  const last = sc.steps.length - 1
  const at = still && playing ? last : step

  useEffect(() => {
    const el = box.current
    if (!el) return
    // On screen once it reaches the middle of it, however tall it is.
    const io = new IntersectionObserver((es) => setSeen(es[es.length - 1].isIntersecting), { rootMargin: '-35% 0px -35% 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  useEffect(() => {
    if (!playing || !seen || still || step >= last) return
    const t = window.setTimeout(() => setStep((n) => n + 1), STEP_MS)
    return () => window.clearTimeout(t)
  }, [playing, seen, still, step, last, which])

  const pick = (i: number) => {
    setWhich(i)
    setStep(0)
    setPlaying(true)
  }

  const texts = (who: Text['who']) => sc.steps.slice(0, at + 1).flatMap((st, i) => st.texts.filter((t) => t.who === who).map((t, j) => ({ ...t, id: `${sc.key}-${i}-${j}` })))

  return (
    <div className={s.scenarios} ref={box}>
      <div className={s.tabs} role="group" aria-label="What happens when">
        {SCENARIOS.map((x, i) => (
          <button key={x.key} type="button" aria-pressed={i === which} onClick={() => pick(i)}>
            {x.tab}
          </button>
        ))}
      </div>
      <div className={s.play}>
        <ol className={s.steps}>
          {sc.steps.map((st, i) => (
            <li key={`${sc.key}-${i}`} className={cn(i === at && s.stepOn, i < at && s.stepPast)}>
              <button
                type="button"
                aria-current={i === at ? 'step' : undefined}
                onClick={() => {
                  setPlaying(false)
                  setStep(i)
                }}
              >
                <span className={s.when}>{st.when}</span>
                <span>
                  <b>{st.title}</b>
                  <span className={s.stepBody}>{st.body}</span>
                </span>
              </button>
              {/* On a phone the texts sit under the step they belong to, instead of on the two handsets. */}
              <ul className={s.inline}>
                {st.texts.map((t) => (
                  <li key={`${t.who}-${t.text}`}>
                    <span className={s.whose}>{t.who === 'you' ? 'Your phone' : `${sc.customer}’s phone`}</span>
                    <span className={t.kind === 'event' ? s.event : t.kind === 'out' ? s.out : s.in}>{t.text}</span>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ol>
        <Handset owner={`${sc.customer}’s phone`} from="Summit Ridge Roofing" texts={texts('them')} />
        <Handset owner="Your phone" from="Your business number" texts={texts('you')} />
      </div>
    </div>
  )
}

/** A phone open on one conversation; the newest text sits at the bottom, as on a real one. */
function Handset({ owner, from, texts }: { owner: string; from: string; texts: (Text & { id: string })[] }) {
  return (
    <figure className={s.handset}>
      <figcaption>{owner}</figcaption>
      <div className={s.screen}>
        <p className={s.from}>{from}</p>
        <ul>
          {texts.map((t) => (
            <li key={t.id} className={t.kind === 'event' ? s.event : t.kind === 'out' ? s.out : s.in}>
              {t.text}
            </li>
          ))}
        </ul>
      </div>
    </figure>
  )
}
