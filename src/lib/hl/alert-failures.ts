import { randomUUID } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { readProfile } from './accounts'
import { alertReason, BLOCKED_SHOW_MS, type AlertChannel, type AlertFailure, type AlertTag } from './alert-failures-plan'
import { ownerPhones } from './number-plan'
import { lockedOut } from './open-account'

/**
 * Owner alerts that didn't get through, kept so the Office can say so (./alert-failures-plan.ts). A text
 * can fail twice over: Twilio refuses it on the spot (./messages.ts notes that), or takes it and reports
 * later that it never arrived. For the second, each alert's delivery receipt comes back to a URL that names
 * whose alert it was (alertQuery), signed by Twilio like the rest (api/hl/twilio/status).
 *
 * One HlRecord per failure (its name is the phone or email). A phone that can't get our texts at all has its
 * own kind, so a text that does arrive there later can clear it.
 */
const FAILED = 'alert_failed'
const BLOCKED = 'alert_blocked'
const KEEP_MS = 30 * 24 * 60 * 60_000

type Failed = AlertTag & {
  channel: AlertChannel
  /** The phone or email; empty when the client has none on file. */
  to: string
  /** Twilio's message id, so a receipt that comes twice is one failure. */
  sid?: string | null
  code?: number | null
  /** What went wrong, when it was refused on the spot (Twilio's error carries its code). */
  error?: unknown
}

/** Keep a failed alert. Never throws: noting it can't be what stops the next one. */
export async function noteAlertFailed(o: Failed): Promise<void> {
  try {
    const err = (o.error ?? null) as { code?: unknown; status?: unknown; message?: unknown } | null
    const code = o.code ?? (typeof err?.code === 'number' ? err.code : null)
    const status = typeof err?.status === 'number' ? err.status : null
    const message = typeof o.error === 'string' ? o.error : typeof err?.message === 'string' ? err.message : null
    const { reason, blocked } = alertReason({ channel: o.channel, to: o.to, code, status, message })
    console.warn(`[genisys-os] owner alert (${o.channel}) didn't get through for ${o.accountId}: ${reason}`)
    const kind = blocked ? BLOCKED : FAILED
    const ghlId = `alert:${o.sid || randomUUID()}`
    const data = { channel: o.channel, reason, contactId: o.contactId ?? null, code }
    await prisma.hlRecord.upsert({ where: { accountId_kind_ghlId: { accountId: o.accountId, kind, ghlId } }, create: { accountId: o.accountId, kind, ghlId, name: o.to, data }, update: { data } })
    await prisma.hlRecord.deleteMany({ where: { accountId: o.accountId, kind: { in: [FAILED, BLOCKED] }, createdAt: { lt: new Date(Date.now() - KEEP_MS) } } })
  } catch (e) {
    console.warn('[genisys-os] failed owner alert not noted:', e instanceof Error ? e.message : e)
  }
}

/** An alert reached this phone: it gets our texts again. What it missed still shows for its few days. */
export async function noteAlertArrived(accountId: string, phone: string): Promise<void> {
  await prisma.hlRecord.updateMany({ where: { accountId, kind: BLOCKED, name: phone }, data: { kind: FAILED } }).catch((e) => console.warn('[genisys-os] owner phone not cleared:', e instanceof Error ? e.message : e))
}

/** The failures the Office may show. Not a churned or archived client's: they get no alerts. */
export async function recentAlertFailures(now = new Date()): Promise<AlertFailure[]> {
  const rows = await prisma.hlRecord.findMany({
    where: { kind: { in: [FAILED, BLOCKED] }, createdAt: { gte: new Date(now.getTime() - BLOCKED_SHOW_MS) }, account: { archivedAt: null } },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select: {
      id: true,
      accountId: true,
      kind: true,
      name: true,
      data: true,
      createdAt: true,
      account: { select: { name: true, profile: true, client: { select: { lifecycle: true } }, numbers: { where: { status: 'active' }, select: { forwardTo: true, forwardTextsTo: true } } } },
    },
  })
  return rows
    .filter((r) => !lockedOut(r.account.client))
    .map((r) => {
      const d = (r.data && typeof r.data === 'object' && !Array.isArray(r.data) ? r.data : {}) as { channel?: unknown; reason?: unknown; contactId?: unknown }
      const profile = readProfile(r.account.profile)
      const phones = [{}, ...r.account.numbers].flatMap((n) => [...ownerPhones(n, profile)])
      return {
        id: r.id,
        accountId: r.accountId,
        accountName: profile.businessName || r.account.name,
        channel: d.channel === 'email' ? ('email' as const) : ('sms' as const),
        reason: typeof d.reason === 'string' ? d.reason : 'it didn’t go through',
        blocked: r.kind === BLOCKED,
        current: phones.includes(r.name),
        contactId: typeof d.contactId === 'string' ? d.contactId : null,
        at: r.createdAt,
      }
    })
}
