// The short payment links Genisys sends clients (os.leadgenisys.com/pay/<plan>), each opening a fresh Tagada checkout
// for one plan. The ids below are public: they are what Tagada's own payment link carries. No client data here.

const STORE = 'store_b8157330bf18'

const PLANS: Record<string, { variantId: string; priceId: string }> = {
  // $297 a month: the website, SEO and Genisys OS.
  website: { variantId: 'variant_f69f1679fba5', priceId: 'price_b09ec8f29134' },
  // $60 a month: a private deal (CRM, phone numbers and website), so the address is not one to guess.
  'crm-w7k3p': { variantId: 'variant_8d233848d32a', priceId: 'price_ef89b6dfc12e' },
}

/** Tagada's reusable checkout link for a plan, or null when there is no such plan. */
export function payLink(plan: string): string | null {
  const key = plan.toLowerCase()
  if (!Object.hasOwn(PLANS, key)) return null
  const url = new URL('https://api.tagada.io/api/public/v1/checkout/init')
  url.searchParams.set('currency', 'USD')
  url.searchParams.set('storeId', STORE)
  url.searchParams.set('items', JSON.stringify([{ ...PLANS[key], quantity: 1 }]))
  return url.toString()
}
