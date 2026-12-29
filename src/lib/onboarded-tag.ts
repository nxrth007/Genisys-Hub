/**
 * Tags the GHL contacts of clients who've filled out the onboarding form "onboarded", so Conversations can
 * show them in a view of their own (Alex, 2026-12-29: "Tags all current onboarded clients, and each new one
 * automatically"). Adds that one tag and touches nothing else: no contact is made, renamed or untagged.
 *
 * Off until switched on (POST /api/admin/onboarded-tag { action: 'on' }); then the scheduler tags each new
 * onboarding within minutes. State: AppSetting ghl.onboardedTag.on, and ghl.onboardedTag:<clientId>.
 */
import { addContactTags, getContact, getLocationTags, getLocationWorkflows, searchContacts } from '@/lib/ghl'
import { readProfile } from '@/lib/hl/accounts'
import { emailList, phoneList } from '@/lib/hl/phone'
import { prisma } from '@/lib/prisma'
import { TEAM_ALERT_PHONES } from '@/lib/team-sms'
import { atTheirDomain, isTagged, ONBOARDED_TAG, readTagRecord, tagDue, theirContacts, wantedContacts, type FoundContact, type TagRecord, type Wanted } from './onboarded-tag-plan'

/** Lead Genisys's GHL sub-account, where the team talks to clients. */
const VAULT_ENTRY = 'GHL Genisys Token'
const ON_KEY = 'ghl.onboardedTag.on'
const PREFIX = 'ghl.onboardedTag:'

const why = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 200)

/**
 * GHL allows 100 calls in 10 seconds, and the Hub's own texts to clients and to the team use the same
 * allowance: asking about everyone at once would make those fail. So these calls go out at most four a
 * second, and stop altogether for ten seconds when GHL says it's too many.
 */
const GAP_MS = 250
const TOO_MANY_WAIT_MS = 10_000
let nextSlot = 0
async function slowly<T>(call: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    const at = Math.max(Date.now(), nextSlot)
    nextSlot = at + GAP_MS
    if (at > Date.now()) await new Promise((r) => setTimeout(r, at - Date.now()))
    try {
      return await call()
    } catch (err) {
      if (attempt >= 3 || !/GHL API error 429\b/.test(why(err))) throw err
      nextSlot = Math.max(nextSlot, Date.now() + TOO_MANY_WAIT_MS)
    }
  }
}

type Onboarded = { id: string; name: string; want: Wanted }

/** Current clients (not archived, churned or denied) with an onboarding form. */
async function onboardedClients(): Promise<Onboarded[]> {
  const rows = await prisma.client.findMany({
    where: { archivedAt: null, lifecycle: { notIn: ['churned', 'denied'] }, intakes: { some: {} } },
    orderBy: { createdAt: 'desc' },
    select: {
      id: true,
      name: true,
      contactPhone: true,
      contactEmail: true,
      website: true,
      intakes: { select: { customerPhone: true, businessContact: true, leadEmail: true } },
      hlAccount: { select: { profile: true, numbers: { select: { number: true } } } },
    },
  })
  return rows.map((c) => {
    const p = readProfile(c.hlAccount?.profile)
    return {
      id: c.id,
      name: c.name,
      want: wantedContacts({
        phones: [c.contactPhone, ...c.intakes.flatMap((i) => [i.customerPhone, i.businessContact]), ...phoneList(p.notifyPhone)],
        emails: [c.contactEmail, ...c.intakes.map((i) => i.leadEmail), ...emailList(p.notifyEmail)],
        notTheirs: [...TEAM_ALERT_PHONES.map((t) => t.phone), ...(c.hlAccount?.numbers.map((n) => n.number) ?? [])],
        website: c.website,
      }),
    }
  })
}

/** Their contacts in GHL. Throws when GHL can't be asked, so "no answer" is never kept as "no contact". */
async function findTheirs(want: Wanted): Promise<FoundContact[]> {
  const found: FoundContact[] = []
  for (const q of [...want.phones.map((p) => `+1${p}`), ...want.emails]) found.push(...(await slowly(() => searchContacts(VAULT_ENTRY, q))))
  const exact = theirContacts(found, want)
  if (exact.length || !want.domain) return exact
  const domain = want.domain
  return atTheirDomain(await slowly(() => searchContacts(VAULT_ENTRY, domain)), domain)
}

async function records(): Promise<Map<string, TagRecord>> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { key: true, value: true } })
  const out = new Map<string, TagRecord>()
  for (const r of rows) {
    const rec = readTagRecord(r.value)
    if (rec) out.set(r.key.slice(PREFIX.length), rec)
  }
  return out
}

async function save(key: string, value: string): Promise<void> {
  await prisma.appSetting.upsert({ where: { key }, create: { key, value }, update: { value } })
}

const switchedOn = async () => (await prisma.appSetting.findUnique({ where: { key: ON_KEY } }))?.value === 'true'
export const setOnboardedTagging = (on: boolean) => save(ON_KEY, String(on))

/** Tag one client's contacts and keep what was done. */
async function tagClient(c: Onboarded, before: TagRecord | null): Promise<{ tagged: number; already: number }> {
  const theirs = await findTheirs(c.want)
  // One linked by hand (linkContact) isn't lost because the search still can't find it.
  if (!theirs.length && before?.contacts.length) return { tagged: 0, already: before.contacts.length }
  let tagged = 0
  for (const contact of theirs) {
    if (isTagged(contact)) continue
    await slowly(() => addContactTags(VAULT_ENTRY, contact.id, [ONBOARDED_TAG]))
    tagged++
  }
  const rec: TagRecord = { at: new Date().toISOString(), contacts: theirs.map((t) => t.id), tries: theirs.length ? 0 : (before?.tries ?? 0) + 1 }
  await save(PREFIX + c.id, JSON.stringify(rec))
  return { tagged, already: theirs.length - tagged }
}

/** Tag a contact a person picked for this client: one in GHL under a name and number the Hub doesn't have. */
export async function linkContact(clientId: string, contactId: string): Promise<{ client: string; contact: string; tagged: boolean }> {
  const client = (await onboardedClients()).find((c) => c.id === clientId)
  if (!client) throw new Error('That isn’t a current client with an onboarding form.')
  const { contact } = (await slowly(() => getContact(contactId, VAULT_ENTRY))) as { contact?: { id: string; firstName?: string | null; lastName?: string | null; tags?: string[] | null } }
  if (!contact?.id) throw new Error('GHL has no contact with that id.')
  const already = isTagged({ tags: contact.tags ?? [] })
  if (!already) await slowly(() => addContactTags(VAULT_ENTRY, contact.id, [ONBOARDED_TAG]))
  const rec: TagRecord = { at: new Date().toISOString(), contacts: [contact.id], tries: 0 }
  await save(PREFIX + client.id, JSON.stringify(rec))
  return { client: client.name, contact: [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim(), tagged: !already }
}

/** Run `work` over the list, a few at a time (`slowly` sets the pace). */
async function each<T>(list: T[], work: (x: T) => Promise<void>, atOnce = 4): Promise<void> {
  const left = [...list]
  await Promise.all(Array.from({ length: atOnce }, async () => {
    for (let x = left.shift(); x !== undefined; x = left.shift()) await work(x)
  }))
}

export type OnboardedPreview = {
  on: boolean
  /** Tags already there that read like it, and every workflow and when it last changed: what a new tag could set off. */
  similarTags: string[] | null
  workflows: { id: string; name: string; status: string; updatedAt: string | null }[] | null
  /** What GHL wouldn't say (a key without that permission): never read as "there are none". */
  unread: string[]
  clients: { id: string; name: string; contacts: { id: string; name: string; tagged: boolean }[]; error: string | null }[]
}

/** Who would be tagged. Changes nothing. */
export async function previewOnboardedTags(): Promise<OnboardedPreview> {
  const clients: OnboardedPreview['clients'] = []
  const unread: string[] = []
  const ask = <T>(what: string, p: Promise<T>) => p.catch((err) => (unread.push(`${what}: ${why(err)}`), null))
  const [on, tags, workflows, list] = await Promise.all([switchedOn(), ask('tags', getLocationTags(VAULT_ENTRY)), ask('workflows', getLocationWorkflows(VAULT_ENTRY)), onboardedClients()])
  await each(list, async (c) => {
    try {
      const theirs = await findTheirs(c.want)
      clients.push({ id: c.id, name: c.name, contacts: theirs.map((t) => ({ id: t.id, name: t.name, tagged: isTagged(t) })), error: null })
    } catch (err) {
      clients.push({ id: c.id, name: c.name, contacts: [], error: why(err) })
    }
  })
  return { on, similarTags: tags?.filter((t) => /onboard/i.test(t)) ?? null, workflows, unread, clients }
}

export type OnboardedRun = { clients: number; tagged: number; already: number; notFound: string[]; failed: { name: string; why: string }[] }

/** Tag these clients now (all of them when no ids are given), whatever was done before. */
export async function tagOnboarded(ids: string[] | null): Promise<OnboardedRun> {
  const [all, before] = await Promise.all([onboardedClients(), records()])
  const out: OnboardedRun = { clients: 0, tagged: 0, already: 0, notFound: [], failed: [] }
  await each(ids ? all.filter((c) => ids.includes(c.id)) : all, async (c) => {
    out.clients++
    try {
      const r = await tagClient(c, before.get(c.id) ?? null)
      out.tagged += r.tagged
      out.already += r.already
      if (!r.tagged && !r.already) out.notFound.push(c.name)
    } catch (err) {
      out.failed.push({ name: c.name, why: why(err) })
    }
  })
  return out
}

const EVERY_MS = 5 * 60_000
const PER_RUN = 10
let lastRun = 0
let running = false

/** Scheduler: every five minutes, tag clients who onboarded since. Only the live Hub, and only when it's on. */
export async function maybeTagOnboarded(now = Date.now()): Promise<number> {
  if (process.env.NODE_ENV !== 'production' || running || now - lastRun < EVERY_MS) return 0
  lastRun = now
  running = true
  try {
    if (!(await switchedOn())) return 0
    const [all, before] = await Promise.all([onboardedClients(), records()])
    let tagged = 0
    for (const c of all.filter((x) => tagDue(before.get(x.id) ?? null, now)).slice(0, PER_RUN)) {
      try {
        tagged += (await tagClient(c, before.get(c.id) ?? null)).tagged
      } catch (err) {
        console.warn(`[onboarded tag] ${c.name}: ${why(err)}`)
      }
    }
    return tagged
  } finally {
    running = false
  }
}
