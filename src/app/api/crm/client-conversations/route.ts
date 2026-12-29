import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { prisma } from '@/lib/prisma'
import { loadClientIdentities, syncClientBilling } from '@/lib/client-billing'
import { allGenisysThreads, knownContactIds, lookUpMissing } from '@/lib/client-conversations'
import { groupThreads, type BillingStatus } from '@/lib/client-messages-plan'

/**
 * GET /api/crm/client-conversations
 *
 * Powers /crm/clients: one row per client on the roster (not archived), with
 * every one of their threads on the Genisys GHL sub-account, newest first,
 * and their Whop billing status (Client.billingStatus, src/lib/client-billing.ts).
 *
 * Every thread on the sub-account is read, not just the newest 100
 * (src/lib/client-conversations.ts), then matched to clients on phone, email,
 * name, or a GHL contact found by searching the client's phone and email.
 * Clients with no thread come back too (threads: []), so nobody silently
 * drops out. Reminder threads (customer SMS) are left out; they live on
 * /crm/messages.
 *
 * ?refresh=1 rereads every thread from GHL instead of the kept copy.
 */
export async function GET(req: NextRequest) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const force = req.nextUrl.searchParams.get('refresh') === '1'

  const [clients, reminderConvoIds] = await Promise.all([loadClientIdentities(), collectReminderConversationIds()])

  let scan: Awaited<ReturnType<typeof allGenisysThreads>>
  try {
    scan = await allGenisysThreads({ force })
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to fetch GHL conversations'
    return NextResponse.json({ error: message }, { status: 502 })
  }

  const all = [...scan.threads.values()]
  const threads = all.filter((t) => !reminderConvoIds.has(t.id))
  const grouped = groupThreads(clients, threads, knownContactIds())

  // Clients still without a thread: search GHL's contacts for them in the
  // background, so the next load can match a thread under another name.
  const missing = clients.filter((c) => !grouped.has(c.id))
  if (missing.length) void lookUpMissing(missing).catch(() => {})

  const rows = clients.map((c) => {
    const list = grouped.get(c.id) ?? []
    return {
      client: { id: c.id, name: c.name, state: c.state, color: c.color, contactName: c.contactName },
      billingStatus: (c.billingStatus as BillingStatus | null) ?? null,
      threads: list.map((t) => ({ ...t, lastMessageDate: t.lastMessageAt ? new Date(t.lastMessageAt).toISOString() : null })),
    }
  })
  // Newest message first; clients with no thread after, by name.
  const last = (r: (typeof rows)[number]) => r.threads[0]?.lastMessageDate ?? ''
  rows.sort((a, b) => last(b).localeCompare(last(a)) || a.client.name.localeCompare(b.client.name))

  const syncedAt = clients.reduce<Date | null>((acc, c) => (c.billingSyncedAt && (!acc || c.billingSyncedAt > acc) ? c.billingSyncedAt : acc), null)
  // The hourly sync hasn't run yet (fresh deploy) or has stalled: start one; the next load shows it.
  const billingSyncing = !syncedAt || Date.now() - syncedAt.getTime() > 2 * 60 * 60_000
  if (billingSyncing) void syncClientBilling().catch((err) => console.warn('[client-conversations] billing sync failed:', err))

  return NextResponse.json({
    rows,
    diagnostics: {
      ghlFetched: all.length,
      ghlPages: scan.pages,
      ghlTruncated: scan.truncated,
      scannedAt: new Date(scan.fullAt).toISOString(),
      remindersExcluded: all.length - threads.length,
      clients: clients.length,
      withThread: rows.filter((r) => r.threads.length > 0).length,
      lookupsPending: missing.length,
      billingSyncedAt: syncedAt?.toISOString() ?? null,
      billingSyncing,
    },
  })
}

/** Same helper /api/crm/conversations uses — IDs the reminder
 *  system has ever sent through, so we exclude those threads here. */
async function collectReminderConversationIds(): Promise<Set<string>> {
  const rows = await prisma.appointmentReminder.findMany({
    where: { ghlConversationId: { not: null } },
    select: { ghlConversationId: true },
  })
  const out = new Set<string>()
  for (const r of rows) {
    if (r.ghlConversationId) out.add(r.ghlConversationId)
  }
  return out
}
