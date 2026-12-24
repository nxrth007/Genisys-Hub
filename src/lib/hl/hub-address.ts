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
