import { NextRequest, NextResponse } from 'next/server'
import { queueAccess, requireStaff } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { BILLING_RULE, DUPLICATE_MINUTES, FLOW, STATUS_MEANING, entryView, parseNewEntry, parseSince, parseStatusFilter, sortForWork } from '@/lib/pending-builds-plan'

/**
 * Pending builds: the queue between Genisys Hub Bot (Grok) and Claude Code (docs/pending-builds/README.md,
 * rules in src/lib/pending-builds-plan.ts). Genisys Hub Bot's full-access sign-in (Settings → API
 * tokens) acts as Alex. Claude's build worker uses a queue-only sign-in that reaches nothing but these
 * routes, and here only reads, claims and posts back.
 *
 * Billing rule: Alex's Claude Max plan only. Nothing here calls the Anthropic API, and every answer
 * carries the rule, so neither bot can miss it.
 *
 * GET /api/pending-builds — every entry: open ones first (most urgent, then oldest), merged and
 * canceled ones last. ?status=pending,blocked narrows it. ?since=<time> keeps only the entries Claude
 * posted on since then (reportedAt), for the bot's "anything new?" look; "2026-12-02T09:00" is ET.
 * Staff or the build worker.
 *
 * POST /api/pending-builds — staff only (the worker can't queue requests). Genisys Hub Bot queues a
 * request too heavy for a quick edit:
 * { clientName, repoUrl, request, clientQuote?, priority?, receivedAt? } → 201 { entry } with its
 * ticket (#001…), status pending. The same request again within 10 minutes (a retry) answers the first
 * entry with duplicate: true instead of making a second ticket, unless that one was canceled.
 */
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const { denied } = await queueAccess()
  if (denied) return denied

  const raw = req.nextUrl.searchParams.get('status')
  let statuses: string[] | null = null
  if (raw) {
    const filter = parseStatusFilter(raw)
    if (!filter.ok) return NextResponse.json({ error: filter.error }, { status: 400 })
    statuses = filter.data
  }
  const sinceRaw = req.nextUrl.searchParams.get('since')
  let since: Date | null = null
  if (sinceRaw) {
    const s = parseSince(sinceRaw)
    if (!s.ok) return NextResponse.json({ error: s.error }, { status: 400 })
    since = s.data
  }

  const rows = await prisma.pendingBuild.findMany({
    where: { ...(statuses ? { status: { in: statuses } } : {}), ...(since ? { reportedAt: { gte: since } } : {}) },
    orderBy: { ticketNumber: 'desc' },
    take: 500,
  })
  const entries = sortForWork(rows).map(entryView)
  return NextResponse.json({ billingRule: BILLING_RULE, flow: FLOW, statuses: STATUS_MEANING, count: entries.length, entries })
}

export async function POST(req: NextRequest) {
  const denied = await requireStaff()
  if (denied) return denied

  const body = await req.json().catch(() => null)
  const parsed = parseNewEntry(body)
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })
  const d = parsed.data

  const same = await prisma.pendingBuild.findFirst({
    where: {
      clientName: d.clientName,
      repoUrl: d.repoUrl,
      request: d.request,
      status: { not: 'canceled' },
      createdAt: { gte: new Date(Date.now() - DUPLICATE_MINUTES * 60_000) },
    },
    orderBy: { createdAt: 'desc' },
  })
  if (same) return NextResponse.json({ ok: true, duplicate: true, billingRule: BILLING_RULE, entry: entryView(same) })

  const row = await prisma.pendingBuild.create({
    data: {
      clientName: d.clientName,
      repoUrl: d.repoUrl,
      request: d.request,
      clientQuote: d.clientQuote,
      priority: d.priority,
      ...(d.receivedAt ? { receivedAt: d.receivedAt } : {}),
    },
  })
  return NextResponse.json({ ok: true, billingRule: BILLING_RULE, entry: entryView(row) }, { status: 201 })
}
