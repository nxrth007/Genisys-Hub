import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Photos a client texts to Lead Genisys's GHL line, put on their website after a Yes
// (src/lib/hl/photo-texts-plan.ts, photo-texts.ts, the Office's Forge question). Nothing here
// reaches GHL, the network or a real database: GHL, fetch and Prisma are stand-ins.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A src module, with stand-ins for the imports named in `stubs`; the rest load for real (pure modules). */
function loadTs(absPath, stubs = {}, cache = new Map()) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (Object.hasOwn(stubs, id)) return stubs[id]
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path, stubs, cache) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/hl/photo-texts-plan.ts'))
const mapping = loadTs(join(root, 'src/lib/office/mapping.ts'))

const NOW = new Date('2026-11-28T22:00:00Z')
const MIN = 60_000
const ago = (min) => new Date(NOW.getTime() - min * MIN).toISOString()
const jpg = (n) => `https://storage.googleapis.com/msgsndr/loc1/media/photo-${n}.jpeg`

// ---- which texts count ----

test('attachments: link strings and { url } objects, https only, each once', () => {
  assert.deepEqual(plan.attachmentUrls([jpg(1), { url: jpg(2) }, { fileUrl: jpg(3) }, jpg(1), 'http://x.test/a.jpg', null, 4, { name: 'x' }]), [jpg(1), jpg(2), jpg(3)])
  assert.deepEqual(plan.attachmentUrls(undefined), [])
  assert.deepEqual(plan.attachmentUrls('https://x.test/a.jpg'), [])
})

test('a picture is a JPEG, PNG or WebP link, or one with no extension (its bytes are checked later)', () => {
  for (const u of [jpg(1), 'https://x.test/a.JPG', 'https://x.test/a.png', 'https://x.test/a.webp', 'https://x.test/media/abc123', 'https://x.test/a.jpg?X-Amz-Signature=abc.mp4']) assert.equal(plan.isPictureUrl(u), true, u)
  for (const u of ['https://x.test/a.mp4', 'https://x.test/a.mov', 'https://x.test/a.gif', 'https://x.test/a.heic', 'https://x.test/card.vcf', 'https://x.test/a.pdf', 'https://x.test/a.3gp', 'not a link']) assert.equal(plan.isPictureUrl(u), false, u)
})

test('only the client’s own texts count: never ours, never an email, call, Facebook or chat, never before the lookback', () => {
  const since = NOW.getTime() - plan.LOOKBACK_MS
  const messages = [
    { id: 'm3', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(5), attachments: [jpg(3)] },
    { id: 'm1', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(20), body: '', attachments: [jpg(1), { url: jpg(2) }, 'https://x.test/clip.mp4'] },
    { id: 'old-shape', direction: 'inbound', type: 2, dateAdded: ago(6), attachments: [jpg(4)] },
    { id: 'out', direction: 'outbound', messageType: 'TYPE_SMS', dateAdded: ago(4), attachments: [jpg(9)] },
    { id: 'mail', direction: 'inbound', messageType: 'TYPE_EMAIL', dateAdded: ago(4), attachments: [jpg(8)] },
    { id: 'call', direction: 'inbound', messageType: 'TYPE_CALL', dateAdded: ago(4), attachments: ['https://x.test/recording/abc'] },
    { id: 'fb', direction: 'inbound', messageType: 'TYPE_FACEBOOK', dateAdded: ago(4), attachments: [jpg(10)] },
    { id: 'chat', direction: 'inbound', messageType: 'TYPE_LIVE_CHAT', dateAdded: ago(4), attachments: [jpg(11)] },
    { id: 'old', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: new Date(since - MIN).toISOString(), attachments: [jpg(7)] },
    { id: 'text', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(3), body: 'thanks!' },
    { direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(3), attachments: [jpg(6)] },
  ]
  const found = plan.photosInMessages(messages, since)
  assert.deepEqual(
    found.map((f) => [f.messageId, f.index, f.url]),
    [
      ['m1', 0, jpg(1)],
      ['m1', 1, jpg(2)],
      ['old-shape', 0, jpg(4)],
      ['m3', 0, jpg(3)],
    ],
    'oldest first; the video keeps its place among the attachments but is not a photo',
  )
  assert.equal(found[0].at, ago(20))
  assert.deepEqual(plan.messagesOf({ messages: { messages: [1, 2] } }), [1, 2])
  assert.deepEqual(plan.messagesOf({ messages: [3] }), [3])
  assert.deepEqual(plan.messagesOf(null), [])
  // GHL's pages: the id to ask for the next (older) page, only while it says there is one.
  assert.deepEqual(plan.messagePage({ messages: { lastMessageId: 'm9', nextPage: true, messages: [{ id: 'm9' }] } }), { messages: [{ id: 'm9' }], next: 'm9' })
  assert.deepEqual(plan.messagePage({ messages: { lastMessageId: 'm9', nextPage: false, messages: [] } }), { messages: [], next: null })
  assert.deepEqual(plan.messagePage({ messages: [{ id: 'x' }] }), { messages: [{ id: 'x' }], next: null })
  assert.equal(plan.oldestAt([{ dateAdded: ago(1) }, { dateAdded: ago(9) }, { dateAdded: 'nope' }]), NOW.getTime() - 9 * MIN)
  assert.equal(plan.oldestAt([]), null)
  assert.equal(plan.ghlTime(1764367200000), 1764367200000)
  assert.equal(plan.ghlTime('1764367200000'), 1764367200000)
  assert.equal(plan.ghlTime(ago(1)), NOW.getTime() - MIN)
  assert.equal(plan.ghlTime('soon'), null)
})

// ---- whose they are ----

test('a phone is matched to exactly one client, however it was typed; team phones and the Hub’s numbers never are', () => {
  const index = plan.phoneIndex(
    [
      { accountId: 'sam', phones: ['(603) 555-1234', null, '+1 603 555 1234'] },
      { accountId: 'dana', phones: ['571-276-7875 and 301-928-2611', '+16034185315'] },
      { accountId: 'dup1', phones: ['603-555-9999'] },
      { accountId: 'dup2', phones: ['6035559999'] },
      { accountId: 'biz', phones: ['+18555550100'] },
    ],
    ['+16034185315', '+18555550100'],
  )
  assert.equal(plan.ownerOf(index, '+16035551234'), 'sam')
  assert.equal(plan.ownerOf(index, '3019282611'), 'dana', 'the second number in a two-number answer')
  assert.equal(plan.ownerOf(index, '+15712767875'), 'dana')
  assert.equal(plan.ownerOf(index, '+16035559999'), null, 'on two clients’ records: never guessed')
  assert.equal(plan.ownerOf(index, '+16034185315'), null, 'Alex’s own phone, even on a client record')
  assert.equal(plan.ownerOf(index, '+18555550100'), null, 'a business line the Hub runs')
  assert.equal(plan.ownerOf(index, null), null)
})

test('a conversation is read when a client’s has a newer message than the last read, inside the lookback', () => {
  const index = plan.phoneIndex([{ accountId: 'sam', phones: ['+16035551234'] }], [])
  const t = NOW.getTime()
  const convs = [
    { id: 'c-new', phone: '+16035551234', lastAt: t - 5 * MIN },
    { id: 'c-seen', phone: '+16035551234', lastAt: t - 50 * MIN },
    { id: 'c-moved', phone: '(603) 555-1234', lastAt: t - 2 * MIN },
    { id: 'c-old', phone: '+16035551234', lastAt: t - plan.LOOKBACK_MS - MIN },
    { id: 'c-stranger', phone: '+16175550000', lastAt: t - MIN },
    { id: 'c-nodate', phone: '+16035551234', lastAt: null },
  ]
  const seen = { 'c-seen': t - 50 * MIN, 'c-moved': t - 30 * MIN }
  assert.deepEqual(
    plan.conversationsToRead(convs, seen, index, t).map((x) => [x.conv.id, x.accountId]),
    [
      ['c-new', 'sam'],
      ['c-moved', 'sam'],
    ],
  )
  assert.deepEqual(plan.readConversation({ id: 'c1', phone: '+16035551234', lastMessageDate: 1764367200000 }), { id: 'c1', phone: '+16035551234', lastAt: 1764367200000 })
  assert.equal(plan.readConversation({ phone: 'x' }), null)
  assert.deepEqual(plan.readSeen('{"a":5,"b":"x"}'), { a: 5 })
  assert.deepEqual(plan.readSeen('nope'), {})
  assert.deepEqual(plan.pruneSeen({ a: t, b: t - plan.LOOKBACK_MS - 1 }, t), { a: t })
})

// ---- when they're asked about, and what an answer does ----

test('a client’s photos are asked about once they’ve stopped sending for 10 minutes, one burst and 60 at a time', () => {
  const photo = (id, accountId, min) => ({ id, accountId, url: jpg(id), at: ago(min), from: '+16035551234' })
  assert.deepEqual(plan.photoAsks([photo('a', 'sam', 15), photo('b', 'sam', 9)], NOW.getTime()), [], 'one burst, the last photo 9 minutes ago: still sending')
  const asks = plan.photoAsks([photo('b', 'sam', 11), photo('a', 'sam', 15), photo('z', 'dana', 50)], NOW.getTime())
  assert.deepEqual(
    asks.map((a) => [a.id, a.accountId, a.photos.map((p) => p.id), a.more, a.last]),
    [
      ['dana:z', 'dana', ['z'], 0, ago(50)],
      ['sam:a', 'sam', ['a', 'b'], 0, ago(11)],
    ],
  )
  assert.equal(plan.accountOfAsk('sam:a'), 'sam')
  assert.equal(plan.accountOfAsk('sam'), 'sam', 'a bare sub-account id works too')
  const many = Array.from({ length: 65 }, (_, i) => photo(`p${String(i).padStart(2, '0')}`, 'sam', 100 - i))
  const [big] = plan.photoAsks(many, NOW.getTime())
  assert.equal(big.photos.length, plan.PHOTOS_PER_ASK)
  assert.equal(big.more, 5)
  assert.equal(big.photos[0].id, 'p00', 'oldest first')
  assert.equal(big.id, 'sam:p00')
})

test('a question never changes under the person answering it: photos texted after it are the next question', () => {
  const photo = (id, min) => ({ id, accountId: 'sam', url: jpg(id), at: ago(min), from: '+16035551234' })
  const first = [photo('a', 40), photo('b', 35), photo('c', 31)]
  const [shown] = plan.photoAsks(first, NOW.getTime())
  assert.deepEqual([shown.id, shown.photos.map((p) => p.id), shown.more], ['sam:a', ['a', 'b', 'c'], 0])
  // While the question is up, Sam sends two more (a new burst: 11 minutes after the last).
  const later = [...first, photo('d', 20), photo('e', 1)]
  const [still] = plan.photoAsks(later, NOW.getTime())
  assert.deepEqual([still.id, still.photos.map((p) => p.id), still.more], ['sam:a', ['a', 'b', 'c'], 2], 'same question, same photos; the new ones wait')
  assert.deepEqual(
    plan.bursts(later.map((p) => ({ ...p }))).map((b) => b.map((p) => p.id)),
    [['a', 'b', 'c'], ['d'], ['e']],
  )
  // Answered: the next burst is its own question, with its own id (so hiding one never hides another).
  const [next] = plan.photoAsks(later.slice(3), NOW.getTime())
  assert.deepEqual([next.id, next.photos.map((p) => p.id), next.more], ['sam:d', ['d'], 1])
})

test('an answer only touches the photos the question showed that still wait', () => {
  const waiting = ['a', 'b', 'c']
  assert.deepEqual(plan.planDecision(waiting, { decision: 'add', photos: ['a', 'b', 'x'], skip: ['b'] }), { add: ['a'], decline: ['b'] })
  assert.deepEqual(plan.planDecision(waiting, { decision: 'no', photos: ['a', 'c'] }), { add: [], decline: ['a', 'c'] })
  assert.deepEqual(plan.planDecision(waiting, { decision: 'add', photos: ['a', 'a'] }), { add: ['a'], decline: [] })
  assert.match(plan.planDecision(waiting, { decision: 'add', photos: ['a'], skip: ['a'] }).error, /left out/)
  assert.match(plan.planDecision([], { decision: 'add', photos: ['a'] }).error, /already been answered/)
})

test('the question is Alex’s ("Contractor sent service photos. Update the website?") and says what a Yes does', () => {
  const live = plan.photoAskWords({ business: 'Ortiz Roofing', person: 'Sam Ortiz', count: 20, more: 0, site: 'https://www.ortizroofing.com', showsFeed: true })
  assert.equal(live.question, 'Sam Ortiz sent 20 service photos. Update Ortiz Roofing’s website?')
  assert.match(live.note, /Recent Work section on ortizroofing\.com within a minute/)
  assert.match(live.note, /location data/)
  assert.doesNotMatch(live.note, /Tap/, 'the Slack bot gets the same note, and its photos can’t be tapped: the Office adds its own hint')
  const one = plan.photoAskWords({ business: 'Lee Paving', person: null, count: 1, more: 3, site: 'leepaving.com', showsFeed: false })
  assert.equal(one.question, 'Lee Paving sent 1 service photo. Update their website?')
  assert.match(one.note, /leepaving\.com hasn’t shown the Recent Work feed this week/)
  assert.match(one.note, /one-time Lovable prompt/)
  assert.match(one.note, /3 more are asked about next/)
  const none = plan.photoAskWords({ business: 'Grant Decks', person: 'Grant Decks', count: 2, more: 0, site: null, showsFeed: false })
  assert.equal(none.question, 'Grant Decks sent 2 service photos. Update their website?', 'a person named like the business isn’t said twice')
  assert.match(none.note, /isn’t live yet/)
})

// ---- the Hub doing it, against a database in memory ----

const TEAM = [
  { name: 'Alex', phone: '+16034185315' },
  { name: 'Ethan', phone: '+16035026226' },
]
const JPEG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1])
const PNG_NOT_PHOTO = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0, 0, 0, 0, 0, 0, 0, 0]) // a PDF

/** A fake database with the calls photo-texts.ts makes; each update is applied at once after one tick, as one SQL statement would be. */
function makeDb(o = {}) {
  const records = []
  // The live Hub has read the line since a day ago, unless this is its first read ever.
  const settings = new Map(o.firstRead ? [] : [['hl.photoTexts.since', ago(24 * 60)]])
  const accounts = []
  const deletedMedia = []
  let seq = 0
  const tick = () => new Promise((r) => setImmediate(r))
  const copy = (v) => structuredClone(v)
  const matchVal = (v, c) => {
    if (c === undefined) return true
    if (c === null || typeof c !== 'object' || c instanceof Date) return v === c
    if ('in' in c) return c.in.includes(v)
    if ('gte' in c) return v >= c.gte
    if ('lt' in c) return v < c.lt
    if ('startsWith' in c) return typeof v === 'string' && v.startsWith(c.startsWith)
    throw new Error(`unsupported condition ${JSON.stringify(c)}`)
  }
  const match = (r, w = {}) => {
    if (w.OR && !w.OR.some((o) => match(r, o))) return false
    return ['id', 'accountId', 'kind', 'name', 'ghlId', 'updatedAt'].every((k) => !(k in w) || matchVal(r[k], w[k]))
  }
  const pick = (r, select) => (select ? Object.fromEntries(Object.keys(select).map((k) => [k, copy(r[k])])) : copy(r))
  const unique = (d) => d.ghlId != null && records.some((r) => r.accountId === d.accountId && r.kind === d.kind && r.ghlId === d.ghlId)
  const now = () => new Date()
  const prisma = {
    hlRecord: {
      createMany: async ({ data, skipDuplicates }) => {
        await tick()
        let count = 0
        for (const d of data) {
          if (unique(d)) {
            if (!skipDuplicates) throw Object.assign(new Error('unique'), { code: 'P2002' })
            continue
          }
          records.push({ id: `rec${++seq}`, ghlId: null, createdAt: now(), updatedAt: now(), ...copy(d) })
          count++
        }
        return { count }
      },
      create: async ({ data }) => {
        await tick()
        if (unique(data)) throw Object.assign(new Error('unique'), { code: 'P2002' })
        const r = { id: `rec${++seq}`, ghlId: null, createdAt: now(), updatedAt: now(), ...copy(data) }
        records.push(r)
        return copy(r)
      },
      findMany: async ({ where, select, take } = {}) => (await tick(), records.filter((r) => match(r, where)).slice(0, take ?? Infinity).map((r) => pick(r, select))),
      findUnique: async ({ where, select }) => {
        await tick()
        const k = where.accountId_kind_ghlId
        const r = k ? records.find((x) => x.accountId === k.accountId && x.kind === k.kind && x.ghlId === k.ghlId) : records.find((x) => x.id === where.id)
        return r ? pick(r, select) : null
      },
      update: async ({ where, data }) => {
        await tick()
        const r = records.find((x) => x.id === where.id)
        if (!r) throw new Error(`no record ${where.id}`)
        Object.assign(r, copy(data), { updatedAt: now() })
        return copy(r)
      },
      updateMany: async ({ where, data }) => {
        await tick()
        const hit = records.filter((r) => match(r, where))
        for (const r of hit) Object.assign(r, copy(data), { updatedAt: now() })
        return { count: hit.length }
      },
    },
    hlAccount: {
      findMany: async ({ where } = {}) => {
        await tick()
        const list = where?.id?.in ? accounts.filter((a) => where.id.in.includes(a.id)) : accounts.filter((a) => !a.archivedAt && a.client && !a.client.archivedAt && !['churned', 'denied'].includes(a.client.lifecycle))
        return list.map((a) => ({ ...copy(a), numbers: (a.numbers ?? []).filter((n) => n.status === 'active') }))
      },
    },
    hlPhoneNumber: { findMany: async () => (await tick(), accounts.flatMap((a) => (a.numbers ?? []).map((n) => ({ number: n.number })))) },
    hlMedia: { delete: async ({ where }) => (await tick(), deletedMedia.push(where.id), {}) },
    remindersConfig: { findUnique: async () => ({ senderPhone: '+16038034828' }) },
    appSetting: {
      findUnique: async ({ where }) => (await tick(), settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
      upsert: async ({ where, create, update }) => {
        await tick()
        if (!settings.has(where.key)) settings.set(where.key, create.value)
        else if (update.value !== undefined) settings.set(where.key, update.value)
        return { key: where.key, value: settings.get(where.key) }
      },
    },
  }
  const account = (id, o = {}) => {
    const a = {
      id,
      name: o.name ?? id,
      archivedAt: null,
      profile: { businessName: o.name ?? id, notifyPhone: o.phone ?? null },
      numbers: o.numbers ?? [],
      client: { id: `client-${id}`, name: o.name ?? id, contactName: o.person ?? null, contactPhone: o.contactPhone ?? null, siteUrl: o.site ?? null, archivedAt: o.archived ? new Date() : null, lifecycle: o.lifecycle ?? 'active', intakes: [] },
    }
    accounts.push(a)
    return a
  }
  return { prisma, records, settings, accounts, account, deletedMedia }
}

/**
 * One Hub process (photo-texts.ts with its own module state) on the given database, GHL line and web.
 * The line is `conversations` (one page) or `convPages` ([{ cursor, conversations }], page 0 without a
 * cursor); a conversation's messages are `messages[id]` (one page) or `pages[id]` ([{ before, messages,
 * next }], page 0 without `before`). A link on the web answers `status` (200), or each of `statuses` in turn.
 */
function hub(db, o = {}) {
  const ghl = { conversations: [], messages: {}, pages: {}, fresh: {}, convCalls: [], msgCalls: [], ...o.ghl }
  const web = new Map(Object.entries(o.web ?? {}))
  const fetched = []
  const saved = []
  globalThis.fetch = async (u) => {
    const url = String(u)
    fetched.push(url)
    const hit = web.get(url)
    if (!hit) return new Response('gone', { status: 404 })
    const status = hit.statuses ? (hit.statuses.length > 1 ? hit.statuses.shift() : hit.statuses[0]) : (hit.status ?? 200)
    return new Response(hit.bytes, { status })
  }
  const stubs = {
    '@/lib/prisma': { prisma: db.prisma },
    '@/lib/ghl': {
      getConversations: async (_vault, p = {}) => {
        ghl.convCalls.push(p.cursor ?? null)
        if (!ghl.convPages) return { conversations: ghl.conversations }
        const page = p.cursor ? ghl.convPages.find((pg) => pg.cursor === p.cursor) : ghl.convPages[0]
        return { conversations: page?.conversations ?? [] }
      },
      getConversationMessages: async (id, _vault, _limit, before) => {
        ghl.msgCalls.push([id, before ?? null])
        if (ghl.failRead?.includes(id)) throw new Error('GHL API error 502: busy')
        const pages = ghl.pages[id]
        if (!pages) return { messages: { messages: ghl.messages[id] ?? [] } }
        const page = before ? pages.find((pg) => pg.before === before) : pages[0]
        return { messages: { messages: page?.messages ?? [], lastMessageId: page?.next ?? null, nextPage: !!page?.next } }
      },
      getConversationMessage: async (id) => ({ message: ghl.fresh[id] ?? {} }),
    },
    '@/lib/team-sms': { TEAM_ALERT_PHONES: TEAM },
    './accounts': { readProfile: (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) },
    './media': {
      privateHost: (h) => /^(localhost|127\.|10\.|192\.168\.)/.test(h),
      saveMedia: async (m) => {
        saved.push(m)
        o.onSave?.(m)
        return { id: `media${saved.length}`, url: `https://hub.test/hl/media/media${saved.length}.jpg` }
      },
    },
    './work-photos': {
      WORK_PHOTO_KIND: 'work_photo',
      workPageUrl: (id) => `https://hub.test/hl/w/${id}`,
      siteShowsWork: async (id) => (o.feedSites ?? []).includes(id),
      webPhoto: async (bytes) => (bytes[0] === 0xff && bytes[1] === 0xd8 ? { bytes: Uint8Array.from([0xff, 0xd8, 0xff, 0xdb, 1, 2, 3, 4, 5, 6, 7, 8]), mime: 'image/jpeg' } : null),
    },
  }
  const mod = loadTs(join(root, 'src/lib/hl/photo-texts.ts'), stubs, new Map())
  /** Let every add run (and the run a Yes during a run asked for) finish. */
  const settle = async () => {
    for (let i = 0; i < 4; i++) await mod.addQueuedPhotos()
  }
  return { ...mod, ghl, web, fetched, saved, settle }
}

const status = (db, kind = 'photo_text') => db.records.filter((r) => r.kind === kind).map((r) => r.name).sort()
const feedRows = (db) => db.records.filter((r) => r.kind === 'work_photo')

/** Sam (Ortiz Roofing) texts 3 photos in two texts; a stranger, Alex and Sam's own business line also send pictures. */
function samTexts(db) {
  db.account('sam', { name: 'Ortiz Roofing', person: 'Sam Ortiz', phone: '603-555-1234', site: 'https://ortizroofing.com', numbers: [{ number: '+18555550100', status: 'active', forwardTo: '+16035551234' }] })
  db.account('dana', { name: 'Lee Paving', person: 'Dana Lee', contactPhone: '(571) 276-7875' })
  const t = NOW.getTime()
  return {
    conversations: [
      { id: 'c-sam', phone: '+16035551234', lastMessageDate: t - 12 * MIN },
      { id: 'c-stranger', phone: '+16175550000', lastMessageDate: t - 12 * MIN },
      { id: 'c-alex', phone: '+16034185315', lastMessageDate: t - 12 * MIN },
      { id: 'c-line', phone: '+18555550100', lastMessageDate: t - 12 * MIN },
    ],
    messages: {
      'c-sam': [
        { id: 'r2', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(12), attachments: [jpg(3)] },
        { id: 'reply', direction: 'outbound', messageType: 'TYPE_SMS', dateAdded: ago(15), attachments: [jpg(99)] },
        { id: 'r1', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(14), attachments: [jpg(1), jpg(2)] },
      ],
      'c-stranger': [{ id: 's1', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(12), attachments: [jpg(50)] }],
      'c-alex': [{ id: 'a1', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(12), attachments: [jpg(60)] }],
      'c-line': [{ id: 'l1', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(12), attachments: [jpg(70)] }],
    },
  }
}

const web = (...ns) => Object.fromEntries(ns.map((n) => [jpg(n), { bytes: JPEG }]))

test('a scan keeps the pictures in a client’s own texts, once; nobody else’s', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: samTexts(db) })
  const first = await h.scanPhotoTexts(NOW)
  assert.equal(first.kept, 3)
  assert.equal(first.read, 1, 'only Sam’s conversation is read: the stranger, Alex and the business line aren’t clients')
  assert.deepEqual(
    db.records.map((r) => [r.accountId, r.ghlId, r.name, r.data.url, r.data.from]),
    [
      ['sam', 'r1:0', 'waiting', jpg(1), '+16035551234'],
      ['sam', 'r1:1', 'waiting', jpg(2), '+16035551234'],
      ['sam', 'r2:0', 'waiting', jpg(3), '+16035551234'],
    ],
  )
  const again = await h.scanPhotoTexts(new Date(NOW.getTime() + 2 * MIN))
  assert.equal(again.read, 0, 'nothing new in the conversation: not read again')
  h.ghl.conversations[0].lastMessageDate = NOW.getTime() - MIN
  const moved = await h.scanPhotoTexts(new Date(NOW.getTime() + 4 * MIN))
  assert.equal(moved.read, 1)
  assert.equal(moved.kept, 0, 'the same photos aren’t kept twice')
  assert.equal(db.records.length, 3)
})

test('a conversation GHL wouldn’t give is read again next time', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: { ...samTexts(db), failRead: ['c-sam'] } })
  const r = await h.scanPhotoTexts(NOW)
  assert.equal(r.failed, 1)
  assert.equal(db.records.length, 0)
  h.ghl.failRead = []
  assert.equal((await h.scanPhotoTexts(new Date(NOW.getTime() + 2 * MIN))).kept, 3)
})

test('the first read only counts photos texted after it: the ones before were put up by hand', async () => {
  const db = makeDb({ firstRead: true })
  const h = hub(db, { ghl: samTexts(db) })
  const first = await h.scanPhotoTexts(NOW)
  assert.equal(first.read, 1)
  assert.equal(first.kept, 0, 'Sam texted these before the Hub started reading the line')
  assert.equal(db.settings.get('hl.photoTexts.since'), NOW.toISOString())
  // A photo after the start line, read on a later scan, counts.
  h.ghl.messages['c-sam'].unshift({ id: 'r9', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: new Date(NOW.getTime() + MIN).toISOString(), attachments: [jpg(9)] })
  h.ghl.conversations[0].lastMessageDate = NOW.getTime() + MIN
  assert.equal((await h.scanPhotoTexts(new Date(NOW.getTime() + 3 * MIN))).kept, 1)
  assert.deepEqual(
    db.records.map((r) => r.ghlId),
    ['r9:0'],
  )
  // A second process (a deploy's overlap, a restart) keeps the first start line.
  await hub(db, { ghl: h.ghl }).scanPhotoTexts(new Date(NOW.getTime() + 60 * MIN))
  assert.equal(db.settings.get('hl.photoTexts.since'), NOW.toISOString())
})

test('Forge asks once Sam has stopped for 10 minutes; Yes adds the photos kept in, leaving one out', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: samTexts(db), web: web(1, 2, 3), feedSites: ['sam'] })
  await h.scanPhotoTexts(NOW)
  assert.deepEqual((await h.photoTextOffice(new Date(NOW.getTime() - 3 * MIN))).asks, [], 'the last photo came 9 minutes before: still sending')
  const { asks } = await h.photoTextOffice(NOW)
  assert.equal(asks.length, 1)
  const ask = asks[0]
  assert.equal(ask.accountId, 'sam')
  assert.equal(ask.id, `sam:${ask.photos[0].id}`, 'the question is this burst’s')
  assert.equal(ask.clientName, 'Ortiz Roofing')
  assert.equal(ask.question, 'Sam Ortiz sent 3 service photos. Update Ortiz Roofing’s website?')
  assert.match(ask.note, /Recent Work section on ortizroofing\.com/)
  assert.equal(ask.showsFeed, true)
  assert.equal(ask.feedPage, 'https://hub.test/hl/w/sam')
  assert.deepEqual(
    ask.photos.map((p) => p.url),
    [jpg(1), jpg(2), jpg(3)],
  )

  const [p1, p2, p3] = ask.photos.map((p) => p.id)
  const res = await h.decidePhotoTexts('sam', { decision: 'add', photos: [p1, p2, p3], skip: [p2] }, 'Alex')
  assert.equal(res.ok, true)
  assert.equal(res.added, 2)
  assert.equal(res.declined, 1)
  assert.match(res.detail, /Adding 2 photos/)
  await h.settle()
  assert.deepEqual(status(db), ['added', 'added', 'declined'])
  assert.equal(feedRows(db).length, 2)
  assert.deepEqual(
    h.saved.map((s) => [s.accountId, s.by]),
    [
      ['sam', 'photo-text:+16035551234'],
      ['sam', 'photo-text:+16035551234'],
    ],
  )
  assert.deepEqual(
    feedRows(db).map((r) => [r.accountId, r.data.shown, r.data.caption, r.data.at]),
    [
      ['sam', true, '', ago(14)],
      ['sam', true, '', ago(12)],
    ],
    'in the order they were texted, with no caption (the text was to Genisys, not for the site)',
  )
  assert.ok(db.records.filter((r) => r.kind === 'photo_text').every((r) => r.data.decidedBy === 'Alex' && r.data.decidedAt))
  assert.deepEqual((await h.photoTextOffice(NOW)).asks, [], 'answered: no question left')
  const [result] = (await h.photoTextOffice(NOW)).results
  assert.deepEqual([result.clientName, result.added, result.declined, result.failed, result.adding], ['Ortiz Roofing', 2, 1, 0, 0])

  const late = await h.decidePhotoTexts('sam', { decision: 'add', photos: [p1, p2, p3] }, 'Ethan')
  assert.deepEqual(late, { ok: false, reason: 'That question has already been answered.' })
  assert.equal(feedRows(db).length, 2)
})

test('two answers at once (the Office and the Slack bot): one acts, the other is told it was answered', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: samTexts(db), web: web(1, 2, 3) })
  await h.scanPhotoTexts(NOW)
  const ids = (await h.photoTextOffice(NOW)).asks[0].photos.map((p) => p.id)
  const [a, b] = await Promise.all([h.decidePhotoTexts('sam', { decision: 'add', photos: ids }, 'Alex'), h.decidePhotoTexts('sam', { decision: 'add', photos: ids }, 'Slack bot')])
  assert.deepEqual([a.ok, b.ok].sort(), [false, true])
  await h.settle()
  assert.equal(feedRows(db).length, 3, 'each photo once')
  assert.deepEqual(status(db), ['added', 'added', 'added'])
})

test('two answers that leave out different photos: only one of them acts, never a mix', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: samTexts(db), web: web(1, 2, 3) })
  await h.scanPhotoTexts(NOW)
  const [p1, p2, p3] = (await h.photoTextOffice(NOW)).asks[0].photos.map((p) => p.id)
  const answers = await Promise.all([
    h.decidePhotoTexts('sam', { decision: 'add', photos: [p1, p2, p3], skip: [p2] }, 'Alex'),
    h.decidePhotoTexts('sam', { decision: 'add', photos: [p1, p2, p3], skip: [p3] }, 'Slack bot'),
  ])
  assert.equal(answers.filter((x) => x.ok).length, 1)
  await h.settle()
  assert.deepEqual(status(db), ['added', 'added', 'declined'], 'one photo left out: the winner’s choice, whole')
  const left = db.records.find((r) => r.kind === 'photo_text' && r.name === 'declined')
  const winner = answers[0].ok ? 'Alex' : 'Slack bot'
  assert.equal(left.id, winner === 'Alex' ? p2 : p3)
  assert.ok(db.records.filter((r) => r.kind === 'photo_text').every((r) => r.data.decidedBy === winner))
})

test('an answer a crash cut off gives its photos back to the question', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: samTexts(db) })
  await h.scanPhotoTexts(NOW)
  const [r1, r2] = db.records
  Object.assign(r1, { name: 'deciding:crashed', updatedAt: new Date(Date.now() - 6 * MIN) })
  Object.assign(r2, { name: 'deciding:now', updatedAt: new Date() })
  await h.settle()
  assert.equal(r1.name, 'waiting', 'the stale mark is lifted')
  assert.equal(r2.name, 'deciding:now', 'an answer under way right now is left alone')
})

test('No leaves them all out, and a photo that came after the question is asked about next', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: samTexts(db), web: web(1, 2, 3, 4) })
  await h.scanPhotoTexts(NOW)
  const ids = (await h.photoTextOffice(NOW)).asks[0].photos.map((p) => p.id)
  // Sam sends one more after the question was shown.
  h.ghl.messages['c-sam'].unshift({ id: 'r3', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(1), attachments: [jpg(4)] })
  h.ghl.conversations[0].lastMessageDate = NOW.getTime() - MIN
  await h.scanPhotoTexts(NOW)
  const res = await h.decidePhotoTexts('sam', { decision: 'no', photos: ids }, 'Alex')
  assert.equal(res.ok, true)
  assert.match(res.detail, /Not adding them/)
  assert.deepEqual(status(db), ['declined', 'declined', 'declined', 'waiting'])
  assert.equal(feedRows(db).length, 0)
  assert.equal(h.fetched.length, 0, 'nothing downloaded for a No')
  const next = (await h.photoTextOffice(new Date(NOW.getTime() + 10 * MIN))).asks
  assert.deepEqual(
    next.map((a) => [a.accountId, a.photos.map((p) => p.url)]),
    [['sam', [jpg(4)]]],
  )
  assert.match(next[0].question, /sent 1 service photo\./)
})

test('a GHL link that ran out is asked for again; a file that isn’t a photo is left out and says why', async () => {
  const db = makeDb()
  const fresh = 'https://storage.googleapis.com/msgsndr/loc1/media/photo-1.jpeg?signed=new'
  const h = hub(db, {
    ghl: samTexts(db),
    web: { [jpg(1)]: { bytes: JPEG, status: 403 }, [fresh]: { bytes: JPEG }, [jpg(2)]: { bytes: PNG_NOT_PHOTO }, [jpg(3)]: { bytes: JPEG } },
  })
  h.ghl.fresh.r1 = { attachments: [fresh, jpg(2)] }
  await h.scanPhotoTexts(NOW)
  const ids = (await h.photoTextOffice(NOW)).asks[0].photos.map((p) => p.id)
  await h.decidePhotoTexts('sam', { decision: 'add', photos: ids }, 'Alex')
  await h.settle()
  const byUrl = Object.fromEntries(db.records.filter((r) => r.kind === 'photo_text').map((r) => [r.ghlId, r]))
  assert.equal(byUrl['r1:0'].name, 'added')
  assert.equal(byUrl['r1:0'].data.url, fresh, 'kept with the link that worked')
  assert.equal(byUrl['r1:1'].name, 'declined', 'not a Forge error: nothing anyone can fix')
  assert.match(byUrl['r1:1'].data.detail, /isn’t a JPEG, PNG or WebP/)
  assert.equal(byUrl['r2:0'].name, 'added')
  assert.equal(feedRows(db).length, 2)
  const [result] = (await h.photoTextOffice(NOW)).results
  assert.deepEqual([result.added, result.declined, result.failed], [2, 1, 0])
})

test('a download GHL fails for a while is tried again a few minutes later, three times in all', async () => {
  const db = makeDb()
  const h = hub(db, {
    ghl: samTexts(db),
    web: { [jpg(1)]: { bytes: JPEG, statuses: [503, 200] }, [jpg(2)]: { bytes: JPEG, statuses: [503] }, [jpg(3)]: { bytes: JPEG } },
  })
  await h.scanPhotoTexts(NOW)
  const ids = (await h.photoTextOffice(NOW)).asks[0].photos.map((p) => p.id)
  await h.decidePhotoTexts('sam', { decision: 'add', photos: ids }, 'Alex')
  await h.settle()
  const rec = (key) => db.records.find((r) => r.ghlId === key)
  assert.deepEqual(status(db), ['added', 'queued', 'queued'], 'the two GHL wouldn’t give are queued again, not failed')
  assert.equal(rec('r1:0').data.tries, 1)
  assert.ok(Date.parse(rec('r1:0').data.retryAt) > Date.now(), 'and wait a few minutes')
  await h.settle()
  assert.equal(rec('r1:0').name, 'queued', 'not tried again before its time')
  const due = () => {
    for (const k of ['r1:0', 'r1:1']) if (rec(k).name === 'queued') rec(k).data.retryAt = ago(1)
  }
  due()
  await h.settle()
  assert.equal(rec('r1:0').name, 'added', 'GHL came back')
  assert.equal(rec('r1:0').data.retryAt, undefined)
  assert.equal(rec('r1:1').name, 'queued')
  due()
  await h.settle()
  assert.equal(rec('r1:1').name, 'failed', 'given up on after three tries')
  assert.match(rec('r1:1').data.detail, /it answered 503/)
  assert.equal(feedRows(db).length, 2)
})

test('a burst bigger than a page of GHL messages is read in full, and so is a client pushed past the first page of conversations', async () => {
  const db = makeDb()
  db.account('sam', { name: 'Ortiz Roofing', person: 'Sam Ortiz', phone: '603-555-1234' })
  const t = NOW.getTime()
  // 55 photos, one text each, newest first as GHL lists them: 50 on the first page, 5 on the next.
  const msgs = Array.from({ length: 55 }, (_, i) => ({ id: `m${String(i).padStart(2, '0')}`, direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: new Date(t - 40 * MIN + i * 30_000).toISOString(), attachments: [jpg(i)] })).reverse()
  const strangers = Array.from({ length: 100 }, (_, i) => ({ id: `x${i}`, phone: `+1617555${String(1000 + i)}`, lastMessageDate: t - MIN }))
  const h = hub(db, {
    ghl: {
      convPages: [{ conversations: strangers }, { cursor: String(t - MIN), conversations: [{ id: 'c-sam', phone: '+16035551234', lastMessageDate: t - 13 * MIN }] }],
      pages: { 'c-sam': [{ messages: msgs.slice(0, 50), next: 'm05' }, { before: 'm05', messages: msgs.slice(50) }] },
    },
  })
  const r = await h.scanPhotoTexts(NOW)
  assert.equal(r.kept, 55)
  assert.deepEqual(h.ghl.convCalls, [null, String(t - MIN)])
  assert.deepEqual(h.ghl.msgCalls, [
    ['c-sam', null],
    ['c-sam', 'm05'],
  ])
  const [ask] = (await h.photoTextOffice(NOW)).asks
  assert.equal(ask.photos.length, 55)
  // Two new photos later: only the newest page is read, back to where the last read stopped.
  const newer = [0, 1].map((i) => ({ id: `n${i}`, direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: new Date(t + (i + 1) * MIN).toISOString(), attachments: [jpg(100 + i)] })).reverse()
  h.ghl.pages['c-sam'] = [{ messages: [...newer, ...msgs.slice(0, 48)], next: 'm07' }, { before: 'm07', messages: msgs.slice(48) }]
  h.ghl.convPages = [{ conversations: [{ id: 'c-sam', phone: '+16035551234', lastMessageDate: t + 2 * MIN }] }]
  h.ghl.msgCalls.length = 0
  assert.equal((await h.scanPhotoTexts(new Date(t + 4 * MIN))).kept, 2)
  assert.deepEqual(h.ghl.msgCalls, [['c-sam', null]])
})

test('a copy of a photo another run already put up is dropped from Media Storage', async () => {
  const db = makeDb()
  db.account('dana', { name: 'Lee Paving', person: 'Dana Lee', contactPhone: '(571) 555-0175' })
  const t = NOW.getTime()
  const h = hub(db, {
    ghl: { conversations: [{ id: 'c-dana', phone: '+15715550175', lastMessageDate: t - 20 * MIN }], messages: { 'c-dana': [{ id: 'd1', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(20), attachments: [jpg(5)] }] } },
    web: web(5),
    // Another process finishes the same photo while this one is saving its copy.
    onSave: () => {
      for (const p of db.records.filter((r) => r.kind === 'photo_text')) db.records.push({ id: `theirs-${p.id}`, accountId: 'dana', kind: 'work_photo', ghlId: `photo_text:${p.id}`, name: '', data: { mediaId: 'media-theirs' }, createdAt: new Date(), updatedAt: new Date() })
    },
  })
  await h.scanPhotoTexts(NOW)
  const ids = (await h.photoTextOffice(NOW)).asks[0].photos.map((p) => p.id)
  await h.decidePhotoTexts('dana', { decision: 'add', photos: ids }, 'Alex')
  await h.settle()
  assert.deepEqual(db.deletedMedia, ['media1'])
  assert.equal(db.records.find((r) => r.kind === 'photo_text').data.mediaId, 'media-theirs')
  assert.equal(feedRows(db).length, 1)
})

test('a photo a restart cut off is finished without being added twice', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: samTexts(db), web: web(1, 2, 3) })
  await h.scanPhotoTexts(NOW)
  const [r1, r2] = db.records
  // r1 was saved to the feed but the Hub stopped before marking it; r2 was cut off before anything.
  db.records.push({ id: 'feed-r1', accountId: 'sam', kind: 'work_photo', ghlId: `photo_text:${r1.id}`, name: '', data: { mediaId: 'media-old', shown: true }, createdAt: new Date(), updatedAt: new Date() })
  const stale = new Date(Date.now() - 11 * MIN)
  Object.assign(r1, { name: 'adding', updatedAt: stale })
  Object.assign(r2, { name: 'adding', updatedAt: stale })
  // A photo mid-add right now (another process) is left alone.
  Object.assign(db.records[2], { name: 'adding', updatedAt: new Date() })
  await h.settle()
  assert.equal(r1.name, 'added')
  assert.equal(r1.data.mediaId, 'media-old')
  assert.equal(r2.name, 'added')
  assert.equal(r2.data.tries, 1)
  assert.equal(db.records[2].name, 'adding')
  assert.equal(feedRows(db).length, 2, 'r1 once, r2 once')
  assert.equal(h.saved.length, 1, 'only r2 was downloaded and saved')
})

test('archived and churned clients aren’t asked about, and their phones match nobody', async () => {
  const db = makeDb()
  db.account('gone', { name: 'Gone Fencing', phone: '+16035550001', lifecycle: 'churned' })
  db.account('old', { name: 'Old Gutters', phone: '+16035550002', archived: true })
  const t = NOW.getTime()
  const h = hub(db, {
    ghl: {
      conversations: [
        { id: 'c1', phone: '+16035550001', lastMessageDate: t - 20 * MIN },
        { id: 'c2', phone: '+16035550002', lastMessageDate: t - 20 * MIN },
      ],
      messages: {
        c1: [{ id: 'g1', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(20), attachments: [jpg(1)] }],
        c2: [{ id: 'o1', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: ago(20), attachments: [jpg(2)] }],
      },
    },
  })
  assert.equal((await h.scanPhotoTexts(NOW)).kept, 0)
  assert.deepEqual((await h.photoTextOffice(NOW)).asks, [])
})

test('a client who churns after texting photos isn’t asked about them', async () => {
  const db = makeDb()
  const h = hub(db, { ghl: samTexts(db) })
  await h.scanPhotoTexts(NOW)
  assert.equal((await h.photoTextOffice(NOW)).asks.length, 1)
  db.accounts.find((a) => a.id === 'sam').client.lifecycle = 'churned'
  assert.deepEqual((await h.photoTextOffice(NOW)).asks, [])
})

// ---- the Office ----

test('the Office: Forge asks with the photos, the answers show in the feed, a failure is a request', () => {
  const input = mapping.emptyInput()
  input.approvals.push({
    id: 'sam:p1',
    kind: 'photos',
    clientName: 'Ortiz Roofing',
    at: new Date(ago(11)),
    stage: 'ask',
    reviewLink: '/sites/client-sam',
    photos: { items: [{ id: 'p1', url: jpg(1) }], question: 'Sam Ortiz sent 1 service photo. Update Ortiz Roofing’s website?', note: 'Yes puts it…', feedPage: 'https://hub.test/hl/w/sam', setupLink: null },
  })
  input.photoResults = [
    { accountId: 'dana', clientId: 'client-dana', clientName: 'Lee Paving', at: new Date(ago(30)), added: 27, declined: 1, failed: 0, adding: 0, detail: null },
    { accountId: 'dv', clientId: 'client-dv', clientName: 'Grant Decks', at: new Date(ago(40)), added: 0, declined: 0, failed: 2, adding: 0, detail: 'Couldn’t download it from GHL (it answered 404).' },
  ]
  const s = mapping.deriveOffice(input, NOW)
  const [a] = s.approvals
  assert.deepEqual([a.kind, a.botId, a.stage, a.id, a.question], ['photos', 'forge', 'ask', 'sam:p1', 'Sam Ortiz sent 1 service photo. Update Ortiz Roofing’s website?'])
  assert.deepEqual(a.photos, [{ id: 'p1', url: jpg(1) }])
  assert.equal(a.reviewLink, '/sites/client-sam')
  const forge = s.bots.find((b) => b.id === 'forge')
  assert.equal(forge.status, 'error', 'a failure outranks the question')
  assert.ok(s.activity.some((x) => x.botId === 'forge' && /Added 27 texted photos to Lee Paving’s Recent Work/.test(x.text)))
  assert.ok(s.activity.some((x) => /Asked whether to put 1 texted photo on Ortiz Roofing’s website/.test(x.text)))
  const failed = s.requests.find((r) => r.botId === 'forge' && r.kind === 'error')
  assert.match(failed.text, /2 of Grant Decks’s texted photos couldn’t be added: Couldn’t download it/)
  assert.equal(failed.link, '/sites/client-dv')

  const quiet = mapping.emptyInput()
  quiet.approvals.push({ ...input.approvals[0] })
  assert.equal(mapping.deriveOffice(quiet, NOW).bots.find((b) => b.id === 'forge').status, 'needs_you')
})
