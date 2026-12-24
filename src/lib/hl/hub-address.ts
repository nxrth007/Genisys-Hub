/**
 * The addresses the Hub answers on. AUTH_URL (Render's environment) is the one it uses in every link
 * it makes. The address it started on keeps working beside it, for good: clients' numbers call it,
 * their websites load the forms, chat and photos from it, and logo links saved before a move name it.
 * So "is this ours?" always checks both, and changing AUTH_URL breaks none of them.
 */
export const FIRST_ADDRESS = 'https://genisys-hub.onrender.com'

/** The address in use first, then the first one when that's another. No trailing slash. */
export function hubAddresses(current: string | undefined = process.env.AUTH_URL): string[] {
  const now = (current || FIRST_ADDRESS).trim().replace(/\/+$/, '')
  return now === FIRST_ADDRESS ? [now] : [now, FIRST_ADDRESS]
}

/** What follows `path` in a link to the Hub (either address), or null when the link isn't one. */
export function afterHubPath(url: string, path: string, current?: string): string | null {
  const start = hubAddresses(current).map((a) => a + path).find((p) => url.startsWith(p))
  return start === undefined ? null : url.slice(start.length)
}

const FIRST_HOST = new URL(FIRST_ADDRESS).host
const under = (path: string, start: string) => path === start || path.startsWith(`${start}/`)

/**
 * The address Google's sign-ins come back to, for one started on `origin`. Google returns only to addresses
 * registered in its console, and the Hub's apps have the first one there. So after a move a sign-in still
 * comes back to it, and movedTo hands it to the new address, where the person's sign-in cookies are. The code
 * is then traded for tokens naming this same address: Google checks that the two match.
 */
export function googleReturnBase(origin: string, current?: string): string {
  const [now, first] = hubAddresses(current)
  return first && now.startsWith('https://') && origin.replace(/\/+$/, '') === now ? first : origin
}

/** Where Google's sign-ins come back: staff sign-in, Drive and Search Console, Gmail, Genisys OS calendars. */
const GOOGLE_RETURNS = ['/api/auth/callback/google', '/api/drive/callback', '/api/gmail/callback', '/api/hl/public/google-calendar/callback']

/**
 * After a move, where a page opened on the first address is now: the same page on the address in use.
 * Null = answer it here. The middleware asks this first, for every request.
 *
 * Only what a person opens moves. These stay, because a redirect would break them:
 * - /api: Twilio, Stripe, the onboarding form, Grok and Claude's saved sign-in all call the first address.
 *   (Google's returns do move: googleReturnBase.)
 * - /hl and /videos inside something else: clients' websites load their form, chat, photos and scripts from
 *   there. Opened as a page of its own (a review link in a text), it moves. Browsers say which it is in
 *   Sec-Fetch-Dest; one too old to say gets the page here, as before.
 * - The phone app's worker file, which browsers refuse to load through a redirect, and Google's ownership file.
 * - Genisys OS, for someone signed in here: an app put on a home screen from the first address gets its lead
 *   alerts there. LeaveFirstAddress (components/genisys-os/phone-app.tsx) moves the ones in a browser tab.
 */
export function movedTo(
  r: { method: string; host: string | null; path: string; search: string; dest: string | null; signedIn: boolean },
  current?: string,
): string | null {
  const [now, first] = hubAddresses(current)
  if (!first || r.host?.toLowerCase() !== FIRST_HOST) return null
  if (r.method !== 'GET' && r.method !== 'HEAD') return null
  if (GOOGLE_RETURNS.includes(r.path)) return `${now}${r.path}${r.search}`
  if (under(r.path, '/api') || r.path === '/genisys-os-sw.js' || r.path === '/genisys-os.webmanifest' || /^\/google[0-9a-f]{16}\.html$/.test(r.path)) return null
  if (under(r.path, '/hl') || under(r.path, '/videos')) {
    if (r.dest !== 'document') return null
  } else if (r.dest && r.dest !== 'document' && r.dest !== 'empty') return null
  if (r.signedIn && under(r.path, '/genisys-os')) return null

  // A sign-in link remembers the page to go back to by its full address; that page moved too.
  const query = new URLSearchParams(r.search)
  const back = query.get('callbackUrl')
  const after = back === null ? null : afterHubPath(back, '', FIRST_ADDRESS)
  if (after === null || (after && !/^[/?#]/.test(after))) return `${now}${r.path}${r.search}`
  query.set('callbackUrl', `${now}${after}`)
  return `${now}${r.path}?${query}`
}
