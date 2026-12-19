import { quoteLinkFor, sameSiteLink } from '@/lib/ghl-customize/copy'

/**
 * The Business Profile's Website once the site we built is linked in Clients,
 * or null when it is already right. The Website is the free-quote link in the
 * client's texts ({{account.website}}: the missed-call text-back and the
 * "I've got a form all set up" reply), so the built site wins over whatever
 * was there, the same rule as the GHL copy (quoteLinkFor) and the toll-free
 * filing. A page on the built site (a quote page) is kept.
 *
 * The sub-account is made at onboarding, before the site exists, so its
 * Website starts as the domain the client named: often their old site, a
 * dead domain or a non-answer. Until 2026-12-19 that answer was kept as if
 * someone had typed it on purpose, and 36 clients' texts sent leads to it
 * (RP Management HVAC's to a domain that refuses connections). Pure (tests
 * load it).
 */
export function websiteForSite(current: string | null | undefined, siteUrl: string | null | undefined): string | null {
  const site = (siteUrl ?? '').trim()
  const next = quoteLinkFor(site, (current ?? '').trim())
  if (!next || sameSiteLink(next, current)) return null
  // The site as Clients has it (what the logo and policy-page lookups then fetch), given a scheme if it has none.
  return /^https?:\/\//i.test(site) ? site : next
}
