/**
 * What free.leadgenisys.com sells right now, for the Hub's own texts and emails about it.
 *
 *   'tagada'  $1 today, 30 days, then $297 a month, on Tagada (since 2026-12-27)
 *   'whop'    the same offer on Whop (from 2026-12-24, after Stripe closed the account)
 *   'stripe'  the $0, 30-day free trial on Stripe
 *
 * The page has the same switch: CHECKOUT_PROVIDER in nxrth007/freesysystems, src/lib/offer.ts.
 * Change both together, or a text promises a price the page doesn't have.
 */
export type SignupOffer = 'tagada' | 'whop' | 'stripe'
export const SIGNUP_OFFER = 'tagada' as SignupOffer

/** The $1 plan on Whop ("Lead Genisys Website Services", hidden from the storefront). */
export const WHOP_TRIAL_PLAN = 'plan_oN17GMNGTyvgq'
