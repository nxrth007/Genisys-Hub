import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { hlAccountGuard, hlError, HlInputError, type HlActor } from '@/lib/hl/http'
import { isCategory } from '@/lib/support/plan'
import { readMessage } from '@/lib/support/request'
import { clientTickets, openTicket, type Writer } from '@/lib/support/tickets'

type Ctx = { params: Promise<{ id: string }> }

const writer = async (a: HlActor): Promise<Writer> => ({
  email: a.email,
  name: (a.userId ? await prisma.user.findUnique({ where: { id: a.userId }, select: { name: true } }) : null)?.name ?? null,
  staff: a.admin,
})

/**
 * Support in Genisys OS: a sub-account's own tickets, for its logins and Genisys.
 * GET: the list, newest word first.
 * POST (multipart: category, body, requestKey, photos): send one.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params
  const guard = await hlAccountGuard(id)
  if (guard instanceof NextResponse) return guard
  return NextResponse.json({ tickets: await clientTickets(id) })
}

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params
  const guard = await hlAccountGuard(id)
  if (guard instanceof NextResponse) return guard
  try {
    const m = await readMessage(req, { starting: true })
    const category = m.field('category')
    if (!isCategory(category)) throw new HlInputError('Pick what it’s about first.')
    return NextResponse.json({ number: await openTicket(id, await writer(guard), { ...m, category }) })
  } catch (err) {
    return hlError(err, 'new support ticket')
  }
}
