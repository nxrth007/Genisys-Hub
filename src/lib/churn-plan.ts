import type { SiteRedirect } from './churn-site-plan'
import { splitHost } from './hl/dns-lookup'

/**
 * Churn: a client who canceled (Clients page → Churn). The rules and the step runner, with Porkbun
 * and the database passed in; src/lib/churn.ts wires them up. No server imports: the Clients page
 * and the tests load this file too.
 *
 * What a churn does, in order (Alex's spec, 2026-12-04):
 *  1. Checks the domain's nameservers are Porkbun's. If they aren't, nothing in its DNS changes: the
 *     warning names the nameservers it uses, and the client is still marked churned.
 *  2. Saves every DNS record on the domain and www, and the redirects there, before touching them.
 *  3. Removes the A, ALIAS, CNAME and AAAA records on the domain and www (Lovable's). MX, TXT (SPF,
 *     DKIM, verification) and everything else stay.
 *  4. Adds a 302 (temporary, since 2026-12-18; a 301 before) from the domain and from www to
 *     https://free.leadgenisys.com (no path, no wildcard).
 *  5. Reads the redirects back to confirm both exist, and records their ids and Porkbun's warnings
 *     word for word.
 *  6. Sets the client's status to churned.
 *  7. When the DNS isn't Porkbun's (a domain bought through GoHighLevel, say) and the site is our
 *     Lovable build, the same 302 goes in the site's own code instead and is published in Lovable
 *     (churn-site-plan.ts; since 2026-12-18). Un-churn takes it out again.
 * Every write carries an Idempotency-Key made from the run and the thing written, so a double click
 * or a Try again does nothing twice. A step that fails stops the run there; the log says what was and
 * wasn't done, and Un-churn puts back whatever was done. Nothing else changes: the site in Lovable,
 * its GitHub repo and the Hub's records all stay.
 */

/** Where a canceled client's domain sends visitors (Ethan's free sign-up page). */
export const REDIRECT_TO = 'https://free.leadgenisys.com'
/**
 * The redirect: a 302, the address only (no path), not for subdomains. Temporary on purpose
 * (Alex, 2026-12-18): Google treats a 301 as "this site moved for good" and drops the client's
 * pages, and browsers keep a 301 long after Un-churn. A 302 leaves the SEO work in place for a
 * client who comes back. Churns run before then made 301s (their logs say permanent: true).
 */
export const REDIRECT = { location: REDIRECT_TO, permanent: false, includePath: false, wildcard: false } as const
/** "301" or "302". */
export const redirectCode = (permanent: boolean) => (permanent ? '301' : '302')
/** The names a churn touches: the domain itself ("") and www. */
export const SITE_HOSTS = ['', 'www'] as const
/** The record types that would fight a redirect on those names (Lovable's A records among them). */
export const CONFLICT_TYPES = ['A', 'AAAA', 'CNAME', 'ALIAS'] as const

export type ChurnRecord = { id: string; host: string; type: string; content: string; ttl: number | null; prio: number | null; notes: string | null }
export type ChurnForward = { id: string; host: string; location: string; permanent: boolean; includePath: boolean; wildcard: boolean }

const STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  onboarding: 'Onboarding',
  paused: 'Paused',
  churned: 'Churned',
  pending: 'Pending review',
  denied: 'Denied',
}
export const lifecycleLabel = (s: string | null | undefined) => (s ? (STATUS_LABEL[s] ?? s) : 'none')

export const fqdn = (domain: string, host: string) => (host ? `${host}.${domain}` : domain)
const onSiteHost = (r: { host: string }) => r.host === '' || r.host === 'www'
/** A record that would fight the redirect: A, AAAA, CNAME or ALIAS on the domain or www. */
export const isConflict = (r: ChurnRecord) => onSiteHost(r) && (CONFLICT_TYPES as readonly string[]).includes(r.type.toUpperCase())
const bareLocation = (s: string) => s.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/\/+$/, '')
/** A redirect on the domain or www to the free page (whatever Porkbun reports for its other settings). */
export const isOurRedirect = (f: ChurnForward) => onSiteHost(f) && bareLocation(f.location) === bareLocation(REDIRECT_TO)

/** "A www → 185.158.133.1", "MX @ → 10 mx.example.com". */
export function describeRecord(r: Pick<ChurnRecord, 'host' | 'type' | 'content' | 'prio'>): string {
  const prio = (r.type === 'MX' || r.type === 'SRV') && r.prio !== null ? `${r.prio} ` : ''
  return `${r.type} ${r.host || '@'} → ${prio}${r.content}`
}

export function describeForward(f: Pick<ChurnForward, 'host' | 'location' | 'permanent'>, domain: string): string {
  return `${redirectCode(f.permanent)} ${fqdn(domain, f.host)} → ${f.location}`
}

const value = (r: ChurnRecord) => (r.type.toUpperCase() === 'TXT' ? r.content.trim() : r.content.trim().toLowerCase().replace(/\.$/, ''))
/** The same record (ids differ once one is put back). */
export function sameRecord(a: ChurnRecord, b: ChurnRecord): boolean {
  const t = a.type.toUpperCase()
  return a.host === b.host && t === b.type.toUpperCase() && value(a) === value(b) && (t !== 'MX' && t !== 'SRV' ? true : (a.prio ?? 0) === (b.prio ?? 0))
}
const sameForward = (a: ChurnForward, b: ChurnForward) => a.host === b.host && bareLocation(a.location) === bareLocation(b.location)

// ---------------------------------------------------------------------------
// Which domain
// ---------------------------------------------------------------------------

/** Hosts that belong to a platform (or to Genisys), never to the client: a churn never touches them. */
const PLATFORM =
  /(^|\.)(leadgenisys\.com|lovable\.app|lovableproject\.com|lovable\.dev|onrender\.com|vercel\.app|netlify\.app|github\.io|pages\.dev|web\.app|firebaseapp\.com|leadconnectorhq\.com|msgsndr\.com|gohighlevel\.com|wixsite\.com|squarespace\.com|godaddysites\.com|webflow\.io)$/i

/** "https://www.Acme.com/about" → "www.acme.com". */
export function hostOfUrl(url: string | null | undefined): string | null {
  const s = (url ?? '').trim()
  if (!s) return null
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`)
    const h = u.hostname.toLowerCase().replace(/\.$/, '')
    return /^([a-z0-9-]+\.)+([a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(h) ? h : null
  } catch {
    return null
  }
}

export type DomainSource = 'site' | 'forge' | 'genisys-os'
export type DomainPick = {
  domain: { name: string; source: DomainSource } | null
  /** Why there's none (or a word on the one picked), for the dialog. */
  note: string | null
  /** The client's other domains in Genisys OS: not changed. */
  others: string[]
}

const SOURCE_WORDS: Record<DomainSource, string> = {
  site: 'their site link in Clients',
  forge: 'the domain Forge connected to their site',
  'genisys-os': 'their one domain in Genisys OS',
}
export const domainSourceWords = (s: DomainSource) => SOURCE_WORDS[s]

/**
 * The domain a churn redirects: the one their site link (the site we built) is on, else the one Forge
 * connected their site to, else their only domain held in Genisys OS. Never a platform's address
 * (x.lovable.app) or Genisys's own. A site on a subdomain (try.acme.com) stops the search: its domain
 * may carry something else, so nothing in DNS changes. Their own old site (Client.website) is never
 * a candidate.
 */
export function pickChurnDomain(input: {
  siteUrl: string | null
  forgeDomain: string | null
  heldDomains: { name: string; origin: string; status: string }[]
}): DomainPick {
  const held = input.heldDomains.map((d) => ({ ...d, name: d.name.toLowerCase() }))
  const othersThan = (name: string | null) => [...new Set(held.map((d) => d.name).filter((n) => n !== name))]
  let platformHost: string | null = null
  const fromHost = (host: string | null, source: DomainSource): DomainPick | null => {
    if (!host) return null
    if (PLATFORM.test(host)) {
      platformHost ??= host
      return null
    }
    const { domain, host: sub } = splitHost(host)
    if (sub && sub !== 'www') {
      return { domain: null, note: `Their site is on ${host}, a subdomain. Churn only redirects a domain and its www, so nothing in DNS changes.`, others: othersThan(null) }
    }
    return { domain: { name: domain, source }, note: null, others: othersThan(domain) }
  }
  const found = fromHost(hostOfUrl(input.siteUrl), 'site') ?? fromHost(hostOfUrl(input.forgeDomain), 'forge')
  if (found) return found
  const ours = held.filter((d) => d.origin !== 'external' && d.status === 'active' && !PLATFORM.test(d.name))
  if (ours.length === 1) return { domain: { name: ours[0].name, source: 'genisys-os' }, note: null, others: othersThan(ours[0].name) }
  if (ours.length > 1) {
    return { domain: null, note: `They have ${ours.length} domains in Genisys OS and no site link on one, so the Hub can’t tell which to redirect. Nothing in DNS changes.`, others: othersThan(null) }
  }
  const note = platformHost
    ? `Their site is at ${platformHost}, not on a domain of their own, so nothing in DNS changes.`
    : 'No domain on record for them (no site link, no domain in Genisys OS), so nothing in DNS changes.'
  return { domain: null, note, others: othersThan(null) }
}

// ---------------------------------------------------------------------------
// Nameservers
// ---------------------------------------------------------------------------

/** Every nameserver is Porkbun's (curitiba.ns.porkbun.com…): only then do records changed there count. */
export const onPorkbunNameservers = (ns: string[]) => ns.length > 0 && ns.every((n) => /(^|\.)porkbun\.com$/i.test(n.trim().replace(/\.$/, '')))

export type NsCheck = {
  ok: boolean
  /** What the domain uses: the registry's setting as Porkbun reports it, else public DNS. */
  nameservers: string[]
  /** Who runs them, as people know them: "Porkbun", "GoDaddy", "Cloudflare"… */
  provider: string | null
  /** Porkbun holds the domain in Genisys's account. */
  inAccount: boolean
  from: 'porkbun' | 'public-dns' | 'none'
  at: string
}

const list = (items: string[]) => (items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`)

/** The warning when a domain's DNS isn't at Porkbun, naming what it uses. Null when it is. */
export function nsWarning(domain: string, c: NsCheck, siteRepo: string | null = null): string | null {
  if (c.ok) return null
  const uses = c.nameservers.length ? `it uses ${list(c.nameservers)}${c.provider ? ` (${c.provider})` : ''}` : 'public DNS shows no nameservers for it'
  const where = c.inAccount ? `${domain} isn’t on Porkbun’s nameservers: ${uses}.` : `${domain} isn’t in Genisys’s Porkbun account: ${uses}.`
  if (siteRepo) return `${where} Nothing in its DNS changes. Instead the 302 goes in the site’s own code (${siteRepo}) and is published in Lovable.`
  return `${where} Nothing in its DNS changes and it won’t redirect. The client is still marked churned.`
}

// ---------------------------------------------------------------------------
// The churn plan
// ---------------------------------------------------------------------------

export type ChurnPlan = {
  /** The A, AAAA, CNAME and ALIAS records on the domain and www, in full: removed. */
  remove: ChurnRecord[]
  /** The rest on the domain and www (MX, TXT…): left alone. */
  keep: ChurnRecord[]
  /** Redirects on the domain or www that go somewhere else: taken off first, kept here to put back. */
  replaceForwards: ChurnForward[]
  /** The names a redirect is added for ("" and "www"), less any already redirecting to the free page. */
  addForwards: string[]
  /** Redirects to the free page already there. */
  present: ChurnForward[]
}

export function planChurn(records: ChurnRecord[], forwards: ChurnForward[]): ChurnPlan {
  const site = records.filter(onSiteHost)
  const siteForwards = forwards.filter(onSiteHost)
  const present = siteForwards.filter(isOurRedirect)
  return {
    remove: site.filter(isConflict),
    keep: site.filter((r) => !isConflict(r)),
    replaceForwards: siteForwards.filter((f) => !isOurRedirect(f)),
    addForwards: SITE_HOSTS.filter((h) => !present.some((f) => f.host === h)),
    present,
  }
}

/**
 * What the person saw in the dialog, as one string: the server re-reads the DNS when they confirm and
 * acts only when it still matches, so nothing is removed that wasn't on the list.
 */
export function planFingerprint(domain: string | null, ns: NsCheck | null, plan: ChurnPlan | null): string {
  return JSON.stringify({
    domain,
    ns: ns ? ns.ok : null,
    remove: (plan?.remove ?? []).map((r) => r.id).sort(),
    replace: (plan?.replaceForwards ?? []).map((f) => f.id).sort(),
    add: [...(plan?.addForwards ?? [])].sort(),
  })
}

// ---------------------------------------------------------------------------
// The log
// ---------------------------------------------------------------------------

export type ChurnStep = { at: string; ok: boolean; what: string }
/** A Porkbun warning, word for word, with the call that returned it. */
export type ChurnWarning = { at: string; call: string; text: string }

export type ChurnLog = {
  domain: string | null
  domainSource: DomainSource | null
  domainNote: string | null
  others: string[]
  nameservers: NsCheck | null
  /** Every record on the domain and www, and the redirects there, before anything changed. */
  snapshot: { at: string; records: ChurnRecord[]; forwards: ChurnForward[] } | null
  plan: ChurnPlan | null
  /** Done so far: records removed (in full), redirects taken off, the redirects added (ids from the check). */
  removed: ChurnRecord[]
  forwardsRemoved: ChurnForward[]
  forwardsAdded: ChurnForward[]
  /** The domain and www right after the redirects went on, so Un-churn knows what the redirect made. */
  after: ChurnRecord[] | null
  lifecycle: { from: string; to: string; set: boolean }
  /** Write keys that got a definite refusal: the next try uses a fresh key (a refusal did nothing). */
  retries: Record<string, number>
  warnings: ChurnWarning[]
  steps: ChurnStep[]
  /** The redirect in the site's code, when the DNS isn't Porkbun's (churn-site-plan.ts). */
  site?: SiteRedirect | null
}

export type UnchurnPlan = {
  /** The churn's redirects, read live: taken off. */
  deleteForwards: ChurnForward[]
  /** Records the redirects made on the domain or www: cleared if they outlast the redirects. */
  clear: ChurnRecord[]
  /** Records the churn removed (or meant to) that aren't there now: put back as they were. */
  restore: ChurnRecord[]
  /** Records the churn meant to remove that are there now. */
  alreadyThere: ChurnRecord[]
  /** Redirects the churn took off (they went somewhere else): put back. */
  reAddForwards: ChurnForward[]
  /** A, AAAA, CNAME or ALIAS records on the domain or www that were there neither before the churn nor made by its redirects. Un-churn stops before changing anything while there are any. */
  unknown: ChurnRecord[]
  lifecycle: { from: string; to: string } | null
  lifecycleNote: string | null
}

export type UnchurnLog = {
  churnId: string
  domain: string | null
  plan: UnchurnPlan | null
  forwardsDeleted: ChurnForward[]
  cleared: ChurnRecord[]
  restored: { from: ChurnRecord; id: string | null }[]
  forwardsRestored: ChurnForward[]
  lifecycle: { from: string; to: string; set: boolean } | null
  retries: Record<string, number>
  warnings: ChurnWarning[]
  steps: ChurnStep[]
  /** The churn's redirect taken out of the site's code. */
  site?: SiteRedirect | null
}

export function newChurnLog(o: {
  pick: DomainPick
  nameservers: NsCheck | null
  records: ChurnRecord[] | null
  forwards: ChurnForward[] | null
  fromLifecycle: string
  now: Date
  /** The site's repo, when the 302 goes in its code instead of DNS. */
  siteRepo?: string | null
}): ChurnLog {
  const at = o.now.toISOString()
  const domain = o.pick.domain?.name ?? null
  const dns = !!domain && !!o.nameservers?.ok && !!o.records && !!o.forwards
  const log: ChurnLog = {
    domain,
    domainSource: o.pick.domain?.source ?? null,
    domainNote: o.pick.note,
    others: o.pick.others,
    nameservers: o.nameservers,
    snapshot: dns ? { at, records: o.records!.filter(onSiteHost), forwards: o.forwards!.filter(onSiteHost) } : null,
    plan: dns ? planChurn(o.records!, o.forwards!) : null,
    removed: [],
    forwardsRemoved: [],
    forwardsAdded: [],
    after: null,
    lifecycle: { from: o.fromLifecycle, to: 'churned', set: false },
    retries: {},
    warnings: [],
    steps: [],
  }
  const push = (what: string, ok = true) => log.steps.push({ at, ok, what })
  if (!domain) push(o.pick.note ?? 'No domain: nothing in DNS changes.')
  else if (o.nameservers && !o.nameservers.ok) push(nsWarning(domain, o.nameservers, o.siteRepo ?? null) ?? '', !!o.siteRepo)
  else if (log.snapshot) {
    push(`Nameservers are Porkbun’s (${o.nameservers!.nameservers.join(', ')})`)
    push(`Saved the ${log.snapshot.records.length} record${log.snapshot.records.length === 1 ? '' : 's'} on ${domain} and www${log.snapshot.forwards.length ? ` and ${log.snapshot.forwards.length} redirect${log.snapshot.forwards.length === 1 ? '' : 's'}` : ''} before changing anything`)
  }
  return log
}

/** True when the churn's DNS part ran (or may have: a write sent without an answer counts). */
export const churnTouchedDns = (log: ChurnLog) => !!log.domain && !!log.nameservers?.ok && !!log.plan

// ---------------------------------------------------------------------------
// Running the steps
// ---------------------------------------------------------------------------

export type PorkbunOps = {
  dnsRecords(domain: string): Promise<ChurnRecord[]>
  urlForwards(domain: string): Promise<{ forwards: ChurnForward[]; warnings: string[] }>
  deleteRecord(domain: string, id: string, key: string): Promise<{ warnings: string[] }>
  addRecord(domain: string, r: Omit<ChurnRecord, 'id'>, key: string): Promise<{ id: string | null; warnings: string[] }>
  addUrlForward(domain: string, f: Omit<ChurnForward, 'id'>, key: string): Promise<{ warnings: string[] }>
  deleteUrlForward(domain: string, id: string, key: string): Promise<{ warnings: string[] }>
  /** Porkbun answered with a refusal (so nothing happened), as opposed to no answer or "still working on that key". */
  answered(err: unknown): boolean
}

export type RunDeps = PorkbunOps & {
  /** Set the client's status (and what follows it: the legacy active flag, their logins). */
  setLifecycle(to: string): Promise<void>
  /** The client's status now. */
  lifecycle(): Promise<string>
  /** Save the log: after every step, so a run cut off midway still says what it did. */
  save(): Promise<void>
  now(): Date
  /**
   * Put the 302 in the site's code (add) or take it out (remove), merged into the repo; Lovable
   * publishing follows on the scheduler. Null when the client has no site of ours to change.
   */
  siteRedirect?(action: SiteRedirect['action'], domain: string): Promise<SiteRedirect | null>
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** An Idempotency-Key for one write of one run (Porkbun takes up to 255 characters). */
export function writeKey(runId: string, op: string, target: string): string {
  const t = (target || 'root').replace(/[^A-Za-z0-9_-]/g, '_')
  return `genisys-churn-${runId}-${op}-${t}`.slice(0, 240)
}

type Logged = { steps: ChurnStep[]; warnings: ChurnWarning[]; retries: Record<string, number> }

function stepper(log: Logged, deps: RunDeps) {
  const at = () => deps.now().toISOString()
  return {
    step: (what: string) => log.steps.push({ at: at(), ok: true, what }),
    warn: (call: string, texts: string[]) => {
      for (const text of texts) if (!log.warnings.some((w) => w.call === call && w.text === text)) log.warnings.push({ at: at(), call, text })
    },
    /** A write: its key (fresh after a refusal), and on a failure, a re-read decides whether it happened anyway. */
    write: async <T>(base: string, send: (key: string) => Promise<T>, happened: () => Promise<boolean>, what: string): Promise<T | null> => {
      const key = base + (log.retries[base] ? `-r${log.retries[base]}` : '')
      try {
        return await send(key.slice(0, 255))
      } catch (err) {
        if (deps.answered(err)) log.retries[base] = (log.retries[base] ?? 0) + 1
        if (await happened().catch(() => false)) return null
        throw new Error(`${what}: ${message(err)}`)
      }
    },
  }
}

/**
 * The churn's writes and status change, from its saved plan. Each step is checked against Porkbun
 * first, so running it again (Try again) skips what's done. Throws at the first failure, with the
 * log saved up to there.
 */
export async function runChurn(runId: string, log: ChurnLog, deps: RunDeps): Promise<void> {
  const { step, warn, write } = stepper(log, deps)
  const domain = log.domain
  const plan = log.plan
  if (domain && plan && log.nameservers?.ok) {
    // 3. The records that would fight the redirect.
    let records = await deps.dnsRecords(domain)
    for (const r of plan.remove) {
      if (log.removed.some((x) => x.id === r.id)) continue
      if (records.some((x) => x.id === r.id)) {
        const res = await write(
          writeKey(runId, 'del', r.id),
          (key) => deps.deleteRecord(domain, r.id, key),
          async () => !(records = await deps.dnsRecords(domain)).some((x) => x.id === r.id),
          `Removing ${describeRecord(r)} failed`,
        )
        if (res) warn(`Remove ${describeRecord(r)}`, res.warnings)
        step(`Removed ${describeRecord(r)}`)
      } else {
        step(`${describeRecord(r)} was already gone`)
      }
      log.removed.push(r)
      await deps.save()
    }
    // Redirects already on the domain or www that go elsewhere: off first (Un-churn puts them back).
    let fwd = await deps.urlForwards(domain)
    warn('Read the redirects', fwd.warnings)
    for (const f of plan.replaceForwards) {
      if (log.forwardsRemoved.some((x) => x.id === f.id)) continue
      if (fwd.forwards.some((x) => x.id === f.id)) {
        const res = await write(
          writeKey(runId, 'fwdrm', f.id),
          (key) => deps.deleteUrlForward(domain, f.id, key),
          async () => !(fwd = await deps.urlForwards(domain)).forwards.some((x) => x.id === f.id),
          `Taking off the redirect ${describeForward(f, domain)} failed`,
        )
        if (res) warn(`Take off ${describeForward(f, domain)}`, res.warnings)
        step(`Took off the redirect ${describeForward(f, domain)}`)
      }
      log.forwardsRemoved.push(f)
      await deps.save()
    }
    // 4. The redirects.
    if (plan.replaceForwards.length) fwd = await deps.urlForwards(domain)
    for (const host of plan.addForwards) {
      const there = (list: ChurnForward[]) => list.some((f) => f.host === host && isOurRedirect(f))
      if (there(fwd.forwards)) continue
      const res = await write(
        writeKey(runId, 'fwd', host),
        (key) => deps.addUrlForward(domain, { host, ...REDIRECT }, key),
        async () => there((fwd = await deps.urlForwards(domain)).forwards),
        `Adding the redirect from ${fqdn(domain, host)} failed`,
      )
      if (res) warn(`Add the redirect from ${fqdn(domain, host)}`, res.warnings)
      step(`Added a ${redirectCode(REDIRECT.permanent)} from ${fqdn(domain, host)} to ${REDIRECT_TO}`)
      await deps.save()
    }
    // 5. Porkbun lists both, with their ids.
    const check = await deps.urlForwards(domain)
    warn('Check the redirects', check.warnings)
    const found: ChurnForward[] = []
    for (const host of SITE_HOSTS) {
      const f = check.forwards.find((x) => x.host === host && isOurRedirect(x))
      if (!f) throw new Error(`Porkbun doesn’t list the redirect from ${fqdn(domain, host)} after it was added.`)
      found.push(f)
    }
    log.forwardsAdded = found
    step(`Porkbun lists both redirects: ${found.map((f) => `${fqdn(domain, f.host)} (id ${f.id || 'none given'})`).join(', ')}`)
    log.after = (await deps.dnsRecords(domain)).filter(onSiteHost)
    await deps.save()
  }
  // 6. The status.
  if (!log.lifecycle.set) {
    await deps.setLifecycle(log.lifecycle.to)
    log.lifecycle.set = true
    step(log.lifecycle.from === log.lifecycle.to ? `Status was already ${lifecycleLabel(log.lifecycle.to)}` : `Status ${lifecycleLabel(log.lifecycle.from)} → ${lifecycleLabel(log.lifecycle.to)}`)
    await deps.save()
  }
  // 7. DNS that isn't Porkbun's: the redirect goes in the site's code instead.
  if (domain && log.nameservers && !log.nameservers.ok && !log.site?.inCode && deps.siteRedirect) {
    const site = await deps.siteRedirect('add', domain)
    if (site) {
      log.site = site
      step(siteLine(site))
      await deps.save()
    }
  }
}

/** True when the churn redirected (or is redirecting) through the site's code. */
export const churnUsedSite = (log: ChurnLog) => !!log.site?.inCode

/** One line on the site-code redirect, for the row, the dialog and the log. */
export function siteLine(s: SiteRedirect): string {
  if (s.action === 'add') {
    if (s.state === 'live') return `${s.domain} redirects to ${REDIRECT_TO} (302, from the site’s code${s.repo ? `, ${s.repo}` : ''})`
    return `302 from ${s.domain} to ${REDIRECT_TO} in the site’s code: ${s.detail}`
  }
  if (s.state === 'live') return `302 taken out of the site’s code: ${s.domain} shows their site again`
  return `302 taken out of the site’s code: ${s.detail}`
}

/** Made by Porkbun's redirect service (uixie/pixie.porkbun.com), in case the churn stopped before it read what the redirect made. */
const porkbunMade = (r: ChurnRecord) => /(^|\.)porkbun\.com$/i.test(r.content.trim().replace(/\.$/, ''))

/**
 * What undoing a churn takes, from its log and the domain as it is now (null when the churn changed
 * nothing in DNS). Records the churn meant to remove count, not just the ones it confirmed, so a
 * delete sent without an answer is put back too.
 */
export function planUnchurn(churn: ChurnLog, live: { records: ChurnRecord[]; forwards: ChurnForward[] } | null, lifecycleNow: string): UnchurnPlan {
  const plan = churn.plan
  const before = churn.snapshot
  let dns: Omit<UnchurnPlan, 'lifecycle' | 'lifecycleNote'> = { deleteForwards: [], clear: [], restore: [], alreadyThere: [], reAddForwards: [], unknown: [] }
  if (live && plan && before) {
    const had = (r: ChurnRecord) => before.records.some((b) => sameRecord(b, r))
    const madeByRedirect = (r: ChurnRecord) => (churn.after ?? []).some((a) => sameRecord(a, r)) || porkbunMade(r)
    const newSince = live.records.filter((r) => isConflict(r) && !had(r))
    dns = {
      deleteForwards: live.forwards.filter((f) => isOurRedirect(f) && !before.forwards.some((b) => b.id === f.id)),
      clear: newSince.filter(madeByRedirect),
      restore: plan.remove.filter((r) => !live.records.some((x) => sameRecord(x, r))),
      alreadyThere: plan.remove.filter((r) => live.records.some((x) => sameRecord(x, r))),
      reAddForwards: plan.replaceForwards.filter((f) => !live.forwards.some((x) => sameForward(x, f))),
      unknown: newSince.filter((r) => !madeByRedirect(r)),
    }
  }
  const from = churn.lifecycle.from
  let lifecycle: UnchurnPlan['lifecycle'] = null
  let lifecycleNote: string | null = null
  if (!churn.lifecycle.set) lifecycleNote = `The churn stopped before changing their status, so it stays ${lifecycleLabel(lifecycleNow)}.`
  else if (lifecycleNow !== 'churned') lifecycleNote = `Their status is ${lifecycleLabel(lifecycleNow)} now (changed since the churn), so it stays.`
  else if (from === 'churned') lifecycleNote = 'They were already Churned before this churn, so the status stays Churned.'
  else lifecycle = { from: 'churned', to: from }
  return { ...dns, lifecycle, lifecycleNote }
}

export function newUnchurnLog(churnId: string, domain: string | null): UnchurnLog {
  return { churnId, domain, plan: null, forwardsDeleted: [], cleared: [], restored: [], forwardsRestored: [], lifecycle: null, retries: {}, warnings: [], steps: [] }
}

/**
 * Undo a churn: take its redirects off, put the records it removed back as they were, and return
 * the client to the status they had. Planned from the domain as it is now on every run, so a Try
 * again skips what's done. Stops before changing anything if records appeared on the domain or www
 * that the churn didn't make: putting the old ones back next to them would fight.
 */
export async function runUnchurn(runId: string, log: UnchurnLog, churn: ChurnLog, deps: RunDeps): Promise<void> {
  const { step, warn, write } = stepper(log, deps)
  const domain = churn.domain
  const dns = !!domain && churnTouchedDns(churn)
  let live = dns ? { records: await deps.dnsRecords(domain!), forwards: (await deps.urlForwards(domain!)).forwards } : null
  const plan = planUnchurn(churn, live, await deps.lifecycle())
  // A Try again after the status went back: that part is done, not "changed since".
  if (log.lifecycle?.set) {
    plan.lifecycle = { from: log.lifecycle.from, to: log.lifecycle.to }
    plan.lifecycleNote = null
  }
  log.plan = plan
  if (plan.unknown.length) {
    throw new Error(
      `${domain} has records the churn didn’t make: ${plan.unknown.map(describeRecord).join('; ')}. Nothing was changed. Remove them in Porkbun (or keep the domain as it is) before Un-churn puts the old records back.`,
    )
  }
  await deps.save()
  if (dns && live) {
    const d = domain!
    // The churn's redirects.
    for (const f of plan.deleteForwards) {
      const res = await write(
        writeKey(runId, 'unfwd', f.id),
        (key) => deps.deleteUrlForward(d, f.id, key),
        async () => !(await deps.urlForwards(d)).forwards.some((x) => x.id === f.id),
        `Taking off the redirect ${describeForward(f, d)} failed`,
      )
      if (res) warn(`Take off ${describeForward(f, d)}`, res.warnings)
      log.forwardsDeleted.push(f)
      step(`Took off the redirect ${describeForward(f, d)}`)
      await deps.save()
    }
    // What the redirects made, if it outlasted them.
    let records = await deps.dnsRecords(d)
    for (const r of records.filter((x) => plan.clear.some((c) => sameRecord(c, x)))) {
      const res = await write(
        writeKey(runId, 'clr', r.id),
        (key) => deps.deleteRecord(d, r.id, key),
        async () => !(records = await deps.dnsRecords(d)).some((x) => x.id === r.id),
        `Clearing ${describeRecord(r)} failed`,
      )
      if (res) warn(`Clear ${describeRecord(r)}`, res.warnings)
      log.cleared.push(r)
      step(`Cleared ${describeRecord(r)} (made by the redirect)`)
      await deps.save()
    }
    // The records the churn removed, as they were.
    for (const r of plan.restore) {
      if (records.some((x) => sameRecord(x, r))) continue
      const input = { host: r.host, type: r.type, content: r.content, ttl: r.ttl, prio: r.type === 'MX' || r.type === 'SRV' ? r.prio : null, notes: r.notes }
      const res = await write(
        writeKey(runId, 'put', r.id),
        (key) => deps.addRecord(d, input, key),
        async () => (records = await deps.dnsRecords(d)).some((x) => sameRecord(x, r)),
        `Putting back ${describeRecord(r)} failed`,
      )
      if (res) warn(`Put back ${describeRecord(r)}`, res.warnings)
      log.restored.push({ from: r, id: res?.id ?? records.find((x) => sameRecord(x, r))?.id ?? null })
      step(`Put back ${describeRecord(r)}`)
      await deps.save()
    }
    // Redirects the churn took off.
    for (const f of plan.reAddForwards) {
      const res = await write(
        writeKey(runId, 'refwd', f.id),
        (key) => deps.addUrlForward(d, { host: f.host, location: f.location, permanent: f.permanent, includePath: f.includePath, wildcard: f.wildcard }, key),
        async () => (await deps.urlForwards(d)).forwards.some((x) => sameForward(x, f)),
        `Putting back the redirect ${describeForward(f, d)} failed`,
      )
      if (res) warn(`Put back ${describeForward(f, d)}`, res.warnings)
      log.forwardsRestored.push(f)
      step(`Put back the redirect ${describeForward(f, d)}`)
      await deps.save()
    }
    // Check: every record back, no redirect to the free page left that the churn added.
    live = { records: await deps.dnsRecords(d), forwards: [] }
    const check = await deps.urlForwards(d)
    warn('Check the redirects', check.warnings)
    const missing = (churn.plan?.remove ?? []).filter((r) => !live!.records.some((x) => sameRecord(x, r)))
    if (missing.length) throw new Error(`Not back on ${d} after putting them back: ${missing.map(describeRecord).join('; ')}.`)
    const left = check.forwards.filter((f) => isOurRedirect(f) && !(churn.snapshot?.forwards ?? []).some((b) => b.id === f.id))
    if (left.length) throw new Error(`Porkbun still lists ${left.map((f) => describeForward(f, d)).join('; ')}.`)
    step(`Checked: ${d} and www have their records back and no redirect to the free page`)
    await deps.save()
  }
  // The churn's redirect in the site's code.
  if (churn.site?.inCode && churn.site.action === 'add' && !log.site?.inCode && deps.siteRedirect) {
    const site = await deps.siteRedirect('remove', churn.site.domain)
    if (site) {
      log.site = site
      step(siteLine(site))
      if (!site.inCode) throw new Error(`Couldn’t take the 302 out of the site’s code: ${site.detail}`)
      await deps.save()
    }
  }
  if (plan.lifecycleNote) step(plan.lifecycleNote)
  if (plan.lifecycle && !log.lifecycle?.set) {
    log.lifecycle = { ...plan.lifecycle, set: false }
    await deps.setLifecycle(plan.lifecycle.to)
    log.lifecycle.set = true
    step(`Status ${lifecycleLabel(plan.lifecycle.from)} → ${lifecycleLabel(plan.lifecycle.to)}`)
    await deps.save()
  }
}

// ---------------------------------------------------------------------------
// For the page
// ---------------------------------------------------------------------------

export type RunStatus = 'running' | 'done' | 'dns_skipped' | 'failed' | 'undone'

/** A row as the page sees it. A run past its lease was cut off (a deploy, a crash): failed. */
export type ChurnRunView = {
  id: string
  kind: 'churn' | 'unchurn'
  status: RunStatus
  by: string
  domain: string | null
  undoesId: string | null
  fromLifecycle: string | null
  toLifecycle: string | null
  error: string | null
  startedAt: string
  finishedAt: string | null
  log: ChurnLog | UnchurnLog
}

export type RunRow = {
  id: string
  kind: string
  status: string
  by: string
  domain: string | null
  undoesId: string | null
  fromLifecycle: string | null
  toLifecycle: string | null
  error: string | null
  startedAt: Date
  finishedAt: Date | null
  leaseUntil: Date | null
  log: unknown
}

export const CUT_OFF = 'Stopped partway: the Hub restarted or lost the connection. The steps listed are what was done.'
/** The step a Try again adds to the log, followed by who pressed it. */
export const TRY_AGAIN = 'Try again by '

/** Who pressed Try again on a run, and when: the log keeps them as steps. */
export function retriesOf(run: ChurnRunView): { by: string; at: string }[] {
  return (run.log?.steps ?? []).filter((s) => s.what.startsWith(TRY_AGAIN)).map((s) => ({ by: s.what.slice(TRY_AGAIN.length), at: s.at }))
}

export function runView(row: RunRow, now: Date): ChurnRunView {
  const cutOff = row.status === 'running' && (!row.leaseUntil || row.leaseUntil.getTime() < now.getTime())
  return {
    id: row.id,
    kind: row.kind === 'unchurn' ? 'unchurn' : 'churn',
    status: cutOff ? 'failed' : (row.status as RunStatus),
    by: row.by,
    domain: row.domain,
    undoesId: row.undoesId,
    fromLifecycle: row.fromLifecycle,
    toLifecycle: row.toLifecycle,
    error: cutOff ? (row.error ?? CUT_OFF) : row.error,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    log: (row.log ?? {}) as ChurnLog | UnchurnLog,
  }
}

/** Where a client stands with churn, for their row: their churn that hasn't been undone, and an un-churn of it that stopped. */
export type ChurnSummary = {
  churnId: string
  status: Exclude<RunStatus, 'undone'>
  domain: string | null
  at: string
  by: string
  /** Both redirects confirmed. */
  redirected: boolean
  /** One line for the row's tooltip. */
  note: string
  unchurn: { id: string; status: 'running' | 'failed' } | null
}

export function churnSummary(runs: ChurnRunView[]): ChurnSummary | null {
  const churn = [...runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).find((r) => r.kind === 'churn')
  if (!churn || churn.status === 'undone') return null
  const log = churn.log as ChurnLog
  const redirected = (log.forwardsAdded ?? []).length === SITE_HOSTS.length || (log.site?.action === 'add' && log.site.state === 'live')
  const un = runs.filter((r) => r.kind === 'unchurn' && r.undoesId === churn.id && (r.status === 'running' || r.status === 'failed')).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
  const note =
    churn.status === 'running'
      ? 'Churn running…'
      : churn.status === 'failed'
        ? `Churn stopped partway${churn.error ? `: ${churn.error}` : ''}`
        : log.site
          ? `Churned: ${siteLine(log.site)}`
          : churn.status === 'dns_skipped'
            ? (log.domain && log.nameservers ? nsWarning(log.domain, log.nameservers) : log.domainNote) ?? 'Churned; nothing in DNS changed.'
            : `Churned: ${churn.domain} and www redirect to ${REDIRECT_TO}`
  return {
    churnId: churn.id,
    status: churn.status,
    domain: churn.domain,
    at: churn.startedAt,
    by: churn.by,
    redirected,
    note: un ? `${note}. Un-churn ${un.status === 'running' ? 'running…' : 'stopped partway'}` : note,
    unchurn: un ? { id: un.id, status: un.status as 'running' | 'failed' } : null,
  }
}

/** What Un-churn would do now (planned from the domain as it is), for the dialog. */
export type UnchurnPreview = { churnId: string; plan: UnchurnPlan | null; error: string | null }

/** GET /api/clients/:id/churn: what Churn would change, or what Un-churn would put back, and every run so far. */
export type ChurnPreview = {
  client: { id: string; name: string; lifecycle: string; archived: boolean }
  domain: string | null
  domainSource: DomainSource | null
  domainNote: string | null
  /** Their other domains in Genisys OS: left alone. */
  others: string[]
  nameservers: NsCheck | null
  nsWarning: string | null
  /** The site's repo, when the DNS isn't Porkbun's and the 302 would go in the site's code instead. */
  siteRepo: string | null
  /** What a churn would do in DNS (null when DNS isn't changed). */
  plan: ChurnPlan | null
  /** Porkbun's warnings on reading the redirects, word for word. */
  warnings: string[]
  /** Sent back with the confirmation: the server acts only if the domain still looks like this. */
  expect: string
  /** Porkbun couldn't be read: Churn waits until it can. */
  error: string | null
  /** Every Churn and Un-churn for them, newest first. */
  runs: ChurnRunView[]
  /** Their churn not yet undone: Un-churn (or Try again, if it stopped partway) instead of Churn. */
  open: ChurnRunView | null
  unchurn: UnchurnPreview | null
}

export type CheckItem = { ok: boolean; text: string }

/** What a run did and didn't do, item by item, for the dialog. */
export function runChecklist(run: ChurnRunView): CheckItem[] {
  const items: CheckItem[] = []
  if (run.kind === 'churn') {
    const log = run.log as ChurnLog
    const d = log.domain ?? ''
    if (!log.domain) items.push({ ok: true, text: log.domainNote ?? 'No domain: nothing in DNS changed.' })
    else if (log.nameservers && !log.nameservers.ok) {
      items.push({ ok: !!log.site?.inCode, text: nsWarning(d, log.nameservers, log.site?.inCode ? log.site.repo : null) ?? '' })
      if (log.site) items.push({ ok: log.site.state !== 'needs_person', text: siteLine(log.site) })
    }
    else if (log.plan) {
      items.push({ ok: true, text: `Nameservers are Porkbun’s (${log.nameservers?.nameservers.join(', ')})` })
      items.push({ ok: true, text: `Saved ${log.snapshot?.records.length ?? 0} record(s) on ${d} and www before changing anything` })
      for (const r of log.plan.remove) {
        const done = log.removed.some((x) => x.id === r.id)
        items.push({ ok: done, text: `${done ? 'Removed' : 'Not removed'}: ${describeRecord(r)}` })
      }
      for (const f of log.plan.replaceForwards) {
        const done = log.forwardsRemoved.some((x) => x.id === f.id)
        items.push({ ok: done, text: `${done ? 'Took off' : 'Not taken off'}: ${describeForward(f, d)}` })
      }
      for (const host of SITE_HOSTS) {
        const f = (log.forwardsAdded ?? []).find((x) => x.host === host)
        items.push({ ok: !!f, text: f ? `Redirect ${fqdn(d, host)} → ${REDIRECT_TO} (${redirectCode(f.permanent)}, Porkbun id ${f.id || 'none given'})` : `No redirect confirmed for ${fqdn(d, host)}` })
      }
      if (log.plan.keep.length) items.push({ ok: true, text: `Left alone: ${log.plan.keep.map(describeRecord).join('; ')}` })
    }
    const lc = log.lifecycle
    items.push({
      ok: lc?.set ?? false,
      text: !lc?.set
        ? `Status not changed (still ${lifecycleLabel(lc?.from)})`
        : lc.from === lc.to
          ? `Status was already ${lifecycleLabel(lc.to)}`
          : `Status ${lifecycleLabel(lc.from)} → ${lifecycleLabel(lc.to)}`,
    })
    return items
  }
  // An un-churn is planned again on each try, so what earlier tries did comes from the done lists.
  const log = run.log as UnchurnLog
  const d = log.domain ?? ''
  const plan = log.plan
  for (const f of log.forwardsDeleted) items.push({ ok: true, text: `Took off: ${describeForward(f, d)}` })
  for (const f of plan?.deleteForwards ?? []) {
    if (!log.forwardsDeleted.some((x) => x.id === f.id)) items.push({ ok: false, text: `Not taken off: ${describeForward(f, d)}` })
  }
  for (const r of log.cleared) items.push({ ok: true, text: `Cleared (made by the redirect): ${describeRecord(r)}` })
  for (const x of log.restored) items.push({ ok: true, text: `Put back: ${describeRecord(x.from)}${x.id ? ` (new id ${x.id})` : ''}` })
  for (const r of plan?.restore ?? []) {
    if (!log.restored.some((x) => sameRecord(x.from, r))) items.push({ ok: false, text: `Not put back: ${describeRecord(r)}` })
  }
  for (const r of plan?.alreadyThere ?? []) {
    if (!log.restored.some((x) => sameRecord(x.from, r))) items.push({ ok: true, text: `Already there: ${describeRecord(r)}` })
  }
  for (const f of log.forwardsRestored) items.push({ ok: true, text: `Put back: ${describeForward(f, d)}` })
  for (const f of plan?.reAddForwards ?? []) {
    if (!log.forwardsRestored.some((x) => x.id === f.id)) items.push({ ok: false, text: `Not put back: ${describeForward(f, d)}` })
  }
  for (const r of plan?.unknown ?? []) items.push({ ok: false, text: `In the way (not made by the churn): ${describeRecord(r)}` })
  if (log.site) items.push({ ok: log.site.state !== 'needs_person', text: siteLine(log.site) })
  if (plan?.lifecycle) {
    const set = !!log.lifecycle?.set
    items.push({ ok: set, text: set ? `Status ${lifecycleLabel(plan.lifecycle.from)} → ${lifecycleLabel(plan.lifecycle.to)}` : `Status not changed (still ${lifecycleLabel(plan.lifecycle.from)})` })
  } else if (plan?.lifecycleNote) items.push({ ok: true, text: plan.lifecycleNote })
  return items
}
