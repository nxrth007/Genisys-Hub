import { NextResponse } from 'next/server'
import { hlAccountGuard, hlError, HlInputError } from '@/lib/hl/http'
import { prisma } from '@/lib/prisma'
import { readMessage } from '@/lib/support/request'
import { clientReply, clientTicket } from '@/lib/support/tickets'

type Ctx = { params: Promise<{ id: string; number: string }> }
const notFound = () => NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
const ticketNumber = (s: string) => (/^\d{1,9}$/.test(s) ? Number(s) : 0)

/**
 * One of a sub-account's support tickets, by its number.
 * GET: the conversation, without Genisys's private notes. A login opening it marks our answers read.
 * POST (multipart: body, requestKey, photos): their reply. Genisys answers on the Hub's Tickets page.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const { id, number } = await params
  const guard = await hlAccountGuard(id)
  if (guard instanceof NextResponse) return guard
  const t = await clientTicket(id, ticketNumber(number), { read: !guard.admin })
  return t ? NextResponse.json(t) : notFound()
}

export async function POST(req: Request, { params }: Ctx) {
  const { id, number } = await params
  const guard = await hlAccountGuard(id)
  if (guard instanceof NextResponse) return guard
  try {
    if (guard.admin) throw new HlInputError('You’re signed in as Genisys: answer this on the Hub’s Tickets page.')
    const m = await readMessage(req, { starting: false })
    const user = guard.userId ? await prisma.user.findUnique({ where: { id: guard.userId }, select: { name: true } }) : null
    const kept = await clientReply(id, ticketNumber(number), { email: guard.email, name: user?.name ?? null, staff: false }, m)
    if (!kept) return notFound()
    return NextResponse.json(await clientTicket(id, ticketNumber(number), { read: true }))
  } catch (err) {
    return hlError(err, 'support reply')
  }
}
