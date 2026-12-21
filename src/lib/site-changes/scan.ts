import { prisma } from '@/lib/prisma'
import { getConversationMessages, getConversations } from '@/lib/ghl'
import { listConnectedAccounts, listMailIds, readMailBody, readMailHead } from '@/lib/gmail'
import { BudgetExceededError, ClaudeSession, FatalClaudeError } from '@/lib/seo/claude'
import { readProfile } from '@/lib/hl/accounts'
import { phoneOwners } from '@/lib/hl/photo-texts'
import { attachmentUrls, ghlTime, messagePage, ownerOf, phoneIndex, readConversation, type ConversationIn } from '@/lib/hl/photo-texts-plan'
import {
  CHANGE_SCHEMA,
  clientForEmail,
  clip,
  DAY_MS,
  draftsFrom,
  emailIndex,
  emailKey,
  htmlToText,
  isAutomated,
  isTeamEmail,
  itemText,
  mentionsSite,
  newPart,
  OVERLAP_MS,
  pruneSeenIds,
  readFrom,
  readSeenIds,
  rosterText,
  scanDue,
  SYSTEM,
  trivialText,
  type Attachment,
  type RosterRow,
  type ScanItem,
  type ScanSummary,
  type SeenIds,
  type TicketDraft,
} from './plan'

/**
 * Sites → Changes Board's scan (./plan.ts has the rules). Once a day from 7 AM New York time, and
 * when someone presses Scan now, it reads:
 *   - alex@leadgenisys.com's mail since the last scan (Gmail search, read-only), skipping mailings
 *     and robots, and mail from people who aren't clients unless it talks about a website;
 *   - the texts clients sent to Lead Genisys's GHL line (where Send Site Update tells them to text
 *     their changes), from phones that match exactly one client, as photo-texts matches them;
 * and asks Claude (the Hub's Anthropic key, a few cents a message) which of them ask for a change
 * to the client's website. Each change becomes a SiteChangeTicket in New. Nothing is sent to
 * anyone, nothing is marked read in Gmail, and no website is touched.
 */

const MAILBOX = 'alex@leadgenisys.com'
/** Lead Genisys's GHL sub-account: clients' replies to the team's texts land here. */
const SMS_VAULT_ENTRY = 'GHL Genisys Token'
const SUMMARY_KEY = 'siteChanges.lastScan'
const SEEN_KEY = 'siteChanges.seen'
const LEASE_KEY = 'siteChanges.lease'
/** A scan holds the lease this long; a deploy that cut one off frees it after. */
const LEASE_MS = 45 * 60_000
const MODEL = 'claude-opus-5-5'
/** Dollar caps per scan: the first one reads 30 days. */
const FIRST_BUDGET_USD = 15
const DAILY_BUDGET_USD = 4
/** Most emails looked at in one scan (newest first from Gmail; read oldest first). */
const MAX_EMAILS = 2000
/** Claude reads this many messages at once. */
const PARALLEL = 4
/** Earlier texts shown with new ones, for context. */
const EARLIER_TEXTS = 12
const GONE = ['churned', 'denied']

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

export async function lastScan(): Promise<ScanSummary | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: SUMMARY_KEY } })
  try {
    const v = JSON.parse(row?.value ?? '') as ScanSummary
    return v && typeof v.at === 'string' ? v : null
  } catch {
    return null
  }
}

/** Whether a scan is running now (by anyone, in any process), and since when. */
export async function scanRunning(): Promise<{ since: string; by: string } | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: LEASE_KEY } })
  const [until, since, by] = (row?.value ?? '').split('|')
  return until && until > new Date().toISOString() ? { since: since ?? '', by: by ?? '' } : null
}

/** Take the lease, or null when another scan holds it. ISO strings compare in time order. */
async function takeLease(by: string): Promise<boolean> {
  const now = new Date()
  const value = `${new Date(now.getTime() + LEASE_MS).toISOString()}|${now.toISOString()}|${by.replace(/\|/g, ' ')}`
  const taken = await prisma.appSetting.updateMany({ where: { key: LEASE_KEY, value: { lt: now.toISOString() } }, data: { value } })
  if (taken.count) return true
  try {
    await prisma.appSetting.create({ data: { key: LEASE_KEY, value } })
    return true
  } catch {
    return false
  }
}

const freeLease = () => prisma.appSetting.update({ where: { key: LEASE_KEY }, data: { value: '' } }).catch(() => null)

// ---------------------------------------------------------------------------
// Who's who
// ---------------------------------------------------------------------------

type Directory = {
  roster: RosterRow[]
  names: Map<string, string>
  emails: ReturnType<typeof emailIndex>
  phones: ReturnType<typeof phoneIndex>
  accountClient: Map<string, string>
}

/** The clients on the Sites page (live client, live Genisys OS sub-account), their emails and phones. */
async function directory(): Promise<Directory> {
  const [clients, owners] = await Promise.all([
    prisma.client.findMany({
      where: { archivedAt: null, lifecycle: { notIn: GONE }, hlAccount: { is: { archivedAt: null } } },
      select: {
        id: true,
        name: true,
        siteUrl: true,
        contactName: true,
        contactEmail: true,
        hlAccount: { select: { id: true, profile: true } },
        intakes: { select: { leadEmail: true } },
      },
      orderBy: { name: 'asc' },
    }),
    phoneOwners(),
  ])
  const accountClient = new Map<string, string>()
  for (const c of clients) if (c.hlAccount) accountClient.set(c.hlAccount.id, c.id)
  return {
    roster: clients.map((c) => ({ id: c.id, name: c.name, person: c.contactName, site: c.siteUrl })),
    names: new Map(clients.map((c) => [c.id, c.name])),
    emails: emailIndex(
      clients.map((c) => ({
        clientId: c.id,
        emails: [c.contactEmail, readProfile(c.hlAccount?.profile).notifyEmail, ...c.intakes.map((i) => i.leadEmail)],
        siteUrl: c.siteUrl,
      })),
    ),
    phones: phoneIndex(owners.owners, owners.notOwner),
    accountClient,
  }
}

// ---------------------------------------------------------------------------
// Reading email
// ---------------------------------------------------------------------------

async function emailItems(from: number, seen: SeenIds, dir: Directory, errors: string[]): Promise<ScanItem[]> {
  const accounts = await listConnectedAccounts()
  if (!accounts.some((a) => a.email.toLowerCase() === MAILBOX)) {
    errors.push(`${MAILBOX} isn’t connected to the Hub’s Gmail (Settings → Gmail), so email wasn’t read.`)
    return []
  }
  const q = `after:${Math.floor(from / 1000)} -from:me -in:spam -in:trash -in:chats -category:promotions -category:social -category:forums`
  const ids = (await listMailIds(MAILBOX, q, MAX_EMAILS)).filter((m) => seen[`email:${m.id}`] === undefined)
  const items: ScanItem[] = []
  await eachAtOnce(ids, 8, async ({ id }) => {
    try {
      const head = await readMailHead(MAILBOX, id)
      const fromEmail = emailKey(head.from)
      const clientId = clientForEmail(dir.emails, head.from)
      const team = isTeamEmail(fromEmail)
      if (!clientId && isAutomated({ from: head.from, listUnsubscribe: head.listUnsubscribe, precedence: head.precedence, autoSubmitted: head.autoSubmitted })) {
        seen[`email:${id}`] = Date.now()
        return
      }
      // A known client's mail is always read; anyone else's only when it talks about a website.
      if (!clientId && !mentionsSite(`${head.subject}\n${head.snippet}`)) {
        seen[`email:${id}`] = Date.now()
        return
      }
      const body = await readMailBody(MAILBOX, id)
      const words = newPart(body.text || htmlToText(body.html)) || head.snippet
      items.push({
        source: 'email',
        anchor: id,
        threadRef: head.threadId,
        clientId,
        fromLabel: head.from.trim() || fromEmail,
        receivedAt: head.date.toISOString(),
        subject: head.subject.trim() || null,
        body: clip(words),
        earlier: [],
        attachments: body.files.map((f): Attachment => ({ name: f.name, mime: f.mime, gmail: { messageId: id, attachmentId: f.attachmentId } })),
        team,
        keys: [`email:${id}`],
      })
    } catch (err) {
      errors.push(`Email ${id} couldn’t be read: ${message(err)}`)
    }
  })
  return items
}

/** Run `fn` over `list`, `n` at a time. */
async function eachAtOnce<T>(list: T[], n: number, fn: (x: T) => Promise<void>): Promise<void> {
  let next = 0
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (next < list.length) await fn(list[next++])
  }))
}

// ---------------------------------------------------------------------------
// Reading texts
// ---------------------------------------------------------------------------

type Text = { id: string; at: number; inbound: boolean; body: string; attachments: string[] }

const isText = (m: Record<string, unknown>) => /^TYPE_(SMS|MMS)$/i.test(String(m.messageType ?? '')) || m.type === 2

function readText(raw: unknown): Text | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Record<string, unknown>
  const id = typeof m.id === 'string' ? m.id.trim() : ''
  const at = ghlTime(m.dateAdded)
  if (!id || at === null || !isText(m)) return null
  return { id, at, inbound: m.direction === 'inbound', body: typeof m.body === 'string' ? m.body.trim() : '', attachments: attachmentUrls(m.attachments) }
}

/** The line's conversations active since `from`, most recent first. */
async function conversationsSince(from: number): Promise<ConversationIn[]> {
  const out = new Map<string, ConversationIn>()
  let cursor: string | undefined
  for (let page = 0; page < 10; page++) {
    const res = (await getConversations(SMS_VAULT_ENTRY, { limit: 100, cursor })) as { conversations?: unknown[] }
    const list = (res.conversations ?? []).map(readConversation).filter((c): c is ConversationIn => !!c)
    for (const c of list) if (!out.has(c.id)) out.set(c.id, c)
    const oldest = Math.min(...list.map((c) => c.lastAt ?? -Infinity))
    if (list.length < 100 || !(oldest > from)) break
    cursor = String(oldest)
  }
  return [...out.values()].filter((c) => c.lastAt !== null && c.lastAt >= from)
}

/** A conversation's texts back to a little before `from` (for context), oldest first. */
async function textsSince(conversationId: string, from: number): Promise<Text[]> {
  const out: Text[] = []
  let before: string | undefined
  for (let page = 0; page < 6; page++) {
    const { messages, next } = messagePage(await getConversationMessages(conversationId, SMS_VAULT_ENTRY, 50, before))
    const texts = messages.map(readText).filter((t): t is Text => !!t)
    out.push(...texts)
    const oldest = Math.min(...texts.map((t) => t.at))
    if (!next || !(oldest > from - 7 * DAY_MS)) break
    before = next
  }
  return out.sort((a, b) => a.at - b.at)
}

async function textItems(from: number, seen: SeenIds, dir: Directory, errors: string[]): Promise<ScanItem[]> {
  const items: ScanItem[] = []
  let convs: ConversationIn[]
  try {
    convs = await conversationsSince(from)
  } catch (err) {
    errors.push(`GHL’s conversations couldn’t be read: ${message(err)}`)
    return []
  }
  for (const conv of convs) {
    const accountId = ownerOf(dir.phones, conv.phone)
    const clientId = accountId ? dir.accountClient.get(accountId) : undefined
    if (!clientId) continue
    try {
      const texts = await textsSince(conv.id, from)
      const fresh = texts.filter((t) => t.inbound && t.at >= from && seen[`text:${t.id}`] === undefined)
      if (!fresh.length) continue
      // Pictures with no words are the photo feed's (src/lib/hl/photo-texts.ts); "ok"/"thanks" say nothing.
      const worded = fresh.filter((t) => t.body && !trivialText(t.body))
      if (!worded.length) {
        for (const t of fresh) seen[`text:${t.id}`] = Date.now()
        continue
      }
      const first = fresh[0].at
      const earlier = texts
        .filter((t) => t.at < first && t.body)
        .slice(-EARLIER_TEXTS)
        .map((t) => ({ from: t.inbound ? ('client' as const) : ('agency' as const), at: new Date(t.at).toISOString().slice(0, 16).replace('T', ' '), text: clip(t.body, 600) }))
      const photos = fresh.flatMap((t) => t.attachments)
      const last = fresh[fresh.length - 1]
      items.push({
        source: 'text',
        anchor: last.id,
        threadRef: conv.id,
        clientId,
        fromLabel: conv.phone ?? 'their phone',
        receivedAt: new Date(last.at).toISOString(),
        subject: null,
        body: clip(fresh.map((t) => `[${new Date(t.at).toISOString().slice(0, 16).replace('T', ' ')}] ${t.body || '(a photo)'}`).join('\n')),
        earlier,
        attachments: photos.map((url, i): Attachment => ({ name: `Texted photo ${i + 1}`, mime: 'image/*', url })),
        team: false,
        keys: fresh.map((t) => `text:${t.id}`),
      })
    } catch (err) {
      // Not marked seen: read again next time.
      errors.push(`GHL conversation ${conv.id} couldn’t be read: ${message(err)}`)
    }
  }
  return items
}

// ---------------------------------------------------------------------------
// The scan
// ---------------------------------------------------------------------------

async function openTickets(clientId: string | null): Promise<{ number: number; summary: string }[]> {
  if (!clientId) return []
  return prisma.siteChangeTicket.findMany({
    where: { clientId, status: { in: ['new', 'todo', 'working', 'review'] } },
    select: { number: true, summary: true },
    orderBy: { number: 'asc' },
    take: 30,
  })
}

async function saveDrafts(drafts: TicketDraft[]): Promise<number> {
  if (!drafts.length) return 0
  const at = new Date().toISOString()
  const r = await prisma.siteChangeTicket.createMany({
    data: drafts.map((d) => ({
      clientId: d.clientId,
      clientGuess: d.clientGuess,
      status: 'new',
      summary: d.summary,
      details: d.details,
      page: d.page,
      kind: d.kind,
      quote: d.quote,
      original: d.original,
      source: d.source,
      sourceKey: d.sourceKey,
      threadRef: d.threadRef,
      fromLabel: d.fromLabel,
      receivedAt: new Date(d.receivedAt),
      attachments: d.attachments,
      confidence: d.confidence,
      caution: d.caution,
      createdBy: 'scan',
      history: [{ at, by: 'scan', what: `found in ${d.source === 'email' ? 'an email' : 'a text'} from ${d.fromLabel}` }],
    })),
    skipDuplicates: true,
  })
  return r.count
}

export type ScanStart = { started: true } | { started: false; reason: string }

/** Start a scan unless one is running. `wait` runs it to the end (the scheduler); else it carries on in the background. */
export async function startScan(by: string, o: { wait?: boolean } = {}): Promise<ScanStart> {
  if (!(await takeLease(by))) return { started: false, reason: 'A scan is already running.' }
  const run = runScan(by)
    .catch(async (err) => {
      console.error('[site changes] scan failed:', err)
      const prev = await lastScan().catch(() => null)
      await saveSummary({
        at: new Date().toISOString(),
        by,
        from: prev?.from ?? new Date().toISOString(),
        nextFrom: prev?.nextFrom ?? new Date(Date.now() - OVERLAP_MS).toISOString(),
        partial: true,
        emails: 0,
        texts: 0,
        read: 0,
        tickets: 0,
        costUsd: 0,
        errors: [`The scan stopped: ${message(err)}`],
      }).catch(() => null)
    })
    .finally(freeLease)
  if (o.wait) await run
  return { started: true }
}

const saveSummary = (s: ScanSummary) => {
  const value = JSON.stringify(s)
  return prisma.appSetting.upsert({ where: { key: SUMMARY_KEY }, create: { key: SUMMARY_KEY, value }, update: { value } })
}

async function runScan(by: string): Promise<ScanSummary> {
  const now = Date.now()
  const prev = await lastScan()
  const nextFromPrev = prev ? Date.parse(prev.nextFrom) : NaN
  const from = readFrom(Number.isNaN(nextFromPrev) ? null : nextFromPrev, now)
  const seenRow = await prisma.appSetting.findUnique({ where: { key: SEEN_KEY } })
  const seen = readSeenIds(seenRow?.value)
  const errors: string[] = []
  const dir = await directory()

  const [emails, texts] = await Promise.all([
    emailItems(from, seen, dir, errors).catch((err) => {
      errors.push(`Email couldn’t be read: ${message(err)}`)
      return [] as ScanItem[]
    }),
    textItems(from, seen, dir, errors),
  ])
  const items = [...emails, ...texts].sort((a, b) => a.receivedAt.localeCompare(b.receivedAt))

  const session = await ClaudeSession.open({ model: MODEL, budgetUsd: prev ? DAILY_BUDGET_USD : FIRST_BUDGET_USD })
  const context = `The agency's clients (id | business | person | website):\n${rosterText(dir.roster)}`
  const rosterIds = new Set(dir.roster.map((r) => r.id))
  let tickets = 0
  let read = 0
  let stopped: { at: string; why: string } | null = null
  const done = new Set<number>()

  // A few at a time, oldest first; a ticket's number follows the order they finish in.
  let next = 0
  const worker = async () => {
    while (!stopped && next < items.length) {
      const i = next++
      const item = items[i]
      try {
        const answer = await session.structured({
          label: `site changes ${item.source} ${item.anchor}`,
          system: SYSTEM,
          context,
          task: itemText(item, item.clientId ? (dir.names.get(item.clientId) ?? null) : null, await openTickets(item.clientId)),
          schema: CHANGE_SCHEMA,
          effort: 'low',
          maxTokens: 8000,
        })
        // Awaited first: `tickets += await …` would read the total before the wait and lose another worker's count.
        const made = await saveDrafts(draftsFrom(item, answer, rosterIds))
        tickets += made
        for (const k of item.keys) seen[k] = Date.now()
        read++
        done.add(i)
      } catch (err) {
        if (err instanceof BudgetExceededError || err instanceof FatalClaudeError) {
          if (!stopped) stopped = { at: item.receivedAt, why: message(err) }
          return
        }
        errors.push(`Claude couldn’t read ${item.source === 'email' ? 'an email' : 'texts'} from ${item.fromLabel}: ${message(err)}`)
      }
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))

  // Where the next scan starts: from the first message Claude didn't read (the cap, an error), else
  // this scan's start less the overlap. What was read is in `seen`, so it isn't read twice.
  const firstUnread = items.findIndex((_, i) => !done.has(i))
  const halted = stopped as { at: string; why: string } | null
  if (halted) errors.push(`Stopped early: ${halted.why}`)
  const nextFrom = Math.min(now - OVERLAP_MS, firstUnread >= 0 ? Date.parse(items[firstUnread].receivedAt) - 60_000 : Infinity)
  const value = JSON.stringify(pruneSeenIds(seen, now))
  await prisma.appSetting.upsert({ where: { key: SEEN_KEY }, create: { key: SEEN_KEY, value }, update: { value } })
  const summary: ScanSummary = {
    at: new Date().toISOString(),
    by,
    from: new Date(from).toISOString(),
    nextFrom: new Date(nextFrom).toISOString(),
    partial: firstUnread >= 0,
    emails: emails.length,
    texts: texts.length,
    read,
    tickets,
    costUsd: session.spentUsd,
    errors: errors.slice(0, 20),
  }
  await saveSummary(summary)
  console.log(`[site changes] scan by ${by}: ${emails.length} email(s) + ${texts.length} text thread(s) read by Claude, ${tickets} new ticket(s), $${session.spentUsd.toFixed(2)}${errors.length ? `, ${errors.length} problem(s)` : ''}`)
  return summary
}

let checkedAt = 0

/** The scheduler's daily run: live Hub only, from 7 AM New York time, once a day. */
export async function maybeScanSiteChanges(now = Date.now()): Promise<void> {
  if (process.env.NODE_ENV !== 'production') return
  // Checked every 10 minutes at most: a read of one setting.
  if (now - checkedAt < 10 * 60_000) return
  checkedAt = now
  const prev = await lastScan()
  const lastAt = prev ? Date.parse(prev.at) : NaN
  if (!scanDue(Number.isNaN(lastAt) ? null : lastAt, now)) return
  await startScan('daily scan', { wait: true })
}
