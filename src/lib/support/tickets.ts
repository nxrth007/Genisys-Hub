/**
 * Support tickets, kept (SupportTicket, SupportMessage, SupportPhoto). A client opens and answers them from
 * Support in Genisys OS, and only ever reaches their own sub-account's: every client read and write here
 * names the accountId the route checked. Genisys answers on the Hub's Tickets page (/tickets). Private notes
 * never leave the staff functions. ./plan.ts has the rules, ./notify.ts tells people.
 */
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import type { KeepablePhoto } from '@/lib/hl/form-photos'
import { readProfile } from '@/lib/hl/accounts'
import { HlInputError } from '@/lib/hl/http'
import { boardCard, boardCardOf, moreForBoard, type BoardCard } from './changes-board'
import { recipientFor, tellClient, tellTeam, type Recipient } from './notify'
import {
  afterClientMessage,
  afterMove,
  afterTeamReply,
  byWait,
  isCategory,
  isStatus,
  isWaiting,
  MAX_MESSAGES_A_DAY,
  MAX_TICKETS_A_DAY,
  snippet,
  type Category,
  type Standing,
  type Status,
  type TeamMove,
} from './plan'

const DAY_MS = 86_400_000
const standing = (t: { status: string; waitingSince: Date | null; doneAt: Date | null }): Standing => ({ status: isStatus(t.status) ? t.status : 'new', waitingSince: t.waitingSince, doneAt: t.doneAt })
const category = (v: string): Category => (isCategory(v) ? v : 'other')
/** The same press of Send arriving twice at once: the second one's key is taken. */
const sentTwice = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'

/** Who is writing: a sub-account login, or Genisys (`staff`) from the Hub or a client's own Support page. */
export type Writer = { email: string; name: string | null; staff: boolean }
type Words = { body: string; photos: KeepablePhoto[]; requestKey: string | null }

const photoIds = { orderBy: { position: 'asc' as const }, select: { id: true } }
const messageData = (by: Writer, side: 'client' | 'team' | 'note', w: Words) => ({
  side,
  body: w.body,
  authorEmail: by.email,
  authorName: by.name,
  requestKey: w.requestKey,
  ...(w.photos.length ? { photos: { create: w.photos } } : {}),
})

// ---------------------------------------------------------------------------
// The client's side (Genisys OS)
// ---------------------------------------------------------------------------

export type ClientTicketRow = { number: number; category: Category; status: Status; snippet: string; createdAt: string; updatedAt: string; unread: boolean }
export type ClientMessage = { id: string; mine: boolean; author: string; body: string; photos: string[]; at: string }
export type ClientTicket = ClientTicketRow & { messages: ClientMessage[] }

/** A note is never in any of these. */
const SHOWN = { side: { not: 'note' } } satisfies Prisma.SupportMessageWhereInput
const firstName = (s: string | null) => (s ?? '').trim().split(/\s+/)[0] || null

type ClientRow = { number: number; category: string; status: string; createdAt: Date; lastTeamAt: Date | null; clientReadAt: Date | null; messages: { body: string; createdAt: Date }[] }
const clientRow = (t: ClientRow): ClientTicketRow => ({
  number: t.number,
  category: category(t.category),
  status: isStatus(t.status) ? t.status : 'new',
  snippet: snippet(t.messages[0]?.body ?? ''),
  createdAt: t.createdAt.toISOString(),
  updatedAt: (t.messages.at(-1)?.createdAt ?? t.createdAt).toISOString(),
  unread: !!t.lastTeamAt && (!t.clientReadAt || t.clientReadAt < t.lastTeamAt),
})

export async function clientTickets(accountId: string): Promise<ClientTicketRow[]> {
  const rows = await prisma.supportTicket.findMany({
    where: { accountId },
    orderBy: { createdAt: 'desc' },
    take: 200,
    include: { messages: { where: SHOWN, orderBy: { createdAt: 'asc' }, select: { body: true, createdAt: true } } },
  })
  return rows.map(clientRow).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

/** One ticket as its client sees it; `read` when a login of theirs opened it (Genisys looking isn't them reading). */
export async function clientTicket(accountId: string, number: number, o: { read: boolean }): Promise<ClientTicket | null> {
  const t = await prisma.supportTicket.findFirst({
    where: { accountId, number },
    include: { messages: { where: SHOWN, orderBy: { createdAt: 'asc' }, include: { photos: photoIds } } },
  })
  if (!t) return null
  const row = clientRow(t)
  if (o.read && row.unread) await prisma.supportTicket.update({ where: { id: t.id }, data: { clientReadAt: new Date() } })
  return {
    ...row,
    messages: t.messages.map((m) => ({
      id: m.id,
      mine: m.side === 'client',
      author: m.side === 'client' ? (m.authorName ?? m.authorEmail) : `${firstName(m.authorName) ?? 'The team'} at Genisys`,
      body: m.body,
      photos: m.photos.map((p) => p.id),
      at: m.createdAt.toISOString(),
    })),
  }
}

/** Tickets with an answer no login has opened, per sub-account (the menu's count). */
export async function unreadSupport(accountIds: string[]): Promise<Map<string, number>> {
  if (!accountIds.length) return new Map()
  const rows = await prisma.supportTicket.groupBy({
    by: ['accountId'],
    where: { accountId: { in: accountIds }, lastTeamAt: { not: null }, OR: [{ clientReadAt: null }, { clientReadAt: { lt: prisma.supportTicket.fields.lastTeamAt } }] },
    _count: { _all: true },
  })
  return new Map(rows.map((r) => [r.accountId ?? '', r._count._all]))
}

/** The ticket a press of Send already made, when it's sent again. */
async function already(accountId: string, key: string | null): Promise<number | null> {
  if (!key) return null
  const m = await prisma.supportMessage.findUnique({ where: { requestKey: key }, select: { ticket: { select: { accountId: true, number: true } } } })
  return m?.ticket.accountId === accountId ? m.ticket.number : null
}

async function underTheLimit(accountId: string, by: Writer, what: 'ticket' | 'message') {
  if (by.staff) return
  const since = new Date(Date.now() - DAY_MS)
  const tooMany =
    what === 'ticket'
      ? (await prisma.supportTicket.count({ where: { accountId, createdAt: { gte: since } } })) >= MAX_TICKETS_A_DAY
      : (await prisma.supportMessage.count({ where: { ticket: { accountId }, side: 'client', createdAt: { gte: since } } })) >= MAX_MESSAGES_A_DAY
  if (tooMany) throw new HlInputError('You’ve sent a lot today. Please add to a ticket you already have, or email alex@leadgenisys.com.')
}

/** A new ticket: kept first, then on the Changes Board when it's about the website, and Alex and Ethan are texted. */
export async function openTicket(accountId: string, by: Writer, o: Words & { category: Category }): Promise<number> {
  const twin = await already(accountId, o.requestKey)
  if (twin) return twin
  await underTheLimit(accountId, by, 'ticket')
  const account = await prisma.hlAccount.findUnique({ where: { id: accountId }, select: { name: true, profile: true, clientId: true, client: { select: { name: true } } } })
  if (!account) throw new HlInputError('Sub-account not found')
  const now = new Date()
  let made
  try {
    made = await prisma.supportTicket.create({
      data: {
        accountId,
        clientId: account.clientId,
        business: readProfile(account.profile).businessName || account.client?.name || account.name,
        category: o.category,
        status: 'new',
        waitingSince: now,
        openedByEmail: by.email,
        openedByName: by.name,
        byStaff: by.staff,
        // They just wrote it: nothing on it is unread.
        clientReadAt: by.staff ? null : now,
        messages: { create: messageData(by, 'client', o) },
      },
      select: { id: true, number: true },
    })
  } catch (err) {
    const first = sentTwice(err) ? await already(accountId, o.requestKey) : null
    if (first) return first
    throw err
  }
  // The ticket is kept whatever happens next: a text or a card that fails is logged, never an error to the client.
  if (o.category === 'site') await boardCard(made.id).catch((err) => console.error(`[support] #${made.number}: no Changes Board card:`, err))
  void tellTeam(made.id).catch((err) => console.error(`[support] #${made.number}: team text failed:`, err))
  return made.number
}

/** Their reply. A finished ticket opens again. */
export async function clientReply(accountId: string, number: number, by: Writer, w: Words): Promise<boolean> {
  const t = await prisma.supportTicket.findFirst({ where: { accountId, number } })
  if (!t) return false
  if (await already(accountId, w.requestKey)) return true
  await underTheLimit(accountId, by, 'message')
  const now = new Date()
  let message
  try {
    ;[message] = await prisma.$transaction([
      prisma.supportMessage.create({ data: { ticketId: t.id, ...messageData(by, 'client', w) }, select: { id: true } }),
      prisma.supportTicket.update({ where: { id: t.id }, data: { ...afterClientMessage(standing(t), now), clientReadAt: now } }),
    ])
  } catch (err) {
    if (sentTwice(err)) return true
    throw err
  }
  if (t.siteChangeId) await moreForBoard(t.id, message.id).catch((err) => console.error(`[support] #${number}: the Changes Board card wasn’t updated:`, err))
  return true
}

/** A photo on a ticket of theirs; never one on a private note. */
export const clientPhoto = (accountId: string, photoId: string) =>
  prisma.supportPhoto.findFirst({ where: { id: photoId, message: { ...SHOWN, ticket: { accountId } } }, select: { mimeType: true, sizeBytes: true, content: true } })

// ---------------------------------------------------------------------------
// Genisys's side (the Hub's Tickets page)
// ---------------------------------------------------------------------------

export type TeamTicketRow = {
  number: number
  business: string
  clientId: string | null
  category: Category
  status: Status
  waitingSince: string | null
  updatedAt: string
  createdAt: string
  openedBy: string
  assignedTo: string | null
  snippet: string
  /** What it's been since: their last words, when they wrote more after the first message. */
  latest: string | null
  replies: number
}
export type TeamPerson = { email: string; name: string }
export type TeamList = { tickets: TeamTicketRow[]; waiting: number; people: TeamPerson[] }

export type TeamMessage = { id: string; side: 'client' | 'team' | 'note'; author: string; body: string; photos: string[]; at: string; emailState: string | null; textState: string | null }
export type TeamTicket = TeamTicketRow & {
  accountId: string | null
  accountOpen: boolean
  siteUrl: string | null
  messages: TeamMessage[]
  /** Who a reply goes to, and where. */
  to: Recipient
  card: BoardCard | null
  others: { number: number; category: Category; status: Status; snippet: string }[]
  people: TeamPerson[]
}

const DONE_SHOWN_DAYS = 90
const ROW = {
  messages: { where: SHOWN, orderBy: { createdAt: 'asc' }, select: { side: true, body: true, createdAt: true } },
} satisfies Prisma.SupportTicketInclude
type TeamRowIn = Prisma.SupportTicketGetPayload<{ include: typeof ROW }>

function teamRow(t: TeamRowIn): TeamTicketRow {
  const theirs = t.messages.filter((m) => m.side === 'client')
  const last = theirs.length > 1 ? theirs.at(-1)! : null
  return {
    number: t.number,
    business: t.business,
    clientId: t.clientId,
    category: category(t.category),
    status: isStatus(t.status) ? t.status : 'new',
    waitingSince: t.waitingSince?.toISOString() ?? null,
    updatedAt: (t.messages.at(-1)?.createdAt ?? t.createdAt).toISOString(),
    createdAt: t.createdAt.toISOString(),
    openedBy: t.openedByName ?? t.openedByEmail,
    assignedTo: t.assignedTo,
    snippet: snippet(t.messages[0]?.body ?? ''),
    latest: last ? snippet(last.body) || 'Sent photos' : null,
    replies: t.messages.length - 1,
  }
}

/** Everyone who can take a ticket: the Hub's staff. */
async function people(): Promise<TeamPerson[]> {
  const rows = await prisma.user.findMany({ where: { role: { in: ['admin', 'member'] } }, select: { email: true, name: true }, orderBy: { name: 'asc' } })
  return rows.filter((u) => u.email).map((u) => ({ email: u.email!.toLowerCase(), name: u.name ?? u.email! }))
}

export async function teamTickets(): Promise<TeamList> {
  const [rows, who] = await Promise.all([
    prisma.supportTicket.findMany({
      where: { OR: [{ status: { not: 'done' } }, { updatedAt: { gte: new Date(Date.now() - DONE_SHOWN_DAYS * DAY_MS) } }] },
      include: ROW,
      orderBy: { createdAt: 'desc' },
      take: 500,
    }),
    people(),
  ])
  const tickets = byWait(rows.map(teamRow))
  return { tickets, waiting: tickets.filter(isWaiting).length, people: who }
}

/** Waiting for an answer from us: the count in the Hub's menu. */
export const waitingCount = () => prisma.supportTicket.count({ where: { status: { not: 'done' }, waitingSince: { not: null } } })

export async function teamTicket(number: number): Promise<TeamTicket | null> {
  const t = await prisma.supportTicket.findUnique({
    where: { number },
    include: { messages: { orderBy: { createdAt: 'asc' }, include: { photos: photoIds } }, client: { select: { siteUrl: true } }, account: { select: { archivedAt: true } } },
  })
  if (!t) return null
  const same: Prisma.SupportTicketWhereInput[] = [...(t.accountId ? [{ accountId: t.accountId }] : []), ...(t.clientId ? [{ clientId: t.clientId }] : [])]
  const [to, card, others, who] = await Promise.all([
    recipientFor(t),
    boardCardOf(t.siteChangeId),
    same.length ? prisma.supportTicket.findMany({ where: { id: { not: t.id }, OR: same }, include: ROW, orderBy: { createdAt: 'desc' }, take: 10 }) : [],
    people(),
  ])
  return {
    ...teamRow({ ...t, messages: t.messages.filter((m) => m.side !== 'note') }),
    accountId: t.accountId,
    accountOpen: !!t.account && !t.account.archivedAt,
    siteUrl: t.client?.siteUrl ?? null,
    messages: t.messages.map((m) => ({
      id: m.id,
      side: m.side === 'team' || m.side === 'note' ? m.side : 'client',
      author: m.authorName ?? m.authorEmail,
      body: m.body,
      photos: m.photos.map((p) => p.id),
      at: m.createdAt.toISOString(),
      emailState: m.emailState,
      textState: m.textState,
    })),
    to,
    card,
    others: others.map(teamRow).map((o) => ({ number: o.number, category: o.category, status: o.status, snippet: o.snippet })),
    people: who,
  }
}

/** Our answer: kept, the ticket left as `move`, then emailed and texted to them unless told not to. */
export async function teamReply(number: number, by: Writer, w: Words & { move: TeamMove; notify: boolean }): Promise<boolean> {
  const t = await prisma.supportTicket.findUnique({ where: { number } })
  if (!t) return false
  if (w.requestKey && (await prisma.supportMessage.findUnique({ where: { requestKey: w.requestKey }, select: { id: true } }))) return true
  const now = new Date()
  let message
  try {
    ;[message] = await prisma.$transaction([
      prisma.supportMessage.create({ data: { ticketId: t.id, ...messageData(by, 'team', w) }, select: { id: true } }),
      // Whoever answers first is handling it, until someone says otherwise.
      prisma.supportTicket.update({ where: { id: t.id }, data: { ...afterTeamReply(w.move, now), lastTeamAt: now, ...(t.assignedTo ? {} : { assignedTo: by.email }) } }),
    ])
  } catch (err) {
    if (sentTwice(err)) return true
    throw err
  }
  if (w.notify) await tellClient(message.id, now)
  return true
}

/** A note only Genisys sees. It changes nothing else about the ticket. */
export async function teamNote(number: number, by: Writer, w: Words): Promise<boolean> {
  const t = await prisma.supportTicket.findUnique({ where: { number }, select: { id: true } })
  if (!t) return false
  try {
    await prisma.supportMessage.create({ data: { ticketId: t.id, ...messageData(by, 'note', w) } })
  } catch (err) {
    if (!sentTwice(err)) throw err
  }
  return true
}

/** Moved, handed to someone, or filed under another category, without a word to the client. */
export async function editTicket(number: number, patch: { move?: TeamMove; assignedTo?: string | null; category?: Category }): Promise<boolean> {
  const t = await prisma.supportTicket.findUnique({ where: { number } })
  if (!t) return false
  if (patch.assignedTo && !(await people()).some((p) => p.email === patch.assignedTo)) throw new HlInputError('That person isn’t on the Hub’s staff.')
  await prisma.supportTicket.update({
    where: { id: t.id },
    data: {
      ...(patch.move ? afterMove(standing(t), patch.move, new Date()) : {}),
      ...(patch.assignedTo !== undefined ? { assignedTo: patch.assignedTo } : {}),
      ...(patch.category ? { category: patch.category } : {}),
    },
  })
  if (patch.category === 'site' && !t.siteChangeId) await boardCard(t.id)
  return true
}

/** Another card on the Changes Board, from their latest message: they asked for more after the first was made. */
export async function anotherCard(number: number): Promise<boolean> {
  const t = await prisma.supportTicket.findUnique({ where: { number }, select: { id: true, messages: { where: { side: 'client' }, orderBy: { createdAt: 'desc' }, take: 1, select: { id: true } } } })
  if (!t?.messages[0]) return false
  await boardCard(t.id, t.messages[0].id)
  return true
}

export const teamPhoto = (photoId: string) => prisma.supportPhoto.findUnique({ where: { id: photoId }, select: { mimeType: true, sizeBytes: true, content: true } })
