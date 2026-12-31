/**
 * A client's website built from another client's finished site instead of Forge's template (Alex,
 * 2026-12-14: Diego of Resurrection Spray Foam and Remodeling cancelled the day his site went live,
 * so Southern X Customs got a copy of it). Pure; imports only the template's own helpers.
 *
 * Forge's one-shot already swaps what the template carries: words, photos, towns, blog, legal pages,
 * the quote form, chat and work feed, and blanks SITE_URL. A finished client site carries more of its
 * owner than the template does:
 *   - its own articles in src/content/blog (the SEO posts, shown whenever a service slug matches);
 *   - its domain in src/content/seo.config.json, public/robots.txt and AGENTS.md, which tells Lovable
 *     that only the Hub may change it (so Lovable might keep it);
 *   - its Google and IndexNow verification files in public/;
 *   - its photos in src/assets.
 * withCopiedSite adds a section saying what to remove, and a final check naming everything of the old
 * business that has to be gone. What the old site was is read from the one-shot Forge built it with,
 * so the names, phone and towns searched for are the ones on its pages.
 */
import { isRealDomain } from './site-template'

/** The old business, as its site shows it. */
export type CopiedSite = {
  name: string
  names: string[]
  owner: string | null
  phones: string[]
  emails: string[]
  address: string | null
  domains: string[]
  places: string[]
  ids: string[]
}

/** A Forge build a new site can be copied from: built in Lovable, live or not. */
export const COPYABLE_STATUSES = ['built', 'held', 'published', 'connecting', 'connected']

/** Why a site can't be copied for this client, or null when it can. */
export function copySourceProblem(s: { sameClient: boolean; status: string | null; projectId: string | null; prompt: string | null; isTemplate: boolean }): string | null {
  if (s.sameClient) return 'That’s this client’s own site: pick another client’s.'
  if (!s.status || !s.projectId) return 'Forge never built that client’s site.'
  if (s.isTemplate) return 'That’s Forge’s template, which every build copies anyway.'
  if (!COPYABLE_STATUSES.includes(s.status)) return 'That client’s site isn’t finished in Lovable yet.'
  if (!s.prompt?.trim()) return 'Forge has no one-shot on file for that site, so it can’t say what of it to remove.'
  return null
}

const line = (prompt: string, label: RegExp) => label.exec(prompt)?.[1]?.trim() || null
/** Each once, ignoring case ("Resurrection spray foam" on file, "Resurrection Spray Foam" on the site). */
function uniq(xs: (string | null | undefined)[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const x of xs) {
    const v = (x ?? '').trim()
    if (!v || seen.has(v.toLowerCase())) continue
    seen.add(v.toLowerCase())
    out.push(v)
  }
  return out
}

/** A host from a domain or URL, without www; null for Lovable's own addresses and anything that isn't a domain. */
export function siteHost(v: string | null | undefined): string | null {
  const raw = (v ?? '').trim()
  if (!raw) return null
  let host = raw
  try {
    host = new URL(/^https?:\/\//i.test(raw) ? raw : `https://${raw}`).hostname
  } catch {
    return null
  }
  host = host.toLowerCase().replace(/^www\./, '')
  if (/(^|\.)lovable\.app$|(^|\.)lovableproject\.com$|(^|\.)lovable\.dev$|(^|\.)onrender\.com$/.test(host)) return null
  return isRealDomain(host) ? host : null
}

/** What the old site was built with, read from the one-shot Forge sent it, plus its domains and names on file. */
export function copiedSiteFrom(prompt: string, extra: { domains?: (string | null | undefined)[]; names?: (string | null | undefined)[] } = {}): CopiedSite {
  const name = line(prompt, /^# LOVABLE ONE-SHOT — (.+)$/m)
  if (!name) throw new Error('The copied site’s one-shot has no title line, so what to remove can’t be read from it.')
  const display = line(prompt, /^- \*\*Display name:\*\* (.+)$/m)
  const phone = /^- \*\*Phone:\*\* (.+?) \(tel:(\+\d+)\)\s*$/m.exec(prompt)
  const email = line(prompt, /^- \*\*Email:\*\* (\S+)\s*$/m)
  const address = line(prompt, /^- \*\*Business address \(Terms and Privacy pages only\):\*\* (.+?)\. Everywhere else/m)
  const domain = line(prompt, /^- \*\*Domain:\*\* (\S+)\s*$/m)
  // The towns: the bullets right under "Replace ALL existing service areas with:".
  const areas = /^Replace ALL existing service areas with:\n((?:- .+\n?)+)/m.exec(prompt)?.[1] ?? ''
  const places = areas
    .split('\n')
    .map((l) => l.replace(/^- /, '').trim())
    .filter(Boolean)
  // Its quote form, chat widget, work feed and reviews address: ids on the old site that must not stay.
  const ids = uniq([...prompt.matchAll(/\/hl\/f\/([a-z0-9]{12,})|data-form="([a-z0-9]{12,})"|data-account="([a-z0-9]{12,})"|data-hl-work="([a-z0-9]{12,})"|\/site-reviews\/([a-z0-9]{12,})/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5]))
  return {
    name,
    names: uniq([name, display, ...(extra.names ?? [])]),
    owner: line(prompt, /^- \*\*Owner\/contact:\*\* (.+)$/m),
    phones: uniq([phone?.[1], phone?.[2]]),
    emails: uniq([email]),
    address,
    domains: uniq([domain, ...(extra.domains ?? [])].map(siteHost)),
    places,
    ids,
  }
}

const quoted = (xs: string[]) => xs.map((x) => `"${x}"`).join(', ')

/**
 * What to search the new project for once it's done: everything of the old business, except a
 * town (or anything else) the new business's own one-shot also names.
 */
export function copiedSearchTerms(old: CopiedSite, newPrompt: string): string[] {
  const mine = (x: string) => newPrompt.toLowerCase().includes(x.toLowerCase())
  return uniq([...old.names, old.owner, ...old.phones, ...old.emails, old.address, ...old.domains, ...old.places, ...old.ids]).filter((x) => !mine(x))
}

/** The section that goes before section 1: what this copy carries of the old business, and how to remove it. */
export function copiedSiteSection(old: CopiedSite, newPrompt: string): string {
  const domain = old.domains[0] ?? null
  const terms = copiedSearchTerms(old, newPrompt)
  const parts = [
    `## 0. THIS PROJECT IS ANOTHER CLIENT'S FINISHED SITE: NOTHING OF IT MAY REMAIN`,
    '',
    `This project is a copy of the website of ${old.name}, a different business, not the usual template. Keep its design exactly as it is: layout, components, styles, motion and page structure. Replace everything about ${old.name} with the new business below, including the parts this prompt doesn't name:`,
    `- Their words: business name, owner, phone, email, address, towns, services, service pages, FAQs, about text, service-area pages and their local notes, page titles and descriptions, and structured data.`,
    `- Their project notes: rewrite .lovable/north-star/north-star.md (if it's there) for the new business.`,
    `- Their photos: replace every image on the site. Then delete the image files only ${old.name} used from src/assets once nothing imports them.`,
    `- Their articles: delete every file in src/content/blog/ except .gitkeep, and set src/content/seo/pages.json to {}. Keep both folders, the loader in src/data/blog.ts and the post JSON shape. Then write the 9 blog posts as section 3 says.`,
    domain
      ? `- Their domain, ${domain}: in src/content/seo.config.json put the new business's name and set siteUrl to "", keep SITE_URL in src/lib/seo.ts "" (section 7), remove the Sitemap line naming ${domain} from public/robots.txt, and delete their verification files in public/ (any google….html file and any .txt file whose name is a 32-character key). In AGENTS.md, replace the line naming ${domain} with: "The public domain isn't set yet (SITE_URL in src/lib/seo.ts is blank). Only the Genisys Hub sets it once the site is live on its own domain; never fill it from a previous business, template or preview domain." Keep AGENTS.md's other lines.`
      : `- Their settings: in src/content/seo.config.json put the new business's name and set siteUrl to "", and keep SITE_URL in src/lib/seo.ts "" (section 7).`,
    old.ids.length
      ? `- Their quote form, chat widget and recent-work feed: the ids ${quoted(old.ids)} belong to ${old.name}. Replace them everywhere with the ones in sections 3, 4 and 5.`
      : null,
    `- Their Google reviews: nothing of ${old.name}'s Google listing may stay (its Place ID, the address its reviews are read from, its review links). If section 3 has a "Google Reviews" part, the reviews section follows that part only. If it doesn't, remove the reviews section and the code that reads reviews.`,
    terms.length ? `When you're done, search the whole project (not node_modules) for each of these and replace any you find: ${quoted(terms)}.` : null,
  ]
  return parts.filter((p): p is string => p !== null).join('\n')
}

/** The final check's last line, for the copy. */
export function copiedFinalCheck(old: CopiedSite, newPrompt: string, n: number): string {
  const terms = copiedSearchTerms(old, newPrompt)
  return `${n}. Nothing of ${old.name} is left: none of their articles or photos, and a search of the project finds none of ${terms.length ? quoted(terms) : 'their name, phone or email'}.`
}

/**
 * The one-shot for a copy of another client's site: the cleanup section before section 1, and one
 * more line at the end of the final check. Throws when the one-shot isn't shaped the way Forge
 * writes it, so a copy never goes to Lovable without its cleanup.
 */
export function withCopiedSite(prompt: string, old: CopiedSite): string {
  const at = prompt.indexOf('\n## 1. BUSINESS INFORMATION')
  if (at < 0) throw new Error('The one-shot has no section 1, so the copy’s cleanup has nowhere to go.')
  const check = /^## \d+\. FINAL CHECK\s*$/m.exec(prompt)
  if (!check) throw new Error('The one-shot has no final check, so the copy’s cleanup can’t be checked.')
  const head = `${prompt.slice(0, at).trimEnd()}\n\n${copiedSiteSection(old, prompt)}\n`
  // The final check runs to the next section, or to the end.
  const checkAt = check.index
  const nextSection = prompt.slice(checkAt + check[0].length).search(/\n## /)
  const checkEnd = nextSection < 0 ? prompt.length : checkAt + check[0].length + nextSection
  const checkText = prompt.slice(checkAt, checkEnd).trimEnd()
  const n = Math.max(0, ...[...checkText.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]))) + 1
  const middle = prompt.slice(at, checkAt)
  const rest = prompt.slice(checkEnd)
  return `${head}${middle}${checkText}\n${copiedFinalCheck(old, prompt, n)}\n${rest.trim() ? `${rest.replace(/^\n+/, '\n')}` : ''}`.trimEnd() + '\n'
}
