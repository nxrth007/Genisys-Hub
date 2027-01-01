/**
 * Who hears about a support ticket: Alex and Ethan get one text per new ticket, and one reminder when it has
 * waited a full business day. The client gets an email and a text when we answer, the text only between 8 AM
 * and 8 PM where they are. Neither text carries the conversation. Only the live Hub sends any of it.
 */
import { prisma } from '@/lib/prisma'
import { sendEmail } from '@/lib/gmail'
import { digits10, EMAIL_RE } from '@/lib/gbp-plan'
import { readProfile } from '@/lib/hl/accounts'
import { lockedOut } from '@/lib/hl/open-account'
import { ownerContact, prettyPhone, SITE_UPDATE_EMAIL_FROM } from '@/lib/hl/site-update-plan'
import { publicBase } from '@/lib/hl/twilio'
import { textFromTeamLine } from '@/lib/stripe-signup-alerts'
import { TEAM_ALERT_PHONES, textTeam } from '@/lib/team-sms'
import { clientTextHours, newTicketText, reminderDue, reminderText, replyEmail, replySubject, replyText } from './plan'

const live = () => process.env.NODE_ENV === 'production'
const why = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ').slice(0, 160)

const teamLink = (number?: number) => `${publicBase()}/tickets${number ? `/${number}` : ''}`
export const clientLink = (accountId: string, number: number) => `${publicBase()}/genisys-os/${accountId}/support?ticket=${number}`

// ---------------------------------------------------------------------------
// Alex and Ethan
// ---------------------------------------------------------------------------

/** One text per ticket: claimed before it goes, so two copies of this can't both send it. */
export async function tellTeam(ticketId: string): Promise<void> {
  if (!live()) return
  const claimed = await prisma.supportTicket.updateMany({ where: { id: ticketId, teamTextedAt: null }, data: { teamTextedAt: new Date() } })
  if (!claimed.count) return
  const t = await prisma.supportTicket.findUnique({ where: { id: ticketId }, include: { messages: { orderBy: { createdAt: 'asc' }, take: 1, include: { _count: { select: { photos: true } } } } } })
  if (!t) return
  await textTeam(newTicketText({ number: t.number, business: t.business, category: t.category, body: t.messages[0]?.body ?? '', photos: t.messages[0]?._count.photos ?? 0, link: teamLink(t.number) }), 'Support ticket')
}

async function remind(now: Date): Promise<number> {
  const waiting = await prisma.supportTicket.findMany({ where: { status: { not: 'done' }, waitingSince: { not: null } }, orderBy: { waitingSince: 'asc' }, select: { id: true, number: true, business: true, status: true, waitingSince: true, remindedAt: true } })
  const due: { number: number; business: string; waitingSince: Date }[] = []
  for (const t of waiting) {
    if (!t.waitingSince || !reminderDue(t, now)) continue
    const claimed = await prisma.supportTicket.updateMany({ where: { id: t.id, remindedAt: t.remindedAt }, data: { remindedAt: now } })
    if (claimed.count) due.push({ number: t.number, business: t.business, waitingSince: t.waitingSince })
  }
  if (due.length) await textTeam(reminderText(due, { now, link: teamLink(due.length === 1 ? due[0].number : undefined) }), 'Support reminder')
  return due.length
}

// ---------------------------------------------------------------------------
// The client
// ---------------------------------------------------------------------------

export type Recipient = { name: string; firstName: string; email: string | null; phone: string | null; /** Churned: they can't sign in to read it. */ locked: boolean }
type TicketWho = { accountId: string | null; clientId: string | null; byStaff: boolean; openedByEmail: string; openedByName: string | null }

/**
 * Who an answer goes to: the person who wrote, at the email they sign in with and the phone on their staff
 * record. When Genisys added the ticket for them, or that login has no phone, the owner. Never one of our own
 * phones or the business's own line.
 */
export async function recipientFor(t: TicketWho): Promise<Recipient> {
  const [account, client] = await Promise.all([
    t.accountId
      ? prisma.hlAccount.findUnique({
          where: { id: t.accountId },
          select: { profile: true, numbers: { select: { number: true } }, members: { where: { user: { email: { equals: t.openedByEmail, mode: 'insensitive' } } }, take: 1, select: { staffId: true, user: { select: { name: true } } } } },
        })
      : null,
    t.clientId
      ? prisma.client.findUnique({
          where: { id: t.clientId },
          select: { lifecycle: true, contactName: true, contactPhone: true, contactEmail: true, intakes: { orderBy: { receivedAt: 'desc' }, take: 1, select: { fullName: true, customerPhone: true, leadEmail: true } } },
        })
      : null,
  ])
  const notOwner = [...TEAM_ALERT_PHONES.map((p) => p.phone), ...(account?.numbers.map((n) => n.number) ?? [])]
  const owner = ownerContact({
    profile: readProfile(account?.profile),
    contactName: client?.contactName ?? null,
    contactPhone: client?.contactPhone ?? null,
    contactEmail: client?.contactEmail ?? null,
    intake: client?.intakes[0] ?? null,
    notOwner,
  })
  const locked = lockedOut(client)
  const ownersOwn = { name: owner.name || owner.firstName, firstName: owner.firstName, email: owner.email, phone: owner.phone, locked }
  const login = account?.members[0]
  if (t.byStaff || !login) return ownersOwn
  const staff = login.staffId ? await prisma.hlRecord.findUnique({ where: { id: login.staffId }, select: { data: true } }) : null
  const raw = staff?.data && typeof staff.data === 'object' && !Array.isArray(staff.data) ? (staff.data as { phone?: unknown }).phone : null
  const own = digits10(typeof raw === 'string' ? raw : '')
  const theirs = own.length === 10 && !notOwner.some((n) => digits10(n) === own) ? own : null
  const name = login.user.name ?? t.openedByName ?? ''
  return { name: name || t.openedByEmail, firstName: name.trim().split(/\s+/)[0] ?? '', email: EMAIL_RE.test(t.openedByEmail) ? t.openedByEmail : owner.email, phone: theirs ?? owner.phone, locked }
}

const HOUR = 3_600_000
const TEXTED = 'Texted '

async function sendText(to: Recipient, t: { accountId: string; number: number; status: string }): Promise<string> {
  const out = await textFromTeamLine({ to: `+1${to.phone}`, message: replyText({ number: t.number, firstName: to.firstName, status: t.status, link: clientLink(t.accountId, t.number) }), firstName: to.firstName || null, lastName: null })
  return out.sent ? `${TEXTED}${prettyPhone(to.phone!)}` : `The text didn’t go: ${out.why}`
}

/** Email and text the client about our answer, and keep on the message how each went. Never throws: the answer is already on their ticket. */
export async function tellClient(messageId: string, now = new Date()): Promise<void> {
  try {
    const m = await prisma.supportMessage.findUnique({ where: { id: messageId }, include: { _count: { select: { photos: true } }, ticket: { include: { account: { select: { timezone: true } } } } } })
    if (!m || m.side !== 'team' || !m.ticket.accountId) return
    const t = { ...m.ticket, accountId: m.ticket.accountId }
    if (!live()) {
      await prisma.supportMessage.update({ where: { id: m.id }, data: { emailState: 'Not emailed: only the live Hub writes to clients', textState: null } })
      return
    }
    const to = await recipientFor(t)
    const email = async (): Promise<string> => {
      if (!to.email) return 'No email: there’s no address for them'
      try {
        await sendEmail({
          accountEmail: SITE_UPDATE_EMAIL_FROM,
          fromName: 'Genisys Support',
          to: to.email,
          subject: replySubject(t),
          body: replyEmail({ number: t.number, firstName: to.firstName, category: t.category, body: m.body, photos: m._count.photos, link: clientLink(t.accountId, t.number) }),
        })
        return `Emailed ${to.email}`
      } catch (err) {
        return `The email didn’t go: ${why(err)}`
      }
    }
    const text = async (): Promise<{ textState: string; textHeld?: boolean }> => {
      if (to.locked) return { textState: 'No text: this client is churned and can’t sign in' }
      if (!to.phone) return { textState: 'No text: there’s no phone for them' }
      // Three quick answers in a row are one text, until they've opened the ticket.
      const lately = await prisma.supportMessage.findFirst({
        where: { ticketId: t.id, id: { not: m.id }, side: 'team', textState: { startsWith: TEXTED }, createdAt: { gte: new Date(Math.max(now.getTime() - HOUR, t.clientReadAt?.getTime() ?? 0)) } },
        select: { id: true },
      })
      if (lately) return { textState: 'Not texted again: they haven’t opened the last one yet' }
      if (!clientTextHours(now, t.account?.timezone)) return { textState: 'The text goes at 8 AM their time', textHeld: true }
      return { textState: await sendText(to, t) }
    }
    const [emailState, texted] = await Promise.all([email(), text()])
    await prisma.supportMessage.update({ where: { id: m.id }, data: { emailState, ...texted } })
  } catch (err) {
    console.error('[support] telling the client failed:', err)
    await prisma.supportMessage.update({ where: { id: messageId }, data: { emailState: `They may not have been told: ${why(err)}` } }).catch(() => undefined)
  }
}

/** Texts kept for the client's morning: one per ticket, and none when they've opened it since. */
async function heldTexts(now: Date): Promise<number> {
  const held = await prisma.supportMessage.findMany({ where: { textHeld: true }, orderBy: { createdAt: 'desc' }, take: 100, include: { ticket: { include: { account: { select: { timezone: true } } } } } })
  const done = new Set<string>()
  let sent = 0
  for (const m of held) {
    const t = m.ticket
    if (t.accountId && !clientTextHours(now, t.account?.timezone)) continue
    // Claimed first: a crash in between loses one text, never sends two.
    const claimed = await prisma.supportMessage.updateMany({ where: { id: m.id, textHeld: true }, data: { textHeld: false } })
    if (!claimed.count) continue
    let textState = 'No text needed: another one covers it'
    if (!done.has(t.id)) {
      done.add(t.id)
      if (!t.accountId) textState = 'No text: their sub-account is gone'
      else if (t.clientReadAt && t.clientReadAt >= m.createdAt) textState = 'No text needed: they opened it first'
      else {
        const to = await recipientFor(t)
        textState = to.locked || !to.phone ? 'No text: there’s no phone for them, or they can’t sign in' : await sendText(to, { ...t, accountId: t.accountId })
        if (textState.startsWith(TEXTED)) sent++
      }
    }
    await prisma.supportMessage.update({ where: { id: m.id }, data: { textState } })
  }
  return sent
}

const EVERY_MS = 5 * 60_000
let last = 0
let running = false

/** The scheduler's tick: held texts and the reminders, every five minutes on the live Hub. */
export async function maybeRunSupport(now = Date.now()): Promise<{ texts: number; reminded: number } | null> {
  if (!live() || running || now - last < EVERY_MS) return null
  last = now
  running = true
  try {
    const at = new Date(now)
    return { texts: await heldTexts(at), reminded: await remind(at) }
  } finally {
    running = false
  }
}
