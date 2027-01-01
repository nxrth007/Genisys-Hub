/**
 * A "Site Update / Requests" ticket is also a card on Sites → Changes Board, so website work stays in one
 * list (src/lib/site-changes). The card carries the client's words and photos; the conversation stays on
 * the ticket. Moving either one never moves the other: a person says when each is done.
 */
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { COLUMNS, isStatus, readHistory, type Attachment } from '@/lib/site-changes/plan'
import { boardSummary } from './plan'

const MAX_DETAILS = 4000
export type BoardCard = { id: string; number: number; status: string; label: string; closed: boolean }

const files = (photos: { id: string }[], from = 0): Attachment[] => photos.map((p, i) => ({ name: `photo-${from + i + 1}.jpg`, mime: 'image/jpeg', support: p.id }))

/** Put a ticket on the board: its first message, or `messageId` when they asked for more later. */
export async function boardCard(ticketId: string, messageId?: string): Promise<void> {
  const t = await prisma.supportTicket.findUnique({
    where: { id: ticketId },
    include: { messages: { where: { side: 'client', ...(messageId ? { id: messageId } : {}) }, orderBy: { createdAt: 'asc' }, take: 1, include: { photos: { orderBy: { position: 'asc' }, select: { id: true } } } } },
  })
  const m = t?.messages[0]
  if (!t || !m) return
  const who = t.openedByName ?? t.openedByEmail
  const words = m.body || 'See the photos on the ticket.'
  const key = `support:${t.id}:${m.id}`
  // One card per message, however often it's asked for.
  const card = await prisma.siteChangeTicket.upsert({
    where: { sourceKey: key },
    update: {},
    create: {
      clientId: t.clientId,
      status: 'new',
      summary: boardSummary(words),
      details: words,
      quote: m.body ? m.body.slice(0, 2000) : null,
      source: 'support',
      sourceKey: key,
      threadRef: String(t.number),
      fromLabel: `${who}, ${t.business}`,
      receivedAt: m.createdAt,
      attachments: files(m.photos) as unknown as Prisma.InputJsonValue,
      createdBy: m.authorName ?? m.authorEmail,
      history: [{ at: new Date().toISOString(), by: who, what: `sent from Genisys OS: support ticket #${t.number}` }],
    },
    select: { id: true },
  })
  await prisma.supportTicket.update({ where: { id: t.id }, data: { siteChangeId: card.id } })
}

/** They wrote again: onto the card while nobody has started it, otherwise only a line in its history. */
export async function moreForBoard(ticketId: string, messageId: string): Promise<void> {
  const m = await prisma.supportMessage.findUnique({ where: { id: messageId }, include: { photos: { orderBy: { position: 'asc' }, select: { id: true } }, ticket: { select: { id: true, number: true, siteChangeId: true } } } })
  if (!m || m.ticket.id !== ticketId || !m.ticket.siteChangeId) return
  const card = await prisma.siteChangeTicket.findUnique({ where: { id: m.ticket.siteChangeId }, select: { id: true, status: true, details: true, attachments: true, history: true } })
  if (!card) return
  const waiting = card.status === 'new' || card.status === 'todo'
  const details = m.body ? `${card.details}\n\nAdded later: ${m.body}` : card.details
  const fits = details.length <= MAX_DETAILS
  const had = Array.isArray(card.attachments) ? (card.attachments as unknown as Attachment[]) : []
  const history = [...readHistory(card.history), { at: new Date().toISOString(), by: m.authorName ?? m.authorEmail, what: `wrote more on support ticket #${m.ticket.number}${waiting && !fits ? ' (too long to add here)' : ''}` }].slice(-50)
  await prisma.siteChangeTicket.update({
    where: { id: card.id },
    data: {
      history,
      ...(waiting && fits ? { details } : {}),
      ...(waiting && m.photos.length ? { attachments: [...had, ...files(m.photos, had.length)] as unknown as Prisma.InputJsonValue } : {}),
    },
  })
}

export async function boardCardOf(id: string | null): Promise<BoardCard | null> {
  if (!id) return null
  const c = await prisma.siteChangeTicket.findUnique({ where: { id }, select: { id: true, number: true, status: true } })
  if (!c) return null
  const status = isStatus(c.status) ? c.status : 'new'
  return { id: c.id, number: c.number, status, label: COLUMNS.find((x) => x.status === status)?.label ?? status, closed: status === 'done' || status === 'parked' }
}
