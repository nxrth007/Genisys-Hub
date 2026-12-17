/**
 * Which picture a sub-account's forms, chat and booking pages show as the logo
 * (./logo.ts does the fetching). The Hub keeps its own copy, because a link to
 * a file on the client's website breaks: the sites we build give a picture a
 * new address each time it changes, so shrinking or redesigning a logo there
 * left the form with a broken image (December 2026, eleven clients).
 */

/** Who made a copy the Hub took by itself. Anyone else's on a media row is a person's choice. */
export const FROM_WEBSITE = 'website'

/** One of the Hub's copies: the link it was made from (null: uploaded) and who made it. */
export type LogoCopy = { sourceUrl: string | null; createdBy: string | null }

/**
 * The link to copy next for the forms to show, or null when the logo they have
 * stays:
 *   - still a link: that one, while it loads; a dead one gives way to the logo
 *     on the client's site;
 *   - a copy of the one on their site: the new one there. When a person chose
 *     it, only once the picture they chose is gone from the site;
 *   - uploaded, or copied from somewhere else: stays.
 */
export async function logoToCopy(o: {
  url: string
  copy: LogoCopy | null
  /** The logo on the client's site now; null when there's none to go by. */
  siteLogo: () => Promise<string | null>
  loads: (url: string) => Promise<boolean>
}): Promise<string | null> {
  if (!o.copy) return (await o.loads(o.url)) ? o.url : o.siteLogo()
  const from = o.copy.sourceUrl
  if (!from) return null
  const shown = await o.siteLogo()
  if (!shown || shown === from) return null
  return o.copy.createdBy === FROM_WEBSITE || !(await o.loads(from)) ? shown : null
}
