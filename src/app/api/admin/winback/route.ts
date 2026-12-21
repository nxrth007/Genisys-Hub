import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { canAccessPayments } from '@/lib/payments-access'
import { prisma } from '@/lib/prisma'
import { applyWinbackOffer, backfillWinback, log, offerUrlFor, rerenderAllWinback, rerenderWinback, setSetting, stopWinback, winbackSwitches } from '@/lib/winback/engine'
import { brokenRender, decideSend, inSendWindow } from '@/lib/winback/plan'

/**
 * The /winback page's data and controls (money: same allowlist as Payments,
 * not role=admin).
 *
 * GET: every campaign with its messages, why each queued message is waiting,
 *   the latest log lines, and the switches as the dispatcher reads them.
 * POST { action, id? }:
 *   backfill         scan Stripe for failed trial-end conversions and enroll them
 *   approveCampaign  Alex's go-ahead: its message may send, and the
 *                    $150 offer is applied in Stripe (coupon + credit note)
 *   rerender         re-read the work done and re-render the message (id, or
 *                    every open campaign without one); never touches a sent one
 *   unapproveCampaign  take the go-ahead back
 *   approveMessage / skipMessage   one message instead of the whole campaign
 *   stopCampaign     stop it for good (queued messages canceled)
 *   applyOffer       retry the Stripe offer writes after a failure
 *   killOn / killOff the database kill switch (winback.killSwitch)
 *   smsOptOutOn / smsOptOutOff   append "Reply STOP to opt out" to new renders
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function deniedOr(): Promise<{ denied: NextResponse | null; email: string }> {
  const denied = await requireAdmin()
  if (denied) return { denied, email: '' }
  const session = await auth()
  const email = session?.user?.email ?? ''
  if (!canAccessPayments(email)) return { denied: NextResponse.json({ error: 'forbidden' }, { status: 403 }), email }
  return { denied: null, email }
}

/** Why a queued message hasn't gone, in the words the gate uses. */
function waitingWhy(m: { status: string; channel: string; approved: boolean; renderedBody: string | null; dueAt: Date | null }, c: { status: string; approved: boolean; offerAppliedAt: Date | null; client: { lifecycle: string } | null }, s: Awaited<ReturnType<typeof winbackSwitches>>, now: number): string | null {
  if (m.status !== 'queued') return null
  if (!m.dueAt) return 'waits for the step before it to go'
  if (m.dueAt.getTime() > now) return `due ${m.dueAt.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York' })} ET`
  const d = decideSend({
    killEnv: s.killEnv,
    killDb: s.killDb,
    enabled: s.enabled,
    dryRun: s.dryRun,
    campaignStatus: c.status,
    campaignApproved: c.approved,
    messageApproved: m.approved,
    stopSignal: null,
    clientChurned: c.client?.lifecycle === 'churned',
    channel: m.channel as 'sms' | 'email',
    offerApplied: !!c.offerAppliedAt,
    renderedBody: m.renderedBody,
    smsSentToday: false,
    now,
  })
  if (d.action === 'send') return 'ready: goes on the next tick'
  if (d.action === 'dry_run') return 'dry run: would go now (nothing sends until WINBACK_DRY_RUN=false)'
  if (d.action === 'defer') return d.reason === 'outside_window' ? 'waits for 9 AM Eastern' : 'an SMS already went today'
  if (d.action === 'hold') {
    if (d.reason === 'awaiting_approval') return 'waiting for your approval'
    if (d.reason === 'offer_not_applied') return 'waiting for the $150 offer in Stripe (approve the campaign, or press Retry offer)'
    if (d.reason === 'client_churned') return 'held: the client is churned and their site redirects to our sign-up page (Un-churn on Clients first)'
    return 'the render looks broken: it will not send'
  }
  return d.reason === 'disabled' ? 'WINBACK_ENABLED is off' : d.reason.startsWith('kill') ? 'kill switch is on' : d.reason
}

export async function GET() {
  const { denied } = await deniedOr()
  if (denied) return denied
  const now = Date.now()
  const [campaigns, switches, logs] = await Promise.all([
    prisma.winbackCampaign.findMany({
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: { client: { select: { id: true, name: true, lifecycle: true } }, messages: { orderBy: [{ step: 'asc' }, { channel: 'asc' }] } },
    }),
    winbackSwitches(),
    prisma.winbackLog.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
  ])
  return NextResponse.json({
    switches,
    inWindow: inSendWindow(now),
    campaigns: campaigns.map((c) => ({
      ...c,
      offerUrl: offerUrlFor(c.offerToken),
      messages: c.messages.map((m) => ({ ...m, broken: brokenRender(m.renderedBody), waiting: waitingWhy(m, c, switches, now) })),
    })),
    logs,
  })
}

export async function POST(req: Request) {
  const { denied, email } = await deniedOr()
  if (denied) return denied
  const body = (await req.json().catch(() => null)) as { action?: string; id?: string } | null
  const action = body?.action ?? ''
  const id = body?.id ?? ''

  if (action === 'backfill') {
    const out = await backfillWinback()
    console.log(`[winback] ${email} ran the backfill: ${out.rows.length} subscription(s) looked at`)
    return NextResponse.json(out)
  }
  if (action === 'rerender') {
    const rows = id ? [{ campaignId: id, who: null, ...(await rerenderWinback(id)) }] : await rerenderAllWinback()
    console.log(`[winback] ${email} re-rendered ${rows.filter((r) => r.ok).length} of ${rows.length} campaign(s)`)
    return NextResponse.json({ rows })
  }
  if (action === 'killOn' || action === 'killOff') {
    await setSetting('winback.killSwitch', action === 'killOn' ? 'true' : 'false')
    await log(null, action === 'killOn' ? 'kill_on' : 'kill_off', { by: email })
    return NextResponse.json({ ok: true })
  }
  if (action === 'smsOptOutOn' || action === 'smsOptOutOff') {
    await setSetting('winback.smsOptOut', action === 'smsOptOutOn' ? 'true' : 'false')
    return NextResponse.json({ ok: true, note: 'applies to messages rendered from now on' })
  }

  if (action === 'approveCampaign' || action === 'unapproveCampaign') {
    if (!id) return NextResponse.json({ error: 'no id' }, { status: 400 })
    const approve = action === 'approveCampaign'
    await prisma.winbackCampaign.update({ where: { id }, data: { approved: approve, approvedBy: approve ? email : null, approvedAt: approve ? new Date() : null } })
    await log(id, approve ? 'approved' : 'unapproved', { by: email })
    // The approval is also the moment the $150 offer becomes real in Stripe; messages 2–3 hold until it has.
    const offer = approve ? await applyWinbackOffer(id) : null
    return NextResponse.json({ ok: true, offer })
  }
  if (action === 'applyOffer') {
    if (!id) return NextResponse.json({ error: 'no id' }, { status: 400 })
    return NextResponse.json(await applyWinbackOffer(id))
  }
  if (action === 'approveMessage' || action === 'skipMessage') {
    if (!id) return NextResponse.json({ error: 'no id' }, { status: 400 })
    if (action === 'approveMessage') {
      const m = await prisma.winbackMessage.update({ where: { id }, data: { approved: true } })
      await log(m.campaignId, 'message_approved', { by: email, step: m.step, channel: m.channel }, id)
    } else {
      const m = await prisma.winbackMessage.update({ where: { id }, data: { status: 'skipped' } })
      await log(m.campaignId, 'message_skipped', { by: email, step: m.step, channel: m.channel }, id)
    }
    return NextResponse.json({ ok: true })
  }
  if (action === 'stopCampaign') {
    if (!id) return NextResponse.json({ error: 'no id' }, { status: 400 })
    const c = await prisma.winbackCampaign.findUnique({ where: { id }, select: { stripeInvoiceId: true } })
    if (!c) return NextResponse.json({ error: 'no such campaign' }, { status: 404 })
    await stopWinback({ invoiceId: c.stripeInvoiceId }, 'stopped_manual', `stopped by ${email}`)
    return NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: `unknown action "${action}"` }, { status: 400 })
}
