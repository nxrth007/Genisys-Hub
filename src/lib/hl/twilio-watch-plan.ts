/**
 * Is our Twilio account in trouble? Every client's calls and texts run on it, and on 2026-11-24 its prepaid
 * balance ran out: Twilio put the account on hold for a week, and nothing in the Hub said so. Auto-recharge
 * has been on since 2026-12-01, so a balance that stays low means a top-up didn't happen (a declined card).
 * Pure (tests load it); ./twilio-watch.ts asks Twilio, the Office shows the warning.
 */

/** In dollars. Under this, and still there on a later check, the warning shows. */
export const LOW_BALANCE = 10
/** Under this it shows at once. */
export const VERY_LOW_BALANCE = 3
/** How long auto-recharge gets to top it up before the warning shows. */
export const LOW_FOR_MS = 25 * 60_000
/** Checks in a row that couldn't be made before the Office says so (an hour). */
export const FAILED_CHECKS = 4

export type TwilioWatch = {
  /** The last time Twilio answered. */
  checkedAt: string | null
  balance: number | null
  /** What a day has cost lately. */
  perDay: number | null
  lowSince: string | null
  /** Twilio has the account on hold (suspended, or it turns our keys away). */
  holdSince: string | null
  /** Checks in a row that got no answer, how many of those Twilio turned away, since when, and what the last one said. */
  failures: number
  refusals: number
  failingSince: string | null
  error: string | null
}

export type TwilioReading = { ok: true; status: string; balance: number | null; perDay: number | null } | { ok: false; hold: boolean; error: string }

export const emptyWatch = (): TwilioWatch => ({ checkedAt: null, balance: null, perDay: null, lowSince: null, holdSince: null, failures: 0, refusals: 0, failingSince: null, error: null })

export function nextWatch(prev: TwilioWatch, r: TwilioReading, now: Date): TwilioWatch {
  const at = now.toISOString()
  if (!r.ok) {
    const refusals = r.hold ? prev.refusals + 1 : prev.refusals
    const failingSince = prev.failingSince ?? at
    // Turned away once could be a blip; twice is a hold.
    return { ...prev, failures: prev.failures + 1, refusals, failingSince, holdSince: prev.holdSince ?? (refusals >= 2 ? failingSince : null), error: r.error.slice(0, 200) }
  }
  const low = r.balance !== null && r.balance < LOW_BALANCE
  return {
    checkedAt: at,
    balance: r.balance,
    perDay: r.perDay ?? prev.perDay,
    lowSince: low ? (prev.lowSince ?? at) : null,
    holdSince: r.status === 'active' ? null : (prev.holdSince ?? at),
    failures: 0,
    refusals: 0,
    failingSince: null,
    error: null,
  }
}

const usd = (n: number) => `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(2)}`

export type TwilioWarning = { id: string; kind: 'stuck' | 'error'; text: string; at: Date }

/** What to tell people, or null when it's fine. Its id carries when the trouble started, so hiding one never hides the next. */
export function twilioWarning(w: TwilioWatch, now: Date): TwilioWarning | null {
  if (w.holdSince) {
    return {
      id: `tw:hold:${w.holdSince}`,
      kind: 'error',
      text: 'Twilio has our account on hold, usually because the balance ran out. No client’s calls or texts work until it’s funded in Twilio (Billing).',
      at: new Date(w.holdSince),
    }
  }
  if (w.balance !== null && w.lowSince && (w.balance < VERY_LOW_BALANCE || now.getTime() - new Date(w.lowSince).getTime() >= LOW_FOR_MS)) {
    const urgent = w.balance < VERY_LOW_BALANCE
    return {
      id: `tw:low:${w.lowSince}${urgent ? ':urgent' : ''}`,
      kind: urgent ? 'error' : 'stuck',
      text: `Twilio’s balance is down to ${usd(w.balance)} and auto-recharge hasn’t topped it up. Check the card in Twilio (Billing). At zero, every client’s calls and texts stop.`,
      at: new Date(w.lowSince),
    }
  }
  if (w.failures >= FAILED_CHECKS && w.failingSince) {
    return { id: `tw:check:${w.failingSince}`, kind: 'stuck', text: `The Hub can’t check our Twilio account: ${w.error ?? 'no answer'}`, at: new Date(w.failingSince) }
  }
  return null
}

/** "$43.10 left, about $7.20 a day". */
export function balanceLine(w: Pick<TwilioWatch, 'balance' | 'perDay'>): string | null {
  if (w.balance === null) return null
  return `${usd(w.balance)} left${w.perDay && w.perDay >= 0.01 ? `, about ${usd(w.perDay)} a day` : ''}`
}
