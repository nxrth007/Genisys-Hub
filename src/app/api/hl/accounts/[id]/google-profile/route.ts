import { NextResponse } from 'next/server'
import { osConnect } from '@/lib/gbp-connect'
import { hlAccountGuard, hlAccountOr404 } from '@/lib/hl/http'

type Ctx = { params: Promise<{ id: string }> }

/**
 * GET: Connect Google, for the dashboard's card (src/lib/gbp-connect.ts). { connect: null } shows nothing.
 * The owner gets `href`, their connect page; Genisys gets `board`, the client's own, since the owner is the
 * one who agrees.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const { id } = await params
  const guard = await hlAccountGuard(id)
  if (guard instanceof NextResponse) return guard
  const account = await hlAccountOr404(id)
  if (account instanceof NextResponse) return account
  const c = account.clientId ? await osConnect(account.clientId) : null
  if (!c) return NextResponse.json({ connect: null })
  const { href, ...connect } = c
  return NextResponse.json({ connect: guard.admin ? { ...connect, board: `/clients/${account.clientId}/gbp` } : { ...connect, href } })
}
