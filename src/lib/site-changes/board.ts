import { randomUUID } from 'node:crypto'
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { readMailAttachment } from '@/lib/gmail'
import { lastScan, scanRunning } from './scan'
import {
  checkManual,
  checkPatch,
  gmailThreadUrl,
  isParkReason,
  isStatus,
  KINDS,
  readHistory,
  type Attachment,
  type ChangeKind,
  type HistoryEntry,
  type ParkReason,
  type ScanSummary,
  type TicketStatus,
} from './plan'
import { implementView, type ImplementView } from './implement-plan'

/** Sites → Changes Board: what the board shows, and the edits it makes (./plan.ts has the rules). */

const MAILBOX = 'alex@leadgenisys.com'
/** Done and parked tickets stay on the board this long after their last change. */
const CLOSED_DAYS = 45

export type TicketClient = { id: string; name: string; color: string; siteUrl: string | null }

export type TicketView = {
  id: string
  number: number
  status: TicketStatus
  parkReason: ParkReason | null
  summary: string
  details: string
  page: string | null
  kind: ChangeKind | null
  quote: string | null
  original: string | null
  source: 'email' | 'text' | 'support' | 'manual'
  /** Gmail's thread, for an email. */
  threadUrl: string | null
  /** The support ticket it came from (src/lib/support), to answer the client on. */
  supportTicket: number | null
  fromLabel: string | null
  receivedAt: string
  attachments: { name: string; mime: string; href: string; image: boolean }[]
  confidence: number | null
  caution: string | null
  client: TicketClient | null
  /** The scan's guess at whose it is, when the sender matched nobody. */
  guess: { id: string; name: string } | null
  createdBy: string
  history: HistoryEntry[]
  /** Phase 2: the instruction for Lovable, what Lovable and GitHub said, the publish. */
  implement: ImplementView | null
  updatedAt: string
}

export type BoardData = {
  tickets: TicketView[]
  clients: { id: string; name: string }[]
  lastScan: ScanSummary | null
  running: { since: string; by: string } | null
}

const readAttachments = (raw: unknown): Attachment[] => (Array.isArray(raw) ? raw.filter((a): a is Attachment => !!a && typeof a === 'object' && typeof (a as Attachment).name === 'string') : [])

type Row = Awaited<ReturnType<typeof ticketRows>>[number]

function ticketRows(where: Prisma.SiteChangeTicketWhereInput) {
  return prisma.siteChangeTicket.findMany({
    where,
    include: { client: { select: { id: true, name: true, color: true, siteUrl: true } } },
    orderBy: [{ receivedAt: 'desc' }, { number: 'desc' }],
    take: 500,
  })
}

function view(t: Row, names: Map<string, string>): TicketView {
  const kind = (KINDS as readonly string[]).includes(t.kind ?? '') ? (t.kind as ChangeKind) : null
  return {
    id: t.id,
    number: t.number,
    status: isStatus(t.status) ? t.status : 'new',
    parkReason: isParkReason(t.parkReason) ? t.parkReason : null,
    summary: t.summary,
    details: t.details,
    page: t.page,
    kind,
    quote: t.quote,
    original: t.original,
    source: t.source === 'email' || t.source === 'text' || t.source === 'support' ? t.source : 'manual',
    threadUrl: t.source === 'email' && t.threadRef ? gmailThreadUrl(t.threadRef, MAILBOX) : null,
    supportTicket: t.source === 'support' && /^\d+$/.test(t.threadRef ?? '') ? Number(t.threadRef) : null,
    fromLabel: t.fromLabel,
    receivedAt: t.receivedAt.toISOString(),
    attachments: readAttachments(t.attachments).map((a, i) => ({
      name: a.name,
      mime: a.mime,
      href: `/api/sites/changes/${t.id}/attachment/${i}`,
      image: a.mime.startsWith('image/'),
    })),
    confidence: t.confidence,
    caution: t.caution,
    client: t.client,
    guess: !t.clientId && t.clientGuess && names.has(t.clientGuess) ? { id: t.clientGuess, name: names.get(t.clientGuess)! } : null,
    createdBy: t.createdBy,
    history: readHistory(t.history),
    implement: implementView(t.implement),
    updatedAt: t.updatedAt.toISOString(),
  }
}

/** The clients on the Sites page, for the pickers. */
async function siteClients(): Promise<{ id: string; name: string }[]> {
  return prisma.client.findMany({
    where: { archivedAt: null, hlAccount: { is: { archivedAt: null } } },
    select: { id: true, name: true },
    orderBy: { name: 'asc' },
  })
}

/** The whole board, or one client's tickets (their Sites folder). */
export async function board(o: { clientId?: string | null } = {}): Promise<BoardData> {
  const since = new Date(Date.now() - CLOSED_DAYS * 86_400_000)
  const [rows, clients, scan, running] = await Promise.all([
    ticketRows({
      ...(o.clientId ? { clientId: o.clientId } : {}),
      OR: [{ status: { notIn: ['done', 'parked'] } }, { updatedAt: { gte: since } }],
    }),
    siteClients(),
    lastScan(),
    scanRunning(),
  ])
  const names = new Map(clients.map((c) => [c.id, c.name]))
  return { tickets: rows.map((r) => view(r, names)), clients, lastScan: scan, running }
}

/** How many tickets wait in New: the count on the Sites page's button. */
export const newCount = () => prisma.siteChangeTicket.count({ where: { status: 'new' } }).catch(() => 0)

export type EditResult = { ok: true; ticket: TicketView } | { ok: false; status: number; error: string }

/** A board edit: move, park, reword, set the client. */
export async function editTicket(id: string, body: Record<string, unknown>, by: string): Promise<EditResult> {
  const current = await prisma.siteChangeTicket.findUnique({ where: { id }, select: { status: true, history: true } })
  if (!current) return { ok: false, status: 404, error: 'Ticket not found' }
  const checked = checkPatch(current, body)
  if (!checked.ok) return { ok: false, status: 400, error: checked.error }
  if (checked.patch.clientId) {
    const exists = await prisma.client.findUnique({ where: { id: checked.patch.clientId }, select: { id: true } })
    if (!exists) return { ok: false, status: 400, error: 'That client doesn’t exist.' }
  }
  const at = new Date().toISOString()
  const history = [...readHistory(current.history), ...checked.words.map((what) => ({ at, by, what }))].slice(-50)
  // Choosing a client settles the scan's guess.
  const extra = checked.patch.clientId !== undefined ? { clientGuess: null } : {}
  // Only update while it's still in the status this edit was checked against: two people pressing at once can't both move it.
  const moved = await prisma.siteChangeTicket.updateMany({ where: { id, status: current.status }, data: { ...checked.patch, ...extra, history } })
  if (!moved.count) return { ok: false, status: 409, error: 'Someone else just changed this ticket. Refresh and try again.' }
  return { ok: true, ticket: await ticketView(id) }
}

/** One ticket as the board shows it. */
export async function ticketView(id: string): Promise<TicketView> {
  const [row] = await ticketRows({ id })
  const names = new Map((await siteClients()).map((c) => [c.id, c.name]))
  return view(row, names)
}

/** A ticket added by hand (from a call, a voicemail...). It goes straight to To do. */
export async function addTicket(body: Record<string, unknown>, by: string): Promise<EditResult> {
  const checked = checkManual(body)
  if (!checked.ok) return { ok: false, status: 400, error: checked.error }
  const client = await prisma.client.findUnique({ where: { id: checked.t.clientId }, select: { id: true } })
  if (!client) return { ok: false, status: 400, error: 'That client doesn’t exist.' }
  const at = new Date()
  const row = await prisma.siteChangeTicket.create({
    data: {
      clientId: client.id,
      status: 'todo',
      summary: checked.t.summary,
      details: checked.t.details,
      page: checked.t.page,
      quote: checked.t.quote,
      source: 'manual',
      sourceKey: `manual:${randomUUID()}`,
      receivedAt: at,
      createdBy: by,
      history: [{ at: at.toISOString(), by, what: 'added by hand' }],
    },
    select: { id: true },
  })
  return { ok: true, ticket: await ticketView(row.id) }
}

/** One of a ticket's attachments: the bytes from Gmail or from its support ticket, or the GHL link to send the browser to. */
export async function attachment(id: string, n: number): Promise<{ bytes: Buffer; mime: string; name: string } | { url: string } | null> {
  const row = await prisma.siteChangeTicket.findUnique({ where: { id }, select: { attachments: true } })
  const a = row ? readAttachments(row.attachments)[n] : undefined
  if (!a) return null
  if (a.gmail) return { bytes: await readMailAttachment(MAILBOX, a.gmail.messageId, a.gmail.attachmentId), mime: a.mime, name: a.name }
  if (a.support) {
    const photo = await prisma.supportPhoto.findUnique({ where: { id: a.support }, select: { content: true, mimeType: true } })
    return photo && { bytes: Buffer.from(photo.content), mime: photo.mimeType, name: a.name }
  }
  if (a.url && /^https:\/\//i.test(a.url)) return { url: a.url }
  return null
}
