import { REDIRECT_TO } from './churn-plan'

/**
 * Churn's redirect for a domain the Hub can't change in DNS (Alex, 2026-12-18: "it's just supposed to
 * do the redirect"). LMS Pest Solutions' lmspestsolutions.org was bought through GoHighLevel, so its
 * DNS is on GHL's Cloudflare and Porkbun can't forward it. The site itself is ours, though: a Lovable
 * (TanStack Start) build in a GitHub repo the Hub writes to. So the 302 goes in the site's server
 * entry, src/server.ts, as the first thing its fetch does, between two marker lines; Un-churn takes
 * exactly those lines out again. It's the same answer Porkbun gives (302, the address only, to the free
 * page), sent by the server, not a script in the page, so search engines treat it as a temporary move.
 * Lovable's own addresses (*.lovable.app, *.lovableproject.com) still show the site, so staff can see
 * it. Static files (robots.txt, images) are served before the code runs and don't redirect.
 *
 * Pure: the rules and the text. src/lib/churn-site.ts does the GitHub and Lovable work.
 */

export const SITE_ENTRY = 'src/server.ts'
export const MARK_START = '// genisys-churn:start'
export const MARK_END = '// genisys-churn:end'

/** The fetch handler's first line in every Lovable TanStack Start template (all 118 repos, 2026-12-18). */
const FETCH_LINE = /^([ \t]*)async fetch\(\s*request\b[^)]*\)\s*\{[ \t]*\r?$/m

function block(indent: string): string {
  const i = `${indent}  `
  return [
    `${i}${MARK_START} (added by the Genisys Hub's Churn: the client canceled. Un-churn takes these lines out.)`,
    `${i}if (!/(^|\\.)(lovable\\.app|lovableproject\\.com)$/i.test(new URL(request.url).hostname)) {`,
    `${i}  return new Response(null, { status: 302, headers: { location: ${JSON.stringify(REDIRECT_TO)}, "cache-control": "no-store" } });`,
    `${i}}`,
    `${i}${MARK_END}`,
  ].join('\n')
}

export const hasSiteRedirect = (src: string) => src.includes(MARK_START)

export type SiteEdit = { content: string; changed: boolean } | { error: string }

/** server.ts with the redirect in (unchanged if it's there already). */
export function addSiteRedirect(src: string): SiteEdit {
  if (hasSiteRedirect(src)) return { content: src, changed: false }
  const all = src.match(new RegExp(FETCH_LINE.source, 'gm')) ?? []
  if (all.length !== 1) {
    return { error: `${SITE_ENTRY} isn’t the usual Lovable server file (${all.length ? 'more than one' : 'no'} fetch handler), so the Hub didn’t change it.` }
  }
  const m = FETCH_LINE.exec(src)!
  const at = m.index + m[0].length
  const nl = src.includes('\r\n') ? '\r\n' : '\n'
  return { content: src.slice(0, at) + nl + block(m[1]).replace(/\n/g, nl) + src.slice(at), changed: true }
}

/** server.ts with the redirect's lines taken out (unchanged if they aren't there). */
export function removeSiteRedirect(src: string): SiteEdit {
  if (!hasSiteRedirect(src)) return { content: src, changed: false }
  const start = src.lastIndexOf('\n', src.indexOf(MARK_START)) + 1
  const endMark = src.indexOf(MARK_END, start)
  if (endMark < 0) return { error: `${SITE_ENTRY} has the churn redirect’s first marker but not its last, so the Hub didn’t change it.` }
  const lineEnd = src.indexOf('\n', endMark)
  const end = lineEnd < 0 ? src.length : lineEnd + 1
  return { content: src.slice(0, start) + src.slice(end), changed: true }
}

// ---------------------------------------------------------------------------
// Where it stands (kept in the churn or un-churn log as `site`)
// ---------------------------------------------------------------------------

/**
 * merged: in the repo, waiting for Lovable to pick it up, then publish.
 * published: published in Lovable; checking the live domain.
 * live: the domain answers as it should (302 to the free page, or the site again after Un-churn).
 * needs_person: the Hub can't finish it; `detail` says what a person does.
 */
export type SiteState = 'merged' | 'published' | 'live' | 'needs_person'

export type SiteRedirect = {
  action: 'add' | 'remove'
  domain: string
  repo: string | null
  branch: string | null
  state: SiteState
  detail: string
  /** The change went into the code (a merge, or it was already there). Un-churn takes it out only then. */
  inCode: boolean
  prUrl: string | null
  mergeSha: string | null
  mergedAt: number | null
  projectId: string | null
  nudged: boolean
  publishes: number
  lastPublishAt: number | null
  nextAt: number | null
  /** What the domain answered at the last look: "302 → https://free.leadgenisys.com", "200". */
  lastSeen: string | null
}

export const SITE_MAX_PUBLISHES = 3

/** The live answer that means it worked: a redirect to the free page (add), anything else that loads (remove). */
export function liveAsExpected(action: SiteRedirect['action'], seen: { status: number; location: string | null }): boolean {
  const toFree = seen.status >= 300 && seen.status < 400 && !!seen.location && bare(seen.location) === bare(REDIRECT_TO)
  return action === 'add' ? toFree : seen.status >= 200 && seen.status < 400 && !toFree
}
const bare = (s: string) => s.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/+$/, '')
