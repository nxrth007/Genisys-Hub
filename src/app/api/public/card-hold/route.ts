import { NextRequest, NextResponse } from 'next/server'
import { finishSignup, startHold } from '@/lib/card-hold'
import { START_OVER_WORDS, TOO_MANY_WORDS, TRY_LATER_WORDS } from '@/lib/card-hold-plan'
import { hubAlertThrottled } from '@/lib/hub-alerts'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'
import { CARD_HOLD_TEST, SIGNUP_OFFER } from '@/lib/signup-offer'
import { TagadaUnavailable } from '@/lib/tagada'
import type { PayMode } from '@/lib/tagada-pay'

/**
 * POST /api/public/card-hold: the $1 card check, asked by free.leadgenisys.com (src/lib/card-hold.ts).
 *
 *   { step: 'start', signup_id, email, payment_method }   payment_method is Tagada's id for the card (inst_…).
 *                                                         The card number never comes here.
 *     200 { client_secret }        the page has the bank confirm it
 *     200 { done: true }           they're already signed up: ask 'finish'
 *     409 { error, prepaid? }      the page shows the words
 *   { step: 'finish', signup_id }
 *     200 { done: true, session_id }   the $1 is let go and the free trial has started
 *     200 { waiting: true }            ask again in a second
 *     409 { error }                    the bank said no: the page shows the words
 *   503 { error }    Tagada can't be asked. Or it's switched off (signup-offer.ts), which is { off: true }.
 *
 * Public, since the page's visitors have no login: only the page's own address is answered, few tries are
 * allowed (stolen cards get tested on $1 checks), and a start needs the sign-up the Hub was told about.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const LIVE_ORIGIN = 'https://free.leadgenisys.com'
const TEST_ORIGINS = [/^https:\/\/[a-z0-9-]+\.lovable\.app$/, /^https:\/\/[a-z0-9-]+\.lovableproject\.com$/, /^http:\/\/localhost(:\d+)?$/]

/** Real cards only from the real page, while it sells this; made-up cards only from a preview, while testing. */
function modeFor(origin: string | null): PayMode | null {
  if (origin === LIVE_ORIGIN) return SIGNUP_OFFER === 'tagada-free' ? 'live' : null
  return CARD_HOLD_TEST && !!origin && TEST_ORIGINS.some((re) => re.test(origin)) ? 'test' : null
}
const known = (origin: string | null): origin is string => !!origin && (origin === LIVE_ORIGIN || TEST_ORIGINS.some((re) => re.test(origin)))
const cors = (origin: string | null): Record<string, string> =>
  known(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {}

export function OPTIONS(req: NextRequest) {
  return new NextResponse(null, { status: 204, headers: cors(req.headers.get('origin')) })
}

const text = (v: unknown, max: number): string => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin')
  const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { ...cors(origin), 'Cache-Control': 'no-store' } })
  if (!known(origin)) return json({ error: 'forbidden' }, 403)
  const mode = modeFor(origin)
  if (!mode) return json({ off: true, error: TRY_LATER_WORDS }, 503)

  const body = ((await req.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const signupId = text(body.signup_id, 80)
  if (!/^[A-Za-z0-9-]{8,64}$/.test(signupId)) return json({ error: START_OVER_WORDS }, 400)
  const ip = clientIp(req)
  try {
    if (body.step === 'finish') {
      if (!checkRateLimit(`card-hold:finish:${ip}`, 120, 10 * 60_000).ok) return json({ waiting: true })
      const out = await finishSignup(signupId, mode)
      return out.is === 'done' ? json({ done: true, session_id: out.sessionId }) : out.is === 'waiting' ? json({ waiting: true }) : json({ error: out.words }, 409)
    }
    if (body.step !== 'start') return json({ error: START_OVER_WORDS }, 400)
    if (!checkRateLimit(`card-hold:start:${ip}`, 10, 60 * 60_000).ok || !checkRateLimit('card-hold:start:all', 200, 60 * 60_000).ok) return json({ error: TOO_MANY_WORDS }, 429)
    const email = text(body.email, 200).toLowerCase()
    const instrument = text(body.payment_method, 64)
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^inst_[A-Za-z0-9]{4,58}$/.test(instrument)) return json({ error: START_OVER_WORDS }, 400)
    const out = await startHold({ signupId, email, name: text(body.name, 120) || undefined, instrument, ip, userAgent: req.headers.get('user-agent') }, mode)
    if (!out.ok) return json({ error: out.words, ...(out.prepaid ? { prepaid: true } : {}) }, 409)
    return 'done' in out ? json({ done: true }) : json({ client_secret: out.clientSecret })
  } catch (err) {
    console.error('[card-hold]', err instanceof Error ? err.message : err)
    if (err instanceof TagadaUnavailable && mode === 'live') await hubAlertThrottled('card-hold:tagada', 15 * 60_000, `:rotating_light: *Sign-ups are stuck at the card check*: ${err.message}.`).catch(() => {})
    return json({ error: TRY_LATER_WORDS }, 503)
  }
}
