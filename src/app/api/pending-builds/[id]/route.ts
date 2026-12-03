import { NextRequest, NextResponse } from 'next/server'
import { queueAccess, requireStaff } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { BILLING_RULE, DELETABLE_STATUSES, deleteRefusal, entryView, formatTicket, parseTicketRef, parseUpdate } from '@/lib/pending-builds-plan'

/**
 * One pending build (docs/pending-builds/README.md), by ticket number ("7", "007", or "%23007" for
 * "#007") or by id. Genisys Hub Bot's full-access sign-in acts as Alex; Claude's build worker has a
 * queue-only one. Billing rule: Alex's Claude Max plan only; nothing here calls the Anthropic API.
 *
 * GET — the entry. Staff or the build worker.
 *
 * PATCH — Claude posts back: { status?, builtSummary?, prUrl?, merged?, mergedAt?, blockers? }.
 * Genisys Hub Bot corrects its own fields ({ clientName?, repoUrl?, request?, clientQuote?, priority?,
 * receivedAt? }), relays Alex's replies with the entry back to pending ({ answers, status: 'pending' }),
 * cancels a request the client took back ({ status: 'canceled', cancelReason? }) or reopens one
 * ({ status: 'pending' }). merged: true sets status merged (and needs the PR link); blocked needs
 * blockers; a canceled request takes no more work until it's reopened. Claude never merges: merged only
 * records Alex's merge on GitHub. The build worker's sign-in may send only Claude's fields, and starts a
 * request by claiming it (POST /api/pending-builds/claim), never here.
 *
 * DELETE — staff only. Only an entry Claude never posted on, still pending or canceled (a test, or a
 * mistake); 409 otherwise. A request the client takes back is canceled instead, so there's a record.
 */
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

async function findEntry(ref: string) {
  let raw = ref
  try {
    raw = decodeURIComponent(ref)
  } catch {
    // Not percent-encoded: use it as it came.
  }
  const ticket = parseTicketRef(raw)
  if (ticket !== null) return prisma.pendingBuild.findUnique({ where: { ticketNumber: ticket } })
  return prisma.pendingBuild.findUnique({ where: { id: raw.trim() } })
}

const NOT_FOUND = 'No pending build with that ticket number or id.'

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { denied } = await queueAccess()
  if (denied) return denied
  const row = await findEntry((await ctx.params).id)
  if (!row) return NextResponse.json({ error: NOT_FOUND }, { status: 404 })
  return NextResponse.json({ billingRule: BILLING_RULE, entry: entryView(row) })
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { denied, worker } = await queueAccess()
  if (denied) return denied
  const row = await findEntry((await ctx.params).id)
  if (!row) return NextResponse.json({ error: NOT_FOUND }, { status: 404 })

  const body = await req.json().catch(() => null)
  const parsed = parseUpdate(body, row, new Date(), { worker })
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const updated = await prisma.pendingBuild.update({ where: { id: row.id }, data: parsed.data })
  return NextResponse.json({ ok: true, billingRule: BILLING_RULE, entry: entryView(updated) })
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const denied = await requireStaff()
  if (denied) return denied
  const row = await findEntry((await ctx.params).id)
  if (!row) return NextResponse.json({ error: NOT_FOUND }, { status: 404 })
  const refusal = deleteRefusal(row)
  if (refusal) return NextResponse.json({ error: refusal }, { status: 409 })

  // The same rule again inside the delete, so a post from Claude a moment earlier still keeps the entry.
  const gone = await prisma.pendingBuild.deleteMany({ where: { id: row.id, reportedAt: null, status: { in: DELETABLE_STATUSES } } })
  if (!gone.count) return NextResponse.json({ error: 'Claude posted on this entry just now, so it stays. Set status canceled instead.' }, { status: 409 })
  console.info(`[pending-builds] deleted ${formatTicket(row.ticketNumber)} (${row.clientName}), never worked on`)
  return NextResponse.json({ ok: true, deleted: formatTicket(row.ticketNumber), billingRule: BILLING_RULE })
}
