import { NextRequest, NextResponse } from 'next/server'
import { requireStaff } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { BILLING_RULE, entryView, parseTicketRef, parseUpdate } from '@/lib/pending-builds-plan'

/**
 * One pending build (docs/pending-builds/README.md), by ticket number ("7", "007", or "%23007" for
 * "#007") or by id. Staff only: Genisys Hub Bot's and Claude's full-access sign-ins act as Alex.
 * Billing rule: Alex's Claude Max plan only; nothing here calls the Anthropic API.
 *
 * GET — the entry.
 *
 * PATCH — Claude posts back: { status?, builtSummary?, prUrl?, merged?, mergedAt?, blockers? }; or
 * Genisys Hub Bot corrects its own fields: { clientName?, repoUrl?, request?, clientQuote?, priority?,
 * receivedAt? }. merged: true sets status merged (and needs the PR link); blocked needs blockers.
 * Claude never merges unless Alex says so: merged only records what happened.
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

export async function GET(_req: NextRequest, ctx: Ctx) {
  const denied = await requireStaff()
  if (denied) return denied
  const row = await findEntry((await ctx.params).id)
  if (!row) return NextResponse.json({ error: 'No pending build with that ticket number or id.' }, { status: 404 })
  return NextResponse.json({ billingRule: BILLING_RULE, entry: entryView(row) })
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const denied = await requireStaff()
  if (denied) return denied
  const row = await findEntry((await ctx.params).id)
  if (!row) return NextResponse.json({ error: 'No pending build with that ticket number or id.' }, { status: 404 })

  const body = await req.json().catch(() => null)
  const parsed = parseUpdate(body, row)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const updated = await prisma.pendingBuild.update({ where: { id: row.id }, data: parsed.data })
  return NextResponse.json({ ok: true, billingRule: BILLING_RULE, entry: entryView(updated) })
}
