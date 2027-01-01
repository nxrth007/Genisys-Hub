/**
 * What free.leadgenisys.com sells right now, for the Hub's own texts and emails about it.
 *
 *   'whop'    the 30-day free trial on Whop: $0 today, then $297 a month (since 2026-12-30)
 *   'tagada'  $1 today, 30 days, then $297 a month, on Tagada (2026-12-27 to 12-30)
 *   'tagada-free'  the free trial on Tagada, with the $1 card check first (src/lib/card-hold.ts). Built
 *             2027-01-01, not switched on.
 *   'stripe'  the same free trial on Stripe (until Stripe closed the account, 2026-12-22)
 *
 * Whop may have the bank approve a small amount to check the card. That is Whop's, isn't a charge,
 * and isn't something we say we do.
 *
 * The page has the same switch: CHECKOUT_PROVIDER in nxrth007/freesysystems, src/lib/offer.ts.
 * Change both together, or a text promises a price the page doesn't have.
 */
export type SignupOffer = 'whop' | 'tagada' | 'tagada-free' | 'stripe'
export const SIGNUP_OFFER = 'whop' as SignupOffer

/**
 * Lets a preview of the page run the card check in Tagada's TEST mode (made-up cards, no bank, no money, nobody
 * texted), while real sign-ups stay where SIGNUP_OFFER has them. Leave it false when nobody is testing.
 */
export const CARD_HOLD_TEST = false as boolean

/** Whether the first 30 days cost $1 on this offer, instead of nothing. */
export const costsDollar = (offer: SignupOffer): boolean => offer === 'tagada'

/** The free trial the page sells on Whop ("Lead Genisys Website Services Free Trial"). WHOP_PLAN_ID on the page. */
export const WHOP_TRIAL_PLAN = 'plan_dqjdSulVqeAd9'
/** Every free-trial plan the page has sold: that one, and its twin of 2026-10-30 to 11-12, whose checkout asks for name, email and phone again. */
export const WHOP_FREE_PLANS = [WHOP_TRIAL_PLAN, 'plan_7tmZndY4GAtAc']
/** The $1 plan the page sold from 2026-12-24 to 12-27. */
export const WHOP_DOLLAR_PLAN = 'plan_oN17GMNGTyvgq'
