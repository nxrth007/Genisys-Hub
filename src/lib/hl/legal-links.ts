import { prisma } from '@/lib/prisma'
import type { Prisma } from '@/generated/prisma/client'
import { getTree, readFile } from '@/lib/seo/github'
import { readProfile } from './accounts'
import { bareHost, builtSiteLegal, firstOwnLinks, legalLookDue, type OwnLegalLinks } from './site-plan'
import { publicBase } from './twilio'
import type { HlFormSettings, HlProfile } from './types'

/**
 * Where "Privacy Policy" and "Terms" links go.
 *
 * Forms, the chat widget and booking calendars (ownLegalLinks) link only the
 * client's own pages, never the Hub's (Alex, 2026-11-13). In order: the
 * form's own links; the site it's shown on, when that's the site Forge built
 * (builtSiteLegalLinks); the sub-account's (Business Profile); the site
 * Forge published. With none of those, the words show without a link.
 *
 * Texting registration and the Hub's opt-in page (resolveLegalLinks) still
 * fall back to the pages the Hub hosts for every sub-account. Genisys-built
 * sites have their own SMS-ready /privacy and /terms pages, so a client with
 * a live site gets those filled into the profile (fillLegalLinksFromSite).
 */

export type LegalLinks = { privacy: string; terms: string }
export type { OwnLegalLinks }

const httpUrl = (v: string | null | undefined): string | null => {
  const s = v?.trim()
  return s && /^https?:\/\/[^\s/$.?#][^\s]*$/i.test(s) ? s : null
}

export const hostedLegalUrl = (accountId: string, doc: 'privacy' | 'terms') => `${publicBase()}/hl/legal/${accountId}/${doc}`

/** A page on the Hub itself (its own domain, or Render's): never what a client's registration should point reviewers at. */
export function isHubUrl(url: string): boolean {
  try {
    const host = new URL(url).host.toLowerCase()
    return host === new URL(publicBase()).host.toLowerCase() || host.endsWith('.onrender.com')
  } catch {
    return false
  }
}

/** For texting registration and the Hub's opt-in page: the form's or profile's links, else the pages the Hub hosts. */
export function resolveLegalLinks(accountId: string, profile: HlProfile, settings?: HlFormSettings): LegalLinks {
  return {
    privacy: httpUrl(settings?.privacyUrl) ?? httpUrl(profile.privacyUrl) ?? hostedLegalUrl(accountId, 'privacy'),
    terms: httpUrl(settings?.termsUrl) ?? httpUrl(profile.termsUrl) ?? hostedLegalUrl(accountId, 'terms'),
  }
}

/**
 * The site Forge built for the client, as policy links: `onPage` when the
 * form is shown on it (the copy's preview, its lovable.app address, or the
 * client's own domain; `shownOn` is the frame's Referer), and `published`
 * once Forge published it (for a form opened anywhere else). Both null
 * before Forge made the client's Lovable copy.
 */
export async function builtSiteLegalLinks(accountId: string, shownOn: string | null | undefined): Promise<{ onPage: LegalLinks | null; published: LegalLinks | null }> {
  const none = { onPage: null, published: null }
  try {
    const account = await prisma.hlAccount.findUnique({
      where: { id: accountId },
      select: {
        domains: { select: { name: true } },
        client: { select: { siteUrl: true, seoSite: { select: { liveUrl: true } }, hlSiteRequest: { select: { projectId: true, status: true, liveUrl: true } } } },
      },
    })
    const c = account?.client
    const built = c?.hlSiteRequest
    if (!account || !c || !built?.projectId) return none
    const own = [c.siteUrl, c.seoSite?.liveUrl, built.liveUrl, ...account.domains.map((d) => d.name)].map(bareHost).filter((h): h is string => !!h)
    const hub = bareHost(publicBase())
    const hubs = hub ? [hub] : []
    return {
      onPage: shownOn ? builtSiteLegal(shownOn, own, hubs) : null,
      published: built.status === 'published' && built.liveUrl ? builtSiteLegal(built.liveUrl, own, hubs) : null,
    }
  } catch (err) {
    console.warn(`[genisys-os] site policy links for ${accountId}:`, err instanceof Error ? err.message : err)
    return none
  }
}

/**
 * The policy links a form, chat or booking calendar shows: only the client's
 * own pages (see the top of this file), never the Hub's. `shownOn` is the
 * page it's embedded on (its frame's Referer), when known.
 */
export async function ownLegalLinks(accountId: string, profile: HlProfile, settings: HlFormSettings | undefined, shownOn: string | null | undefined): Promise<OwnLegalLinks> {
  const site = await builtSiteLegalLinks(accountId, shownOn)
  return firstOwnLinks(
    [{ privacy: settings?.privacyUrl, terms: settings?.termsUrl }, site.onPage, { privacy: profile.privacyUrl, terms: profile.termsUrl }, site.published],
    isHubUrl,
  )
}

/** A route file's URL path: TanStack's src/routes/privacy.tsx → /privacy, legal.terms.tsx or legal/terms.tsx → /legal/terms. Null for layouts and dynamic routes. */
function routePath(file: string): string | null {
  const m = file.match(/^src\/routes\/(.+)\.(?:t|j)sx?$/)
  if (!m) return null
  const path = `/${m[1].replace(/(^|\/)index$/, '').replace(/\./g, '/').replace(/\/route$/, '')}`.replace(/\/$/, '') || '/'
  return /[$_()[\]]/.test(path) ? null : path
}

/**
 * The client's live site (Clients: the site we built) and the pages its repo
 * has (file routes, or the paths in src/App.tsx on older single-page sites).
 * Null without a live site; no pages without a connected repo.
 */
const PROBED = ['/privacy', '/privacy-policy', '/terms', '/terms-of-service', '/terms-and-conditions', '/contact', '/contact-us', '/quote', '/get-a-quote', '/free-estimate', '/estimate']

/**
 * The usual pages a live site has, asked of the site itself. Only for a site
 * that answers a made-up page with a 404 (the sites we build do), and only
 * pages that answer 200 where they were asked (not a redirect home).
 */
async function probePaths(origin: string): Promise<Set<string>> {
  const found = new Set<string>()
  const get = async (path: string) => {
    try {
      const r = await fetch(`${origin}${path}`, { redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; GenisysHub/1.0)' } })
      await r.body?.cancel().catch(() => undefined)
      const at = new URL(r.url || `${origin}${path}`)
      return r.ok && at.origin === new URL(origin).origin ? at.pathname.replace(/\/+$/, '') || '/' : null
    } catch {
      return null
    }
  }
  if (await get(`/hl-not-a-page-${Date.now().toString(36)}`)) return found
  const hits = await Promise.all(PROBED.map(async (path) => ((await get(path)) === path ? path : null)))
  for (const h of hits) if (h) found.add(h)
  return found
}

async function siteRoutes(clientId: string): Promise<{ origin: string; paths: Set<string> } | null> {
  const [site, client] = await Promise.all([
    prisma.seoSite.findUnique({ where: { clientId }, select: { liveUrl: true, repoFullName: true, defaultBranch: true } }),
    prisma.client.findUnique({ where: { id: clientId }, select: { siteUrl: true } }),
  ])
  // The site set for the client in Clients decides (Alex, 2026-11-13). The SEO site's address follows
  // it, but is saved alongside it, so on a site move it can still be the old one for a moment.
  const base = httpUrl(client?.siteUrl) ?? httpUrl(site?.liveUrl)
  if (!base) return null
  const origin = new URL(base).origin
  const paths = new Set<string>()
  // No repo linked (yet): ask the live site for the usual pages instead.
  if (!site?.repoFullName) return { origin, paths: await probePaths(origin) }
  const legal = () => [...paths].some((p) => /privac|terms/i.test(p))
  const ref = site.defaultBranch || 'main'
  try {
    const { entries } = await getTree(site.repoFullName, ref)
    for (const e of entries) {
      const p = e.type === 'blob' ? routePath(e.path) : null
      if (p) paths.add(p)
    }
    if (!legal()) {
      const app = await readFile(site.repoFullName, 'src/App.tsx', ref).catch(() => null)
      for (const m of app?.matchAll(/path=["'`](\/[^"'`]*)["'`]/g) ?? []) paths.add(m[1])
    }
  } catch (err) {
    console.warn(`[genisys-os] reading ${site.repoFullName} for the site's pages:`, err instanceof Error ? err.message : err)
  }
  // The linked repo may not be this site's at all: a site Forge built in a new Lovable copy keeps the
  // SEO seat's old repo until GitHub is connected to the copy (Cnc, AHI, 2026-11-14). Without policy
  // pages there, the live site itself is asked (Forge's sites answer 404 for pages they don't have).
  if (!legal()) for (const p of await probePaths(origin)) paths.add(p)
  return { origin, paths }
}

/**
 * The client's website's own privacy and terms pages, read from its repo.
 * Null when there's no live site with a connected repo, or no such pages.
 */
export async function detectSiteLegalLinks(clientId: string): Promise<{ privacyUrl: string | null; termsUrl: string | null; site: string } | null> {
  const found = await siteRoutes(clientId)
  if (!found?.paths.size) return null
  const { origin, paths } = found
  const shortest = (re: RegExp) => [...paths].filter((p) => re.test(p)).sort((a, b) => a.length - b.length)[0] ?? null
  const privacy = shortest(/privac/i)
  const terms = shortest(/terms|conditions/i)
  if (!privacy && !terms) return null
  return { privacyUrl: privacy ? `${origin}${privacy}` : null, termsUrl: terms ? `${origin}${terms}` : null, site: origin }
}

/**
 * Where people ask for a quote on the client's own site: the home page, and
 * its contact or quote page when it has one. Empty without a live site.
 */
export async function siteFormPages(clientId: string): Promise<string[]> {
  const found = await siteRoutes(clientId).catch(() => null)
  if (!found) return []
  const extra = ['/contact', '/contact-us', '/quote', '/get-a-quote', '/free-estimate', '/estimate'].filter((p) => found.paths.has(p))
  return [`${found.origin}/`, ...extra.map((p) => `${found.origin}${p}`)]
}

/** A link's host without www, for "is this on the client's site?". */
export function siteHost(url: string | null | undefined): string | null {
  const u = httpUrl(url)
  if (!u) return null
  try {
    return new URL(u).hostname.replace(/^www\./i, '').toLowerCase()
  } catch {
    return null
  }
}

/** Whether both links are on the client's site (set in Clients): what the twice-daily sync leaves alone. */
export function legalLinksOnSite(profile: Pick<HlProfile, 'privacyUrl' | 'termsUrl'>, siteUrl: string | null | undefined): boolean {
  const host = siteHost(siteUrl)
  return !!host && siteHost(profile.privacyUrl) === host && siteHost(profile.termsUrl) === host
}

const lastLook = new Map<string, number>()

/**
 * Fill the sub-account's blank privacy/terms links from its website. At most
 * hourly per sub-account, unless `force` (a new site link: the site's pages
 * replace the links there) or `fresh` (a texting filing: blank links are
 * looked for now, see legalLookDue). Never throws (the Hub's own pages stay
 * the fallback).
 */
export async function fillLegalLinksFromSite(
  accountId: string,
  o: { force?: boolean; fresh?: boolean } = {},
): Promise<{ privacyUrl: string | null; termsUrl: string | null } | null> {
  const force = !!o.force
  if (!legalLookDue({ force, fresh: o.fresh, lastLookAt: lastLook.get(accountId), now: Date.now() })) return null
  lastLook.set(accountId, Date.now())
  try {
    const account = await prisma.hlAccount.findUnique({ where: { id: accountId }, select: { clientId: true, profile: true } })
    if (!account?.clientId) return null
    const p = readProfile(account.profile)
    if (!force && httpUrl(p.privacyUrl) && httpUrl(p.termsUrl)) return null
    const found = await detectSiteLegalLinks(account.clientId)
    if (!found) return null
    const next: HlProfile = {
      ...p,
      privacyUrl: (force ? found.privacyUrl : httpUrl(p.privacyUrl) ?? found.privacyUrl) ?? p.privacyUrl ?? '',
      termsUrl: (force ? found.termsUrl : httpUrl(p.termsUrl) ?? found.termsUrl) ?? p.termsUrl ?? '',
    }
    await prisma.hlAccount.update({ where: { id: accountId }, data: { profile: next as Prisma.InputJsonValue } })
    return { privacyUrl: next.privacyUrl || null, termsUrl: next.termsUrl || null }
  } catch (err) {
    console.warn(`[genisys-os] legal links for ${accountId}:`, err instanceof Error ? err.message : err)
    return null
  }
}

/**
 * Twice a day: each client sub-account's privacy and terms links follow the
 * site set for the client in Clients (Alex, 2026-11-13: the consent wording's
 * links must open that site's pages). Links that are blank, the Hub's own
 * pages, or on another address are read again from the site; they only
 * change when the site has the pages. Catches sites set before this, set
 * outside the Clients page, and sites that were down when they were set.
 */
let lastSync = 0
export async function maybeSyncLegalLinks(now = Date.now()): Promise<number> {
  if (now - lastSync < 12 * 3600_000) return 0
  lastSync = now
  const accounts = await prisma.hlAccount.findMany({
    where: { archivedAt: null, client: { is: { archivedAt: null, siteUrl: { not: null } } } },
    select: { id: true, profile: true, client: { select: { siteUrl: true } } },
  })
  let changed = 0
  for (const a of accounts) {
    const p = readProfile(a.profile)
    if (!siteHost(a.client?.siteUrl) || legalLinksOnSite(p, a.client?.siteUrl)) continue
    const after = await fillLegalLinksFromSite(a.id, { force: true })
    if (after && (after.privacyUrl !== (p.privacyUrl || null) || after.termsUrl !== (p.termsUrl || null))) changed++
  }
  return changed
}
