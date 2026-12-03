import { NextRequest, NextResponse } from 'next/server'
import { queueAccess } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { BILLING_RULE, CLAIM_ATTEMPTS, type PendingBuildRow, claimChange, claimRefusal, entryView, formatTicket, parseClaim, sortForWork } from '@/lib/pending-builds-plan'

/**
 * POST /api/pending-builds/claim — how a build run takes a request (docs/pending-builds/README.md).
 * Staff or Claude's build worker (its queue-only sign-in).
 *
 * No body (or {}) claims the next pending request in work order: most urgent, then oldest.
 * { "ticket": "7" } claims that one. The claim moves the entry from pending to in_progress in one
 * step only one caller can win, so two runs never build the same request. It also clears the question
 * Alex has answered (blockers), so Genisys Hub Bot doesn't pass it on again, and stamps reportedAt.
 *
 * → 200 { entry }: the claimed entry, with Alex's answers. { entry: null } when nothing is pending.
 * A ticket that isn't pending → 409 with why; one that doesn't exist → 404.
 *
 * Billing rule: Alex's Claude Max plan only. Nothing here calls the Anthropic API.
 */
export const dynamic = 'force-dynamic'

const HOW = 'Send nothing to claim the next request, or {"ticket":"7"} to claim that one.'

function claimed(row: PendingBuildRow, worker: boolean) {
  console.info(`[pending-builds] ${formatTicket(row.ticketNumber)} (${row.clientName}) claimed by ${worker ? 'the build worker' : 'staff'}`)
  return NextResponse.json({ ok: true, billingRule: BILLING_RULE, entry: entryView(row) })
}

export async function POST(req: NextRequest) {
  const { denied, worker } = await queueAccess()
  if (denied) return denied

  const text = await req.text().catch(() => '')
  let body: unknown = null
  if (text.trim()) {
    try {
      body = JSON.parse(text)
    } catch {
      return NextResponse.json({ error: HOW }, { status: 400 })
    }
  }
  const parsed = parseClaim(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const { ticket } = parsed.data

  if (ticket !== null) {
    const won = await prisma.pendingBuild.updateMany({ where: { ticketNumber: ticket, status: 'pending' }, data: claimChange(new Date()) })
    const row = await prisma.pendingBuild.findUnique({ where: { ticketNumber: ticket } })
    if (!row) return NextResponse.json({ error: `There's no pending build ${formatTicket(ticket)}.` }, { status: 404 })
    if (!won.count) return NextResponse.json({ error: claimRefusal(row) }, { status: 409 })
    return claimed(row, worker)
  }

  for (let attempt = 0; attempt < CLAIM_ATTEMPTS; attempt++) {
    const waiting = await prisma.pendingBuild.findMany({ where: { status: 'pending' }, take: 500 })
    const next = sortForWork(waiting)[0]
    if (!next) return NextResponse.json({ ok: true, billingRule: BILLING_RULE, entry: null, message: 'Nothing is waiting.' })
    // Only a still-pending entry changes, so when another run takes it first this changes nothing.
    const won = await prisma.pendingBuild.updateMany({ where: { id: next.id, status: 'pending' }, data: claimChange(new Date()) })
    if (!won.count) continue
    const row = await prisma.pendingBuild.findUnique({ where: { id: next.id } })
    if (row) return claimed(row, worker)
  }
  return NextResponse.json({ error: 'Other runs kept taking the next request first. Claim again.' }, { status: 409 })
}
