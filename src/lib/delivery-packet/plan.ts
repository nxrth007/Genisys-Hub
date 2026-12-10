/**
 * The Delivery Packet (Alex, 2026-12-10): a dark, plain-English PDF that goes with "Send Site Update"
 * (a box ticked by default) and walks a client through the offer, what we've built for them, how
 * programmatic SEO gets them found, and how the system turns a search into a booked job. The point,
 * in Alex's words: clients see "how much we're doing for such a small retainer every month."
 *
 * Pure (tests load it): the facts a packet is made from, how a site's own llms.txt and sitemap are
 * read, what the "what we've done" page may claim, and the lines the text carries. ./render.ts
 * draws it, ./packet.ts gathers the facts, keeps each sent packet and serves it.
 *
 * Every claim about a client comes from evidence: their live site's llms.txt and sitemap, their
 * Genisys OS number, texting verification and published automations, and Stripe for the price.
 * What the Hub can't see is left out rather than guessed.
 */

/** What the client's live site lists about itself. */
export type SiteMap = {
  /** Its service pages, from the llms.txt "Services" list (else the sitemap's /services/ pages). */
  services: { name: string; url: string; about: string | null }[]
  /** Its town pages ("Service areas"). */
  towns: { name: string; url: string }[]
  /** Its articles ("Guides" or "Blog"). */
  articles: { title: string; url: string; about: string | null }[]
  /** How many pages its sitemap lists; null when the sitemap couldn't be read. */
  pages: number | null
  /** It publishes /llms.txt, the plain-language summary AI assistants read. */
  aiSummary: boolean
}

export type TextingState = 'approved' | 'pending' | 'rejected' | 'none'

export type PacketFacts = {
  /** The business as their Business Profile (else Clients) names it. */
  business: string
  /** The owner's first name; blank when the Hub only has a company name. */
  firstName: string
  /** When the packet was made. */
  at: Date
  /** Their site on its own domain. */
  site: { url: string; host: string } | null
  /** What the live site lists; null when neither its llms.txt nor its sitemap could be read. */
  map: SiteMap | null
  /** One town page as Google would list it: its own <title>, for the example search. */
  sample: { title: string; url: string } | null
  /** Their plan as Stripe bills it; null when the Hub can't tell. */
  plan: { name: string | null; price: string | null } | null
  /** Their Genisys OS business line (toll-free); null when they have none there. */
  line: { number: string; texting: TextingState; ringsOwner: boolean } | null
  /** Their Genisys OS kit automations, published or not; null when they aren't on Genisys OS. */
  automations: { quoteForm: boolean; chat: boolean; missedCall: boolean; reviews: boolean } | null
  /** Their Google review link, from the Business Profile; null when it isn't in yet. */
  reviewLink: string | null
  /** Google Search Console is connected for the site. */
  searchConsole: boolean
  /** Their Genisys OS login: they have one, this text brings the link, none yet, or no Genisys OS at all. */
  login: 'has' | 'sending' | 'none' | 'not_on_os'
  /** Where they sign in to Genisys OS; null when they aren't on it. */
  appUrl: string | null
}

// ---- reading the site --------------------------------------------------------------------------

const ITEM = /^\s*[-*]\s+\[([^\]]+)\]\(\s*(\S+?)\s*\)\s*(?:[:–—-]\s*(.*))?$/

const sameSite = (url: string, host: string | null): boolean => {
  if (!host) return true
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase() === host.replace(/^www\./, '').toLowerCase()
  } catch {
    return false
  }
}

const tidy = (s: string | undefined | null): string | null => {
  const t = (s ?? '').replace(/\s+/g, ' ').trim()
  return t || null
}

/**
 * The site's llms.txt (the SEO foundation writes one on every template site): the links listed
 * under its Services, Service areas and Guides headings. Links to other sites are skipped.
 */
export function readLlmsTxt(text: string, host: string | null = null): Pick<SiteMap, 'services' | 'towns' | 'articles'> {
  const out: Pick<SiteMap, 'services' | 'towns' | 'articles'> = { services: [], towns: [], articles: [] }
  let section: keyof typeof out | null = null
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const head = /^#{2,3}\s+(.+?)\s*$/.exec(line)
    if (head) {
      const h = head[1].toLowerCase()
      section = /area|location|cities|towns|where we/.test(h) ? 'towns' : /service/.test(h) ? 'services' : /guide|blog|article|post|resource/.test(h) ? 'articles' : null
      continue
    }
    if (!section) continue
    const m = ITEM.exec(line)
    if (!m || !/^https?:\/\//i.test(m[2]) || !sameSite(m[2], host)) continue
    const name = tidy(m[1])
    if (!name) continue
    const url = m[2]
    if (section === 'services' && !out.services.some((s) => s.url === url)) out.services.push({ name, url, about: tidy(m[3]) })
    if (section === 'towns' && !out.towns.some((s) => s.url === url)) out.towns.push({ name, url })
    if (section === 'articles' && !out.articles.some((s) => s.url === url)) out.articles.push({ title: name, url, about: tidy(m[3]) })
  }
  return out
}

/** "log-home-staining-restoration" → "Log Home Staining Restoration". */
const fromSlug = (slug: string): string =>
  decodeURIComponent(slug)
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\p{L}/gu, (c) => c.toUpperCase())

/** The sitemap's pages: how many, and its service, town and article pages by their paths. */
export function readSitemap(xml: string): { pages: number; services: SiteMap['services']; towns: SiteMap['towns']; articles: SiteMap['articles'] } {
  const urls = [...new Set([...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&')))]
  const services: SiteMap['services'] = []
  const towns: SiteMap['towns'] = []
  const articles: SiteMap['articles'] = []
  for (const url of urls) {
    let path: string
    try {
      path = new URL(url).pathname.replace(/\/+$/, '')
    } catch {
      continue
    }
    const m = /^\/(services|service-areas|areas|locations|blog|guides)\/([^/]+)$/.exec(path)
    if (!m) continue
    if (m[1] === 'services') services.push({ name: fromSlug(m[2]), url, about: null })
    else if (m[1] === 'blog' || m[1] === 'guides') articles.push({ title: fromSlug(m[2]), url, about: null })
    else towns.push({ name: fromSlug(m[2]), url })
  }
  return { pages: urls.length, services, towns, articles }
}

/** What the live site says about itself: llms.txt's names where it has them, the sitemap's count and paths otherwise. */
export function siteMapFrom(o: { llms: string | null; sitemap: string | null; host: string | null }): SiteMap | null {
  const llms = o.llms && /^#\s/m.test(o.llms) ? readLlmsTxt(o.llms, o.host) : null
  const sm = o.sitemap && /<urlset|<loc>/i.test(o.sitemap) ? readSitemap(o.sitemap) : null
  if (!llms && !sm) return null
  const pick = <T>(a: T[] | undefined, b: T[] | undefined): T[] => (a?.length ? a : (b ?? []))
  return {
    services: pick(llms?.services, sm?.services),
    towns: pick(llms?.towns, sm?.towns),
    articles: pick(llms?.articles, sm?.articles),
    pages: sm?.pages ?? null,
    aiSummary: !!llms,
  }
}

/** A page's <title>, tidied: what Google shows as the blue link. */
export function pageTitle(html: string): string | null {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
  if (!m) return null
  const t = m[1]
    .replace(/&amp;/g, '&')
    .replace(/&#x27;|&#39;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim()
  return t || null
}

// ---- what the packet says --------------------------------------------------------------------

export type CheckState = 'done' | 'working' | 'next'
export type CheckItem = { title: string; detail: string; state: CheckState }
export type CheckGroup = { title: string; items: CheckItem[] }

const pretty = (n: string): string => {
  const d = n.replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '')
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : n
}
export const prettyLine = pretty

/** "Bemidji, MN" → "Bemidji": a town as a sentence names it. */
export const townWord = (t: string): string => t.replace(/,\s*[A-Z]{2}$/, '').trim() || t

/** "a, b and c", the first `max` of them and "N more". */
export function listOf(names: string[], max = 4): string {
  const shown = names.slice(0, max)
  const more = names.length - shown.length
  if (more > 0) return `${shown.join(', ')} and ${more} more`
  if (shown.length <= 1) return shown.join('')
  return `${shown.slice(0, -1).join(', ')} and ${shown[shown.length - 1]}`
}

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`

/**
 * "What we've done for you", in groups: only what the Hub has evidence of is marked done; what's
 * under way says so; parts the Hub can't see (a client still on GoHighLevel) are left out.
 */
export function packetChecklist(f: PacketFacts): CheckGroup[] {
  const groups: CheckGroup[] = []
  const map = f.map
  const site: CheckItem[] = []
  if (f.site) {
    site.push({
      title: 'Designed and built your website',
      detail: map?.pages ? `${plural(map.pages, 'page')}, written around your services, your towns and your work.` : 'Written around your services, your towns and your work.',
      state: 'done',
    })
    site.push({ title: 'Put it on your own domain', detail: `${f.site.host}, secure (https) and fast on any phone.`, state: 'done' })
  }
  if (map?.services.length) {
    const n = map.services.length
    site.push({ title: n === 1 ? 'A page for your service' : `A page for each of your ${plural(n, 'service')}`, detail: `${listOf(map.services.map((s) => s.name), 3)}.`, state: 'done' })
  }
  if (map?.towns.length) {
    const n = map.towns.length
    site.push({ title: n === 1 ? 'A page for the area you serve' : `A page for each of the ${plural(n, 'area')} you serve`, detail: `${listOf(map.towns.map((t) => townWord(t.name)), 4)}.`, state: 'done' })
  }
  if (site.length) groups.push({ title: 'Your website', items: site })

  const found: CheckItem[] = []
  if (map) {
    found.push(
      map.articles.length
        ? { title: `Published ${plural(map.articles.length, 'expert article')}`, detail: 'Answers to the questions homeowners in your area type into Google.', state: 'done' }
        : { title: 'Expert articles for your site', detail: 'Answers to the questions homeowners in your area type into Google.', state: 'next' },
    )
    if (map.pages !== null) found.push({ title: 'Told Google about every page', detail: 'A sitemap lists each page, so Google finds new ones on its own.', state: 'done' })
    if (map.aiSummary) found.push({ title: 'Made your site readable to AI', detail: 'A plain-language summary that ChatGPT and other AI assistants can read.', state: 'done' })
  }
  if (f.searchConsole) found.push({ title: 'Connected Google Search Console', detail: 'Google’s own report on your site, so we can see what people search to find you.', state: 'done' })
  if (found.length) groups.push({ title: 'Getting found', items: found })

  const leads: CheckItem[] = []
  if (f.line) {
    const n = pretty(f.line.number)
    leads.push(
      f.line.ringsOwner
        ? { title: `Your business line: ${n}`, detail: 'Calls ring straight through to your cell.', state: 'done' }
        : { title: `Your business line: ${n}`, detail: 'We’re setting which phone its calls ring.', state: 'working' },
    )
    const texting: Record<TextingState, CheckItem> = {
      approved: { title: 'Approved for texting', detail: 'The phone carriers approved your line, so texts to your leads get delivered.', state: 'done' },
      pending: { title: 'Texting approval', detail: 'The phone carriers are reviewing your line, a required step for business texting.', state: 'working' },
      rejected: { title: 'Texting approval', detail: 'We’re answering a question from the phone carriers about your line.', state: 'working' },
      none: { title: 'Texting approval', detail: 'We’re registering your line with the phone carriers, a required step for business texting.', state: 'next' },
    }
    leads.push(texting[f.line.texting])
  }
  if (f.automations) {
    const a = f.automations
    leads.push({ title: 'Instant replies to every quote request', detail: 'Your quote form and website chat text the person back within seconds.', state: a.quoteForm && a.chat ? 'done' : 'working' })
    leads.push({ title: 'Missed-call text-back', detail: 'Miss a call and the caller gets a text from you right away.', state: a.missedCall ? 'done' : 'working' })
  }
  if (leads.length) groups.push({ title: 'Catching every lead', items: leads })

  const after: CheckItem[] = []
  if (f.automations) {
    after.push({
      title: 'Google review requests',
      detail: f.reviewLink ? 'After a job, your customer gets a friendly text asking for a review.' : 'Once your Google review link is in, customers get a text asking for a review.',
      state: f.automations.reviews && f.reviewLink ? 'done' : 'working',
    })
  }
  const login: Partial<Record<PacketFacts['login'], CheckItem>> = {
    has: { title: 'Your Genisys OS login', detail: 'Every lead, text and appointment in one place, on your phone too.', state: 'done' },
    sending: { title: 'Your Genisys OS login', detail: 'The link to choose your password is in our text. Every lead, text and appointment in one place.', state: 'done' },
    none: { title: 'Your Genisys OS login', detail: 'Every lead, text and appointment in one place. We’ll send your login.', state: 'next' },
  }
  if (login[f.login]) after.push(login[f.login]!)
  if (after.length) groups.push({ title: 'Reviews and your app', items: after })
  return groups
}

/** The headline numbers across the top of "what we've done": only those the site shows. */
export function packetStats(f: PacketFacts): { value: number; label: string }[] {
  const m = f.map
  if (!m) return []
  const stats: { value: number; label: string }[] = []
  if (m.pages) stats.push({ value: m.pages, label: m.pages === 1 ? 'page on your site' : 'pages on your site' })
  if (m.services.length) stats.push({ value: m.services.length, label: m.services.length === 1 ? 'service page' : 'service pages' })
  if (m.towns.length) stats.push({ value: m.towns.length, label: m.towns.length === 1 ? 'town page' : 'town pages' })
  if (m.articles.length) stats.push({ value: m.articles.length, label: m.articles.length === 1 ? 'expert article' : 'expert articles' })
  return stats.slice(0, 4)
}

/** "$297/mo" → "$297 a month"; other prices as Stripe labels them. */
export function priceWords(price: string | null | undefined): string | null {
  const p = (price ?? '').trim()
  if (!p) return null
  const m = /^(\$[\d,]+(?:\.\d\d)?)\/mo$/.exec(p)
  return m ? `${m[1].replace(/\.00$/, '')} a month` : p
}

// ---- the text ----------------------------------------------------------------------------------

/**
 * The lines the site-update text carries when the packet goes: straight apostrophes only, so the
 * text stays in the plain SMS alphabet (a curly one turns the whole text into the 70-character kind).
 */
export function packetLines(link: string): string {
  return ["Your Delivery Packet, a plain-English PDF of everything we've built for you:", link].join('\n')
}

/** The file name the phone saves it under: "North Country Coating LLC - Delivery Packet.pdf". */
export function packetFileName(business: string): string {
  const name = business
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^A-Za-z0-9 &.,'()-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80)
  return `${name || 'Genisys'} - Delivery Packet.pdf`
}

/** The packet's own address: random, 22 characters, nothing else in it. */
export const PACKET_TOKEN = /^[A-Za-z0-9_-]{22}$/

/** Sent packets kept per client; older ones are deleted when a new one is made. */
export const PACKETS_KEPT = 5
