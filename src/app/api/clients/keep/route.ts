import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { changeKeepPage, keepList, makeKeepPage, makeMissingKeepPages } from '@/lib/keep/pages'
import { readDay } from '@/lib/keep/plan'

/**
 * GET   /api/clients/keep: every client's private "keep your site" page, and who has none yet.
 * POST  /api/clients/keep { clientId } | { all: true }: make the page(s). Nothing is sent to anyone.
 * PATCH /api/clients/keep { clientId, amountCents?, startsOn? }: the price or free-until day, until they say yes.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })

export async function GET() {
  const denied = await requireStaff()
  if (denied) return denied
  return NextResponse.json(await keepList(), { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request) {
  const denied = await requireStaff()
  if (denied) return denied
  const by = (await auth())?.user?.email ?? null
  const body = (await req.json().catch(() => ({}))) as { clientId?: unknown; all?: unknown }
  if (body.all === true) await makeMissingKeepPages(by)
  else if (typeof body.clientId === 'string') {
    const error = await makeKeepPage(body.clientId, by)
    if (error) return bad(error)
  } else return bad('Which client?')
  return NextResponse.json(await keepList())
}

export async function PATCH(req: Request) {
  const denied = await requireStaff()
  if (denied) return denied
  const body = (await req.json().catch(() => ({}))) as { clientId?: unknown; amountCents?: unknown; startsOn?: unknown }
  if (typeof body.clientId !== 'string') return bad('Which client?')
  const change: { amountCents?: number; startsOn?: string | null } = {}
  if (body.amountCents !== undefined) {
    if (typeof body.amountCents !== 'number' || !Number.isInteger(body.amountCents) || body.amountCents < 100 || body.amountCents > 500_000) return bad('The price has to be between $1 and $5,000.')
    change.amountCents = body.amountCents
  }
  if (body.startsOn !== undefined) {
    const day = body.startsOn === null || body.startsOn === '' ? null : readDay(body.startsOn)
    if (day === null && body.startsOn) return bad('That isn’t a date.')
    change.startsOn = day
  }
  const error = await changeKeepPage(body.clientId, change)
  return error ? bad(error, 409) : NextResponse.json(await keepList())
}
