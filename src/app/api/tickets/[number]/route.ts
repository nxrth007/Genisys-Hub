import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { hlError, HlInputError, jsonBody } from '@/lib/hl/http'
import { isCategory, isTeamMove } from '@/lib/support/plan'
import { readMessage } from '@/lib/support/request'
import { anotherCard, editTicket, teamNote, teamReply, teamTicket } from '@/lib/support/tickets'

type Ctx = { params: Promise<{ number: string }> }
const notFound = () => NextResponse.json({ error: 'Ticket not found' }, { status: 404 })
const ticketNumber = (s: string) => (/^\d{1,9}$/.test(s) ? Number(s) : 0)
const answer = async (n: number) => {
  const t = await teamTicket(n)
  return t ? NextResponse.json(t) : notFound()
}

/**
 * One support ticket, for staff. Each answers with the ticket as it now stands.
 * GET: the whole conversation, private notes included.
 * POST (multipart: kind reply | note, body, requestKey, photos; a reply also move working | need_reply |
 * done, and notify "no" to send no email or text): answer them, or leave a note only staff see.
 * PATCH { move?, assignedTo?, category?, card? }: no word goes to the client. card: true puts their latest
 * message on the Changes Board as another card.
 */
export const dynamic = 'force-dynamic'

export async function GET(_req: Request, { params }: Ctx) {
  return (await requireStaff()) ?? answer(ticketNumber((await params).number))
}

export async function POST(req: Request, { params }: Ctx) {
  const denied = await requireStaff()
  if (denied) return denied
  const number = ticketNumber((await params).number)
  try {
    const user = (await auth())?.user
    const by = { email: (user?.email ?? 'staff').toLowerCase(), name: user?.name ?? null, staff: true }
    const m = await readMessage(req, { starting: false })
    const kind = m.field('kind')
    if (kind === 'note') return (await teamNote(number, by, m)) ? answer(number) : notFound()
    const move = m.field('move')
    if (kind !== 'reply' || !isTeamMove(move)) throw new HlInputError('Say whether it’s a reply or a note, and what the ticket is after it.')
    return (await teamReply(number, by, { ...m, move, notify: m.field('notify') !== 'no' })) ? answer(number) : notFound()
  } catch (err) {
    return hlError(err, 'answering a support ticket')
  }
}

export async function PATCH(req: Request, { params }: Ctx) {
  const denied = await requireStaff()
  if (denied) return denied
  const number = ticketNumber((await params).number)
  try {
    const body = await jsonBody(req)
    if (body.card === true) return (await anotherCard(number)) ? answer(number) : notFound()
    if (body.move !== undefined && !isTeamMove(body.move)) throw new HlInputError('move must be working, need_reply or done.')
    if (body.category !== undefined && !isCategory(body.category)) throw new HlInputError('category must be crm, site or other.')
    if (body.assignedTo !== undefined && body.assignedTo !== null && typeof body.assignedTo !== 'string') throw new HlInputError('assignedTo must be a staff email or null.')
    const kept = await editTicket(number, {
      ...(body.move !== undefined ? { move: body.move } : {}),
      ...(body.category !== undefined ? { category: body.category } : {}),
      ...(body.assignedTo !== undefined ? { assignedTo: body.assignedTo?.toLowerCase() ?? null } : {}),
    })
    return kept ? answer(number) : notFound()
  } catch (err) {
    return hlError(err, 'changing a support ticket')
  }
}
