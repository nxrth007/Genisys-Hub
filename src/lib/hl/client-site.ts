import { prisma } from '@/lib/prisma'
import type { Prisma } from '@/generated/prisma/client'
import { readProfile } from './accounts'
import { fillLegalLinksFromSite } from './legal-links'
import { fillBrandFromSite } from './logo'
import { logoCopyOf } from './media'
import { fileNumberVerification } from './number-request'
import { queueGhlRegistration } from '@/lib/ghl-number/queue'
import { websiteForSite } from './site-website'

/**
 * The site we built for a client went live (or moved to a new address): its
 * Genisys OS sub-account follows. A sub-account is made the moment the client
 * onboards, usually before their site exists, so its website starts blank
 * (or as the domain they named). Now it takes the new site (./site-website.ts), reads the site's
 * privacy and terms pages for the forms and texting registration, and finds
 * the logo and brand colour there.
 */

const host = (u: string | null | undefined) => {
  try {
    return u ? new URL(/^https?:\/\//i.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, '').toLowerCase() : null
  } catch {
    return null
  }
}

export async function syncClientSite(clientId: string, siteUrl: string, priorSiteUrl: string | null): Promise<void> {
  const account = await prisma.hlAccount.findUnique({ where: { clientId }, select: { id: true, profile: true } })
  if (!account) return
  const p = readProfile(account.profile)
  // The Website is the link in the client's texts: it becomes the new site, whatever it was (a page on the site stays).
  const website = websiteForSite(p.website, siteUrl)
  if (website) await prisma.hlAccount.update({ where: { id: account.id }, data: { profile: { ...p, website } as Prisma.InputJsonValue } })
  await fillLegalLinksFromSite(account.id, { force: true })
  // A logo the old site gave way to the new site's; one set by hand (from elsewhere) stays.
  const copy = p.logoUrl ? await logoCopyOf(account.id, p.logoUrl) : null
  const logoFrom = copy ? copy.sourceUrl : p.logoUrl
  const logoFromOldSite = !!logoFrom && !!priorSiteUrl && host(logoFrom) === host(priorSiteUrl)
  await fillBrandFromSite(account.id, logoFromOldSite)
  // A toll-free number bought after an Office Yes gets its texting verification filed now that the site is in.
  await fileNumberVerification(clientId).catch((err) => console.warn('[genisys-os] toll-free verification after the site link:', err))
  // A number in their GHL sub-account gets GHL's toll-free form filled (and held for an OK in the Office).
  await queueGhlRegistration(clientId).catch((err) => console.warn('[ghl-number] registration after the site link:', err))
}
