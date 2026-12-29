/**
 * Loads the Hub's proof for one dispute and shapes it for buildEvidence.
 * Stripe charges are passed in by the caller so this file does not talk
 * to Stripe itself.
 */
import { prisma } from '@/lib/prisma'
import { syncServiceLedger } from './ledger'
import { syncSetupMilestones } from './setup'
import { recheckPosts, seoRowsNow, syncSeoWork } from './seo-work'
import { SEO_KIND } from './seo-work-plan'
import { emailHeaderHas, parsePurchaseSignals, pickPurchaseSignals, readCharge, type EvidenceFacts, type PriorCharge } from './plan'
import { rememberPurchase } from './purchase'

export async function gatherFacts(o: {
  disputeId: string
  clientId: string | null
  intakeId: string | null
  reason: string
  status: string
  amountCents: number
  currency: string
  dueBy: Date | null
  chargedAt: Date | null
  cardBrand: string | null
  networkReasonCode: string | null
  purchaseIp: string | null
  purchaseUa: string | null
  deviceId: string | null
  cardFingerprint?: string | null
  stripeChargeId?: string | null
  email: string | null
  name: string | null
  phone: string | null
  billingAddress: string | null
  chargeRefunded: boolean
  narrative: string | null
  template: string | null
  priorCharges: unknown[]
}): Promise<EvidenceFacts> {
  if (o.clientId) {
    await syncServiceLedger(o.clientId).catch((err) => console.error('[disputes] ledger sync:', err instanceof Error ? err.message : 'failed'))
    await syncSetupMilestones(o.clientId).catch((err) => console.error('[disputes] setup milestones:', err instanceof Error ? err.message : 'failed'))
    await syncSeoWork(o.clientId).catch((err) => console.error('[disputes] seo work log:', err instanceof Error ? err.message : 'failed'))
    // The packet quotes this log, so ask the site today which of its posts are still there.
    await recheckPosts(o.clientId).catch((err) => console.error('[disputes] seo post check:', err instanceof Error ? err.message : 'failed'))
  }

  const client = o.clientId
    ? await prisma.client.findUnique({
        where: { id: o.clientId },
        select: { id: true, name: true, contactEmail: true, contactPhone: true, address: true, package: true, serviceStartDate: true, website: true, siteUrl: true, disputeCount: true },
      })
    : null
  const intake = o.intakeId
    ? await prisma.clientIntake.findUnique({
        where: { id: o.intakeId },
        select: { id: true, receivedAt: true, businessName: true, fullName: true, leadEmail: true, customerPhone: true, businessAddress: true, mainServices: true, raw: true },
      })
    : o.clientId
      ? await prisma.clientIntake.findFirst({
          where: { clientId: o.clientId },
          orderBy: { receivedAt: 'desc' },
          select: { id: true, receivedAt: true, businessName: true, fullName: true, leadEmail: true, customerPhone: true, businessAddress: true, mainServices: true, raw: true },
        })
      : null

  const [acks, ledger, receipts, invoices, logins] = await Promise.all([
    prisma.serviceAcknowledgement.findMany({
      where: o.clientId ? { clientId: o.clientId } : intake ? { intakeId: intake.id } : { id: 'none' },
      orderBy: { acceptedAt: 'asc' },
      take: 30,
    }),
    o.clientId
      ? // SEO rows are read on their own so a client with many leads still shows every piece of SEO work.
        Promise.all([
          prisma.serviceLedgerEntry.findMany({ where: { clientId: o.clientId, kind: { not: SEO_KIND } }, orderBy: { occurredAt: 'asc' }, take: 200 }),
          prisma.serviceLedgerEntry.findMany({ where: { clientId: o.clientId, kind: SEO_KIND }, orderBy: { occurredAt: 'asc' }, take: 200 }).then((seo) => seoRowsNow(o.clientId!, seo)),
        ]).then(([rest, seo]) => [...rest, ...seo].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime()))
      : Promise.resolve([]),
    o.clientId
      ? prisma.deliveryReceipt.findMany({ where: { clientId: o.clientId }, orderBy: { sentAt: 'desc' }, take: 30 })
      : Promise.resolve([]),
    o.clientId
      ? prisma.invoice.findMany({ where: { clientId: o.clientId }, orderBy: { createdAt: 'desc' }, take: 24 })
      : Promise.resolve([]),
    o.clientId
      ? prisma.portalActivity.findMany({ where: { clientId: o.clientId }, orderBy: { createdAt: 'desc' }, take: 30 })
      : Promise.resolve([]),
  ])

  const fromIntake = intake ? parsePurchaseSignals(intake.raw) : { ip: null, userAgent: null, deviceId: null }
  if (intake && (fromIntake.ip || fromIntake.userAgent || fromIntake.deviceId)) {
    await rememberPurchase({
      clientId: o.clientId,
      intakeId: intake.id,
      source: 'intake',
      sourceId: intake.id,
      signals: fromIntake,
      occurredAt: intake.receivedAt,
    }).catch(() => {})
  }
  const chargeStored = o.stripeChargeId
    ? await prisma.checkoutContext.findUnique({ where: { source_sourceId: { source: 'stripe_charge', sourceId: o.stripeChargeId } } })
    : null
  const intakeStored = intake
    ? await prisma.checkoutContext.findUnique({ where: { source_sourceId: { source: 'intake', sourceId: intake.id } } })
    : null
  const purchase = pickPurchaseSignals([
    { ip: o.purchaseIp, userAgent: o.purchaseUa, deviceId: o.deviceId },
    chargeStored,
    fromIntake,
    intakeStored,
  ])
  const emails = o.clientId ? await clientEmails(o.clientId, client?.contactEmail ?? intake?.leadEmail ?? o.email) : []
  const priors: PriorCharge[] = []
  for (const ch of o.priorCharges) {
    const parsed = readCharge(ch, client?.id ?? null)
    if (parsed) priors.push(parsed)
  }

  return {
    dispute: {
      id: o.disputeId,
      reason: o.reason,
      status: o.status,
      amountCents: o.amountCents,
      currency: o.currency,
      dueBy: o.dueBy?.toISOString() ?? null,
      chargedAt: o.chargedAt?.toISOString() ?? null,
      cardBrand: o.cardBrand,
      networkReasonCode: o.networkReasonCode,
      email: o.email,
      name: o.name,
      phone: o.phone,
      billingAddress: o.billingAddress,
      purchaseIp: purchase.ip,
      purchaseUa: purchase.userAgent,
      deviceId: purchase.deviceId,
      cardFingerprint: o.cardFingerprint ?? null,
      chargeRefunded: o.chargeRefunded,
    },
    client: client
      ? {
          id: client.id,
          name: client.name,
          email: client.contactEmail,
          phone: client.contactPhone,
          address: client.address,
          packageName: client.package,
          serviceStart: client.serviceStartDate?.toISOString() ?? null,
          website: client.siteUrl ?? client.website,
          disputeCount: client.disputeCount,
        }
      : null,
    intake: intake
      ? {
          id: intake.id,
          receivedAt: intake.receivedAt.toISOString(),
          businessName: intake.businessName,
          fullName: intake.fullName,
          email: intake.leadEmail,
          phone: intake.customerPhone,
          address: intake.businessAddress,
          services: intake.mainServices,
        }
      : null,
    acknowledgements: acks.map((a) => ({
      kind: a.kind,
      version: a.version,
      acceptedAt: a.acceptedAt.toISOString(),
      ip: a.ip,
      userAgent: a.userAgent,
      source: a.source,
      contentHash: a.contentHash,
      textHash: a.textHash,
      textUrl: a.textUrl,
    })),
    ledger: ledger.map((l) => ({
      kind: l.kind,
      title: l.title,
      detail: l.detail,
      occurredAt: l.occurredAt.toISOString(),
      contentHash: l.contentHash,
    })),
    emails,
    receipts: receipts.map((r) => ({
      channel: r.channel,
      kind: r.kind,
      to: r.toAddress,
      sentAt: r.sentAt.toISOString(),
      deliveredAt: r.deliveredAt?.toISOString() ?? null,
      openedAt: r.openedAt?.toISOString() ?? null,
      subject: r.subject,
    })),
    invoices: invoices.map((inv) => ({
      at: inv.createdAt.toISOString(),
      amountCents: inv.amountCents,
      appointments: inv.appointmentCount,
      emailSentAt: inv.emailSentAt?.toISOString() ?? null,
      smsSentAt: inv.smsSentAt?.toISOString() ?? null,
    })),
    logins: logins.map((l) => ({ at: l.createdAt.toISOString(), email: l.email, ip: l.ip, userAgent: l.userAgent, kind: l.kind })),
    priors,
    narrative: o.narrative,
    template: o.template,
  }
}

async function clientEmails(clientId: string, email: string | null): Promise<EvidenceFacts['emails']> {
  const addresses = [...new Set([email].filter((e): e is string => !!e && e.includes('@')).map((e) => e.toLowerCase()))]
  if (!addresses.length) return []
  const rows = await prisma.email.findMany({
    where: { OR: addresses.flatMap((e) => [{ from: { contains: e, mode: 'insensitive' } }, { to: { contains: e, mode: 'insensitive' } }]) },
    orderBy: { date: 'desc' },
    take: 25,
    select: { date: true, from: true, to: true, subject: true, snippet: true, folder: true },
  })
  const matched = rows.filter((m) => addresses.some((e) => emailHeaderHas(m.from, e) || emailHeaderHas(m.to, e)))
  return matched.map((m) => ({
    direction: addresses.some((e) => emailHeaderHas(m.from, e)) && m.folder !== 'sent' ? 'in' : 'out',
    at: m.date.toISOString(),
    from: m.from,
    to: m.to,
    subject: m.subject,
    snippet: (m.snippet ?? '').slice(0, 240),
  }))
}

