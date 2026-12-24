/** Reads contacts and says which are leads (./lead-plan.ts has the rule). Read-only. */
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { TEAM_ALERT_PHONES } from '@/lib/team-sms'
import { readProfile } from './accounts'
import { insidersFrom, leadKind, saysSomething, type Insiders, type LeadKind } from './lead-plan'
import { emailList, phoneList } from './phone'

const CONTACT = { id: true, accountId: true, firstName: true, lastName: true, phone: true, email: true, source: true, tags: true, fields: true, createdAt: true } as const
type ContactRow = Prisma.HlContactGetPayload<{ select: typeof CONTACT }>

export type LeadRow = Omit<ContactRow, 'fields'> & { kind: LeadKind; about: string | null }

const written = (fields: unknown): string | null => {
  const v = (fields as { message?: unknown } | null)?.message
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

/** Each sub-account's own people: the owner's phones, emails and names, their staff's logins, its numbers, and us. */
export async function insidersOf(accountIds: string[]): Promise<Map<string, Insiders>> {
  const accounts = await prisma.hlAccount.findMany({
    where: { id: { in: accountIds } },
    select: {
      id: true,
      profile: true,
      numbers: { select: { number: true, forwardTo: true } },
      members: { select: { user: { select: { email: true, name: true } } } },
      client: { select: { contactName: true, contactPhone: true, contactEmail: true, intakes: { orderBy: { receivedAt: 'desc' }, take: 3, select: { fullName: true, customerPhone: true, leadEmail: true } } } },
    },
  })
  return new Map(
    accounts.map((a) => {
      const p = readProfile(a.profile)
      const intakes = a.client?.intakes ?? []
      return [
        a.id,
        insidersFrom({
          phones: [...phoneList(p.notifyPhone), p.businessPhone, a.client?.contactPhone, ...intakes.map((i) => i.customerPhone), ...a.numbers.flatMap((n) => [n.number, n.forwardTo]), ...TEAM_ALERT_PHONES.map((t) => t.phone)],
          emails: [...emailList(p.notifyEmail), a.client?.contactEmail, ...intakes.map((i) => i.leadEmail), ...a.members.map((m) => m.user.email)],
          names: [p.ownerName, a.client?.contactName, ...intakes.map((i) => i.fullName), ...a.members.map((m) => m.user.name)],
        }),
      ] as const
    }),
  )
}

async function sortOut(contacts: ContactRow[]): Promise<LeadRow[]> {
  if (!contacts.length) return []
  // Only someone who called or wrote in needs their texts read: a form or chat already says what they want.
  const unsure = contacts.filter((c) => !['form', 'chat', 'booking'].includes(c.source ?? '')).map((c) => c.id)
  const [insiders, texts, forms] = await Promise.all([
    insidersOf([...new Set(contacts.map((c) => c.accountId))]),
    unsure.length ? prisma.hlMessage.findMany({ where: { contactId: { in: unsure }, direction: 'inbound', channel: 'sms' }, select: { contactId: true, body: true, meta: true } }) : [],
    unsure.length ? prisma.hlFormSubmission.findMany({ where: { contactId: { in: unsure }, status: 'delivered' }, select: { contactId: true } }) : [],
  ])
  const said = new Set<string | null>(forms.map((f) => f.contactId))
  for (const t of texts) if (saysSomething(t.body, !!(t.meta as { media?: unknown[] } | null)?.media?.length)) said.add(t.contactId)
  const nobody = insidersFrom({ phones: [], emails: [], names: [] })
  return contacts.map(({ fields, ...c }) => {
    const about = written(fields)
    return { ...c, about, kind: leadKind({ ...c, about, said: said.has(c.id) || !!about }, insiders.get(c.accountId) ?? nobody) }
  })
}

/**
 * Everyone who came in on their own, newest first, each with what they are. Imported contacts and ones added
 * by hand are left out here already. No accountIds: every sub-account.
 */
export async function whoReachedOut(o: { accountIds?: string[]; from?: Date; to?: Date; take?: number } = {}): Promise<LeadRow[]> {
  if (o.accountIds && !o.accountIds.length) return []
  const contacts = await prisma.hlContact.findMany({
    where: {
      ...(o.accountIds ? { accountId: { in: o.accountIds } } : {}),
      ...(o.from || o.to ? { createdAt: { ...(o.from ? { gte: o.from } : {}), ...(o.to ? { lt: o.to } : {}) } } : {}),
      // Spelled out for NULL: "not in" alone would drop contacts with no source.
      OR: [{ source: null }, { source: { notIn: ['manual', 'ghl'] } }],
    },
    orderBy: { createdAt: 'desc' },
    take: o.take,
    select: CONTACT,
  })
  return sortOut(contacts)
}

export const onlyLeads = (rows: LeadRow[]): LeadRow[] => rows.filter((r) => r.kind === 'lead')

/** Leads per sub-account in the rows given. */
export function perAccount(rows: LeadRow[]): Map<string, { count: number; last: Date }> {
  const out = new Map<string, { count: number; last: Date }>()
  for (const r of onlyLeads(rows)) {
    const cur = out.get(r.accountId)
    out.set(r.accountId, { count: (cur?.count ?? 0) + 1, last: cur && cur.last > r.createdAt ? cur.last : r.createdAt })
  }
  return out
}

/** Forms and chats customers sent in a period: not pitches, and not the owner or us trying it. */
export async function customerForms(accountId: string, from: Date, to?: Date): Promise<number> {
  const rows = await prisma.hlFormSubmission.findMany({
    where: { accountId, status: 'delivered', createdAt: { gte: from, ...(to ? { lt: to } : {}) } },
    select: { contact: { select: CONTACT } },
  })
  const contacts = new Map(rows.flatMap((r) => (r.contact ? [[r.contact.id, r.contact] as const] : [])))
  const kinds = new Map((await sortOut([...contacts.values()])).map((c) => [c.id, c.kind]))
  // A contact added by hand who then uses the form is a customer writing in.
  return rows.filter((r) => r.contact && ['lead', 'added'].includes(kinds.get(r.contact.id) ?? '')).length
}
