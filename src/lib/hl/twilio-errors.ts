/**
 * What a Twilio error says about: the thing that was asked for, or our own
 * Twilio account. Pure, so the rules are tested (tests/a2p-recheck.test.mjs).
 *
 * On 2026-11-24 the prepaid balance ran out and Twilio suspended the account.
 * The next routine check of Lead Genisys's approved A2P registration got
 * "account … is not active (20003)", which was read as a rejection: the number
 * stayed "rejected" for weeks after the account was funded again.
 */

type TwilioErrorLike = { status?: number; code?: number } | null | undefined

/** 20003: the sign-in was refused, or the account is suspended. 20005: the account isn't active. */
const ACCOUNT_CODES = new Set([20003, 20005])

/** Twilio turned our account away (suspended, out of funds, wrong keys). It says nothing about the registration. */
export function accountOnHold(err: unknown): boolean {
  const e = err as TwilioErrorLike
  return ACCOUNT_CODES.has(e?.code ?? 0) || e?.status === 401
}

/** A 4xx that means the request itself is wrong. An account on hold, too many requests, 5xx and a dropped connection are all worth trying again. */
export function requestRefused(err: unknown): boolean {
  const s = (err as TwilioErrorLike)?.status
  return typeof s === 'number' && s >= 400 && s < 500 && s !== 429 && !accountOnHold(err)
}
