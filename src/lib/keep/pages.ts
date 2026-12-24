/**
 * Clients' private "keep your site" pages (/keep/<token>): what each shows, the yes or no it takes, and
 * the list staff see. The words and rules are ./plan.ts.
 *
 * Nothing here contacts a client or touches Stripe beyond reading it: staff copy the link, and a yes charges
 * nothing. An answer is kept three ways: on the page's row with the exact words agreed to and what the page
 * showed, in the client's service log (which dispute evidence reads), and as a text to the team.
 */
import { randomBytes } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import { canonicalJson, sha256 } from '@/lib/disputes/plan'
import { writeLedger } from '@/lib/disputes/ledger'
import { hubLink } from '@/lib/hub-alerts'
import { prisma } from '@/lib/prisma'
import { siteHost, siteHref } from '@/lib/site-status'
import { clientSubscriptionsView } from '@/lib/stripe-billing'
import { textTeam } from '@/lib/team-sms'
import { getWinbackWork } from '@/lib/winback/proof'
import { trafficWorthShowing } from '@/lib/winback/plan'
import { firstName } from '../gbp-plan'
import { readProfile } from '../hl/accounts'
import { leadFirstName } from '../hl/lead-plan'
import { onlyLeads, whoReachedOut } from '../hl/real-leads'
import { publicBase } from '../hl/twilio'
import {
  KEEP_INCLUDES,
  agreementText,
  dayOf,
  howTheyCame,
  keepFigures,
  keepTerms,
  keepWork,
  longMoment,
  offerFrom,
  price,
  readName,
  startsLine,
  wantsKeepPage,
  type KeepFigure,
  type KeepOffer,
} from './plan'

const CLIENT = {
  id: true,
  name: true,
  contactName: true,
  siteUrl: true,
  lifecycle: true,
  archivedAt: true,
  hlAccount: { select: { id: true, profile: true, timezone: true } },
  intakes: { orderBy: { receivedAt: 'desc' }, take: 1, select: { fullName: true } },
} as const satisfies Prisma.ClientSelect
type ClientRow = Prisma.ClientGetPayload<{ select: typeof CLIENT }>

/** A client who left keeps no page: the link stops working. */
const gone = (c: { archivedAt: Date | null; lifecycle: string }) => !!c.archivedAt || ['churned', 'denied'].includes(c.lifecycle)
const linkOf = (token: string) => `${publicBase()}/keep/${token}`

/** The latest customers the page names. */
const LISTED = 6

export type KeepShown = {
  business: string
  firstName: string
  site: { href: string; host: string } | null
  figures: KeepFigure[]
  work: string[]
  /** First names only: the link is the only lock on this page. */
  people: { name: string; how: string; on: string }[]
  /** How many more there are than the ones listed. */
  morePeople: number
}

async function shownFor(c: ClientRow): Promise<KeepShown> {
  const profile = readProfile(c.hlAccount?.profile)
  const [work, people] = await Promise.all([getWinbackWork(c.id), c.hlAccount ? whoReachedOut({ accountIds: [c.hlAccount.id] }).then(onlyLeads) : []])
  const on = new Intl.DateTimeFormat('en-US', { timeZone: c.hlAccount?.timezone || 'America/New_York', month: 'short', day: 'numeric' })
  return {
    business: profile.businessName || c.name,
    firstName: firstName(profile.ownerFirstName) || firstName(profile.ownerName) || firstName(c.contactName) || firstName(c.intakes[0]?.fullName),
    site: c.siteUrl?.trim() ? { href: siteHref(c.siteUrl.trim()), host: siteHost(c.siteUrl) } : null,
    figures: keepFigures(work, people.length, trafficWorthShowing(work)),
    work: keepWork(work),
    morePeople: Math.max(0, people.length - LISTED),
    people: people.slice(0, LISTED).map((p) => ({ name: leadFirstName(p), how: howTheyCame(p.source), on: on.format(p.createdAt) })),
  }
}

export type PublicKeep = {
  shown: KeepShown
  price: string
  starts: string
  includes: readonly string[]
  terms: string[]
  /** Which words they're looking at: an answer to older ones is turned back so they can read the new ones. */
  termsId: string
  answer: { yes: boolean; name: string | null; at: string; terms: string | null } | null
}

const termsId = (o: KeepOffer, today: string) => sha256(agreementText(o, today)).slice(0, 24)

async function findPage(token: string) {
  if (!/^[\w-]{16,64}$/.test(token)) return null
  const page = await prisma.keepPage.findUnique({ where: { token }, include: { client: { select: CLIENT } } })
  return page && !gone(page.client) ? page : null
}

/** What the client's link opens, or null when there's no such page. */
export async function publicKeep(token: string): Promise<PublicKeep | null> {
  const page = await findPage(token)
  if (!page) return null
  const shown = await shownFor(page.client)
  const offer: KeepOffer = { business: shown.business, amountCents: page.amountCents, startsOn: page.startsOn }
  const today = dayOf(new Date())
  return {
    shown,
    price: price(page.amountCents),
    starts: startsLine(offer, today),
    includes: KEEP_INCLUDES,
    terms: keepTerms(offer, today),
    termsId: termsId(offer, today),
    answer: page.answer && page.answeredAt ? { yes: page.answer === 'yes', name: page.answerName, at: longMoment(page.answeredAt), terms: page.answerTerms } : null,
  }
}

/** They opened it. Called by the page itself, so link previews and mail scanners don't count. */
export async function noteOpened(token: string): Promise<void> {
  const page = await findPage(token)
  if (!page) return
  const now = new Date()
  await prisma.keepPage.update({ where: { id: page.id }, data: { opens: { increment: 1 }, lastOpenedAt: now, ...(page.firstOpenedAt ? {} : { firstOpenedAt: now }) } })
}

export type KeepAnswerResult = { ok: true; tell: () => Promise<void> } | { ok: false; status: number; error: string }
const refuse = (status: number, error: string): KeepAnswerResult => ({ ok: false, status, error })

/** Saves their yes or no. `tell` texts the team; the caller runs it after answering. */
export async function answerKeep(token: string, o: { yes: boolean; name: unknown; agreed: boolean; termsId: unknown; note: unknown; ip: string | null; userAgent: string | null }): Promise<KeepAnswerResult> {
  const page = await findPage(token)
  if (!page) return refuse(404, 'This link is no longer valid.')
  if (page.answer === 'yes') return refuse(409, 'You already said yes. Reload the page to see it.')
  const now = new Date()
  const shown = await shownFor(page.client)
  const offer: KeepOffer = { business: shown.business, amountCents: page.amountCents, startsOn: page.startsOn }
  const terms = agreementText(offer, dayOf(now))
  const name = readName(o.name)
  if (o.yes) {
    if (!name) return refuse(400, 'Type your full name first.')
    if (!o.agreed) return refuse(400, 'Tick the box to say you agree.')
    if (o.termsId !== termsId(offer, dayOf(now))) return refuse(409, 'The details on this page have changed since you opened it. Reload it and have another look.')
  }
  const note = !o.yes && typeof o.note === 'string' ? o.note.trim().slice(0, 1000) || null : null
  const data = {
    answer: o.yes ? 'yes' : 'no',
    answeredAt: now,
    answerName: o.yes ? name : null,
    answerNote: note,
    answerIp: o.ip,
    answerUserAgent: o.userAgent?.slice(0, 500) ?? null,
    answerTerms: o.yes ? terms : null,
  }
  const answerHash = sha256(canonicalJson({ ...data, answeredAt: now.toISOString(), clientId: page.clientId, pageId: page.id }))
  // Only one answer wins when the button is pressed twice; a yes is never overwritten.
  const saved = await prisma.keepPage.updateMany({
    where: { id: page.id, OR: [{ answer: null }, { answer: o.yes ? 'no' : '' }] },
    data: { ...data, answerHash, answerShown: { ...shown, price: price(page.amountCents), startsOn: page.startsOn } },
  })
  if (!saved.count) return refuse(409, 'Your answer is already saved. Reload the page to see it.')
  await writeLedger([
    {
      clientId: page.clientId,
      kind: o.yes ? 'acknowledgement' : 'notice',
      title: o.yes ? `Agreed on their private page to keep the service at ${price(page.amountCents)} a month` : 'Said on their private page that they don’t want to keep the service',
      detail: o.yes ? `Typed name ${name}, ticked “I agree” and pressed the button. ${terms.replace(/\n+/g, ' ')} (record ${answerHash})` : note,
      occurredAt: now,
      source: 'keep_page',
      sourceId: `${page.id}:${now.getTime()}`,
    },
  ])
  const message = o.yes
    ? `${shown.business} said YES to keeping their site at ${price(page.amountCents)}/month (${name}). Nothing was charged: they still need a link to pay. ${hubLink('/clients')}`
    : `${shown.business} said they don’t want to keep their site.${note ? ` They wrote: “${note.slice(0, 200)}”` : ''} ${hubLink('/clients')}`
  return { ok: true, tell: () => textTeam(message, 'Keep page').then(() => undefined) }
}

// --- Staff ---------------------------------------------------------------------

export type KeepRow = {
  clientId: string
  client: string
  url: string
  amountCents: number
  startsOn: string | null
  opens: number
  lastOpenedAt: string | null
  answer: string | null
  answeredAt: string | null
  answerName: string | null
  answerNote: string | null
  /** The client left, so the link no longer opens. */
  closed: boolean
}
export type KeepList = { pages: KeepRow[]; missing: { id: string; name: string }[] }

const CLIENT_LIST = { id: true, name: true, siteUrl: true, lifecycle: true, archivedAt: true, keepPage: { select: { id: true } } } as const satisfies Prisma.ClientSelect

async function whoNeedsOne() {
  const [clients, billing] = await Promise.all([prisma.client.findMany({ where: { keepPage: null, siteUrl: { not: null } }, select: CLIENT_LIST, orderBy: { name: 'asc' } }), clientSubscriptionsView()])
  return clients
    .map((c) => ({ ...c, billing: billing.byClient[c.id] ?? null }))
    .filter((c) => wantsKeepPage({ siteUrl: c.siteUrl, archived: !!c.archivedAt, lifecycle: c.lifecycle, billing: c.billing?.state ?? null }))
}

export async function keepList(): Promise<KeepList> {
  const [pages, missing] = await Promise.all([
    prisma.keepPage.findMany({ include: { client: { select: { name: true, archivedAt: true, lifecycle: true } } }, orderBy: [{ answeredAt: { sort: 'desc', nulls: 'last' } }, { lastOpenedAt: { sort: 'desc', nulls: 'last' } }, { client: { name: 'asc' } }] }),
    whoNeedsOne(),
  ])
  return {
    pages: pages.map((p) => ({
      clientId: p.clientId,
      client: p.client.name,
      url: linkOf(p.token),
      amountCents: p.amountCents,
      startsOn: p.startsOn,
      opens: p.opens,
      lastOpenedAt: p.lastOpenedAt?.toISOString() ?? null,
      answer: p.answer,
      answeredAt: p.answeredAt?.toISOString() ?? null,
      answerName: p.answerName,
      answerNote: p.answerNote,
      closed: gone(p.client),
    })),
    missing: missing.map((c) => ({ id: c.id, name: c.name })),
  }
}

const newPage = (clientId: string, billing: { subscription: Parameters<typeof offerFrom>[0] } | null, by: string | null) => ({ clientId, token: randomBytes(18).toString('base64url'), createdBy: by, ...offerFrom(billing?.subscription ?? null) })

/** One client's page, made if it isn't there yet. */
export async function makeKeepPage(clientId: string, by: string | null): Promise<string | null> {
  const c = await prisma.client.findUnique({ where: { id: clientId }, select: CLIENT_LIST })
  if (!c) return 'No such client.'
  if (gone(c)) return 'This client has left, so there’s nothing to keep.'
  if (!c.siteUrl?.trim()) return 'Their site isn’t live yet. Add the site link once it is.'
  if (!c.keepPage) await prisma.keepPage.createMany({ data: [newPage(c.id, (await clientSubscriptionsView()).byClient[c.id] ?? null, by)], skipDuplicates: true })
  return null
}

/** A page for every client who should have one. */
export async function makeMissingKeepPages(by: string | null): Promise<number> {
  const rows = (await whoNeedsOne()).map((c) => newPage(c.id, c.billing, by))
  return rows.length ? (await prisma.keepPage.createMany({ data: rows, skipDuplicates: true })).count : 0
}

/** The price or the free-until day, until they've said yes to them. */
export async function changeKeepPage(clientId: string, o: { amountCents?: number; startsOn?: string | null }): Promise<string | null> {
  const saved = await prisma.keepPage.updateMany({ where: { clientId, OR: [{ answer: null }, { answer: 'no' }] }, data: o })
  return saved.count ? null : 'They’ve already said yes, so these details stay as they agreed to them.'
}
