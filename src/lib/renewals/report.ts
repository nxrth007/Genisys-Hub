/**
 * What we've done for one client, gathered for their invoice (src/lib/renewals/plan.ts has the rules): the SEO work
 * log, Google's stored numbers, their articles as they are on the live site now, and customers who really reached
 * out. Reads only; the one thing it asks the internet is the client's own site.
 */
import { prisma } from '@/lib/prisma'
import { seoRowsNow } from '@/lib/disputes/seo-work'
import { storedSiteDetail } from '@/lib/seo/portfolio'
import { personName, siteHost, siteHref } from '@/lib/site-status'
import { firstName } from '../gbp-plan'
import { readProfile } from '../hl/accounts'
import { clientReportView } from '../hl/client-report'
import { leadFirstName } from '../hl/lead-plan'
import { prettyPhone } from '../hl/number-plan'
import { onlyLeads, whoReachedOut } from '../hl/real-leads'
import { howTheyCame } from '../keep/plan'
import { workFromLog } from '../winback/plan'
import { articleLinks, businessName, gamePlan, googleNumbers, goodSearches, headline, topSearches, workLines, type LogRow, type OsFacts, type Report } from './plan'

const DAY = 86_400_000
/** Google's numbers older than this aren't "the last 4 weeks" any more. */
const SEARCH_FRESH = 10 * DAY
const INDEX_FRESH = 21 * DAY
const LATEST = 5
const MAX_ARTICLES = 40

async function page(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; GenisysHub/1.0)' }, cache: 'no-store', redirect: 'follow', signal: AbortSignal.timeout(12_000) })
    return res.ok ? await res.text() : null
  } catch {
    return null
  }
}

/** The articles that open right now, with their own headlines. One that doesn't open isn't claimed. */
async function liveArticles(links: { url: string; on: string }[], host: string): Promise<Report['articles']> {
  const own = links.filter((l) => siteHost(l.url) === host).slice(0, MAX_ARTICLES)
  const out: Report['articles'] = []
  for (let i = 0; i < own.length; i += 6) {
    const got = await Promise.all(own.slice(i, i + 6).map(async (l) => ({ ...l, title: headline((await page(l.url)) ?? '') })))
    for (const a of got) if (a.title && !out.some((x) => x.title === a.title)) out.push({ title: a.title, url: a.url, on: a.on })
  }
  return out
}

/** The parts of their Genisys OS that really work today, or null when they have none (or it can't be read). */
async function osFacts(clientId: string): Promise<OsFacts | null> {
  const a = await prisma.hlAccount.findFirst({ where: { clientId, archivedAt: null }, select: { numbers: { where: { status: 'active', kind: 'toll_free' }, orderBy: { createdAt: 'asc' }, take: 1, select: { number: true, forwardTo: true, verificationStatus: true } }, workflows: { where: { deletedAt: null, status: 'published' }, select: { template: true } } } })
  if (!a) return null
  const view = await clientReportView(clientId).catch(() => null)
  const line = a.numbers[0]
  const texting = line?.verificationStatus === 'approved'
  const on = (t: string) => a.workflows.some((w) => w.template === t)
  return {
    number: line?.forwardTo ? prettyPhone(line.number) : null,
    missed: texting && !!line.forwardTo && on('missed_call'),
    replies: texting && on('quote_form') && on('chat_widget') && !!view?.items.find((i) => i.key === 'form')?.done,
    waiting: !!line && ['pending', 'in_review'].includes(line.verificationStatus),
    login: !!view?.logins.length,
  }
}

/** The report, or why there can't be one. */
export async function buildReport(clientId: string, now: number = Date.now()): Promise<{ ok: true; report: Report; siteId: string | null; googleAt: string | null } | { ok: false; why: string }> {
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: { name: true, contactName: true, siteUrl: true, hlAccount: { select: { id: true, profile: true, timezone: true } }, intakes: { orderBy: { receivedAt: 'desc' }, take: 1, select: { fullName: true } } },
  })
  if (!c?.siteUrl?.trim()) return { ok: false, why: 'Their site isn’t live yet' }
  const href = siteHref(c.siteUrl.trim())
  const host = siteHost(c.siteUrl)
  if (!(await page(href))) return { ok: false, why: `${host} didn’t open` }

  const [site, rows, people] = await Promise.all([
    prisma.seoSite.findFirst({ where: { clientId, archivedAt: null }, select: { id: true } }),
    prisma.serviceLedgerEntry.findMany({ where: { clientId, kind: 'seo' }, orderBy: { occurredAt: 'desc' }, select: { kind: true, title: true, detail: true, occurredAt: true } }).then((r) => seoRowsNow(clientId, r)),
    c.hlAccount ? whoReachedOut({ accountIds: [c.hlAccount.id] }).then(onlyLeads) : [],
  ])
  const log: LogRow[] = rows.map((r) => ({ title: r.title, detail: r.detail, occurredAt: r.occurredAt.toISOString() }))
  const [stored, articles] = await Promise.all([site ? storedSiteDetail(site.id) : { search: null, index: null }, liveArticles(articleLinks(log), host)])
  const search = stored.search && now - Date.parse(stored.search.range.end) < SEARCH_FRESH ? stored.search : null
  const index = stored.index && now - Date.parse(stored.index.checkedAt) < INDEX_FRESH ? stored.index : null
  const facts = workFromLog(rows)
  const os = await osFacts(clientId).catch(() => null)
  const all = goodSearches(search?.pairs ?? [])
  const profile = readProfile(c.hlAccount?.profile)
  const on = new Intl.DateTimeFormat('en-US', { timeZone: c.hlAccount?.timezone || 'America/New_York', month: 'short', day: 'numeric' })
  const base = {
    searches: topSearches(all),
    // A count from before the articles went up would undercount: then the page count stays out.
    pages: { total: Math.max(stored.index?.total ?? 0, facts.sitePages) > articles.length ? Math.max(stored.index?.total ?? 0, facts.sitePages) : 0, indexed: index && index.total >= facts.sitePages ? index.indexed : null },
    gbpLinked: facts.gbpLinked,
  }
  return {
    ok: true,
    siteId: site?.id ?? null,
    googleAt: stored.search?.checkedAt ?? null,
    report: {
      v: 1,
      business: businessName([profile.businessName, c.name, personName(c.contactName)], host),
      firstName: firstName(profile.ownerFirstName) || firstName(profile.ownerName) || firstName(c.contactName) || firstName(c.intakes[0]?.fullName),
      site: { href, host },
      google: googleNumbers(search),
      ...base,
      articles,
      work: workLines(log),
      customers: { count: people.length, latest: people.slice(0, LATEST).map((p) => ({ name: leadFirstName(p), how: howTheyCame(p.source), on: on.format(p.createdAt) })) },
      next: gamePlan(base, all),
      os,
    },
  }
}
