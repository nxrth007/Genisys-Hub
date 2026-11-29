import { prisma } from '@/lib/prisma'
import { TEAM_ALERT_PHONES } from '@/lib/team-sms'
import { ownerContact } from './site-update-plan'
import type { HlProfile } from './types'

/** A sub-account's staff (GHL's My Staff): users imported from GHL and people added here, kept as HlRecord kind "user". */
export type StaffRow = { id: string; ghlId: string | null; name: string; email: string | null; phone: string | null }

export async function staffOf(accountId: string): Promise<StaffRow[]> {
  const rows = await prisma.hlRecord.findMany({ where: { accountId, kind: 'user' }, orderBy: { name: 'asc' }, select: { id: true, ghlId: true, name: true, data: true } })
  return rows.map((r) => {
    const d = (r.data ?? {}) as Record<string, unknown>
    return { id: r.id, ghlId: r.ghlId, name: r.name, email: typeof d.email === 'string' ? d.email : null, phone: typeof d.phone === 'string' ? d.phone : null }
  })
}

/** The owner as the Hub already knows them; `phone` is E.164. */
export type OwnerSuggestion = { name: string; email: string | null; phone: string | null }

/**
 * My Staff's first person is the owner (Alex, 2026-11-28: "shouldn't it already be autofilled with their
 * information since it's the first account we're adding?"): their name, email and cell, found the way Send
 * Site Update finds them (Business Profile, then Clients, then the onboarding form; never the team's phones,
 * the business's own numbers, a toll-free line or a Genisys email). Null when the Hub knows none of it.
 */
export async function ownerSuggestion(accountId: string): Promise<OwnerSuggestion | null> {
  const a = await prisma.hlAccount.findUnique({
    where: { id: accountId },
    select: {
      profile: true,
      numbers: { where: { status: 'active' }, select: { number: true } },
      client: { select: { contactName: true, contactPhone: true, contactEmail: true, intakes: { orderBy: { receivedAt: 'desc' }, take: 1, select: { fullName: true, customerPhone: true, leadEmail: true } } } },
    },
  })
  if (!a) return null
  const profile = (a.profile && typeof a.profile === 'object' && !Array.isArray(a.profile) ? a.profile : {}) as HlProfile
  const owner = ownerContact({
    profile,
    contactName: a.client?.contactName ?? null,
    contactPhone: a.client?.contactPhone ?? null,
    contactEmail: a.client?.contactEmail ?? null,
    intake: a.client?.intakes[0] ?? null,
    notOwner: [...TEAM_ALERT_PHONES.map((t) => t.phone), ...a.numbers.map((n) => n.number)],
  })
  if (!owner.name && !owner.email && !owner.phone) return null
  return { name: owner.name, email: owner.email, phone: owner.phone ? `+1${owner.phone}` : null }
}
