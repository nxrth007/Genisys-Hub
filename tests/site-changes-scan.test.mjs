import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The Changes Board's scan (src/lib/site-changes/scan.ts) end to end, with Gmail, GHL, Claude and
// the database as stand-ins: which messages Claude reads, what becomes a ticket, and that a second
// scan reads nothing twice. Nothing here reaches the network.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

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

const HOUR = 3_600_000
const now = Date.now()
const iso = (msAgo) => new Date(now - msAgo).toISOString()

function world() {
  const settings = new Map()
  const tickets = []
  const prisma = {
    appSetting: {
      findUnique: async ({ where }) => (settings.has(where.key) ? { key: where.key, value: settings.get(where.key) } : null),
      upsert: async ({ where, create, update }) => {
        settings.set(where.key, settings.has(where.key) ? update.value : create.value)
        return { key: where.key, value: settings.get(where.key) }
      },
      updateMany: async ({ where, data }) => {
        const v = settings.get(where.key)
        if (v === undefined || !(v < where.value.lt)) return { count: 0 }
        settings.set(where.key, data.value)
        return { count: 1 }
      },
      create: async ({ data }) => {
        if (settings.has(data.key)) throw new Error('unique')
        settings.set(data.key, data.value)
        return data
      },
      update: async ({ where, data }) => settings.set(where.key, data.value),
    },
    client: {
      findMany: async () => [
        { id: 'c1', name: 'Smith Roofing', siteUrl: 'https://smithroofing.org', contactName: 'Rob Smith', contactEmail: 'rob@gmail.com', hlAccount: { id: 'acc1', profile: {} }, intakes: [] },
        { id: 'c2', name: 'Acme Paint', siteUrl: null, contactName: null, contactEmail: null, hlAccount: { id: 'acc2', profile: {} }, intakes: [{ leadEmail: null }] },
      ],
    },
    siteChangeTicket: {
      findMany: async ({ where }) => tickets.filter((t) => t.clientId === where.clientId && where.status.in.includes(t.status)).map((t) => ({ number: t.number, summary: t.summary })),
      createMany: async ({ data }) => {
        let count = 0
        for (const d of data) {
          if (tickets.some((t) => t.sourceKey === d.sourceKey)) continue
          tickets.push({ ...d, number: tickets.length + 1 })
          count++
        }
        return { count }
      },
    },
  }

  const mails = {
    m1: { head: { from: 'Rob Smith <rob@gmail.com>', subject: 'Re: Your website update', date: new Date(now - 5 * HOUR), snippet: 'can you change', listUnsubscribe: null, precedence: null, autoSubmitted: null }, body: { text: 'Can you change the phone to 603-555-0142?\n\nOn Mon, Dec 15, 2026 at 9:02 AM Alex <alex@leadgenisys.com> wrote:\n> hi', html: '', files: [{ name: 'logo.png', mime: 'image/png', size: 40000, attachmentId: 'att1' }] } },
    m2: { head: { from: 'Deals <deals@shop.example>', subject: 'Big sale on your website', date: new Date(now - 4 * HOUR), snippet: 'sale', listUnsubscribe: '<mailto:x>', precedence: null, autoSubmitted: null } },
    m3: { head: { from: 'Pat <pat@example.com>', subject: 'Lunch?', date: new Date(now - 3 * HOUR), snippet: 'Friday?', listUnsubscribe: null, precedence: null, autoSubmitted: null } },
    m4: { head: { from: 'Office <office@acmepaint.example>', subject: 'Website', date: new Date(now - 2 * HOUR), snippet: 'please use our new logo on the site', listUnsubscribe: null, precedence: null, autoSubmitted: null }, body: { text: 'Hi, please use our new logo on the site. Acme Paint', html: '', files: [] } },
  }
  const bodiesRead = []
  const gmail = {
    listConnectedAccounts: async () => [{ email: 'alex@leadgenisys.com' }],
    listMailIds: async () => Object.keys(mails).map((id) => ({ id, threadId: `thr-${id}` })),
    readMailHead: async (_a, id) => ({ id, threadId: `thr-${id}`, ...mails[id].head }),
    readMailBody: async (_a, id) => {
      bodiesRead.push(id)
      return mails[id].body
    },
  }

  const ghl = {
    getConversations: async () => ({
      conversations: [
        { id: 'conv1', phone: '+16035550101', lastMessageDate: now - HOUR },
        { id: 'conv2', phone: '+19995550000', lastMessageDate: now - HOUR },
      ],
    }),
    getConversationMessages: async (convId) => {
      if (convId !== 'conv1') throw new Error('a stranger’s conversation must not be read')
      return {
        messages: {
          nextPage: false,
          messages: [
            { id: 't3', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: iso(HOUR), body: 'ok' },
            { id: 't2', direction: 'inbound', messageType: 'TYPE_SMS', dateAdded: iso(2 * HOUR), body: 'We also do gutter guards now, add that' },
            { id: 't1', direction: 'outbound', messageType: 'TYPE_SMS', dateAdded: iso(30 * HOUR * 24), body: 'Your site is ready' },
          ],
        },
      }
    },
  }

  const asked = []
  class FatalClaudeError extends Error {}
  class BudgetExceededError extends FatalClaudeError {}
  const claude = {
    FatalClaudeError,
    BudgetExceededError,
    ClaudeSession: {
      open: async () => ({
        spentUsd: 0.06,
        structured: async (o) => {
          asked.push(o.task)
          assert.match(o.context, /c1 \| Smith Roofing \| Rob Smith \| smithroofing\.org/)
          if (o.task.includes('603-555-0142')) {
            return { clientId: null, why: 'Phone', changes: [{ summary: 'Change phone to (603) 555-0142', details: 'Header and footer', page: 'Whole site', kind: 'contact_info', quote: 'Can you change the phone to 603-555-0142?', attachments: [1], confidence: 0.95 }] }
          }
          if (o.task.includes('new logo')) {
            return { clientId: 'c2', why: 'Logo', changes: [{ summary: 'Use the new logo', details: 'Swap the header logo', page: null, kind: 'design', quote: 'please use our new logo', attachments: [], confidence: 0.8 }] }
          }
          return { clientId: null, why: 'Services', changes: [{ summary: 'Add gutter guards to services', details: 'Add a Gutter guards card', page: 'Services', kind: 'services', quote: 'We also do gutter guards now', attachments: [], confidence: 0.9 }] }
        },
      }),
    },
  }

  const scan = loadTs(join(root, 'src/lib/site-changes/scan.ts'), {
    '@/lib/prisma': { prisma },
    '@/lib/gmail': gmail,
    '@/lib/ghl': ghl,
    '@/lib/seo/claude': claude,
    '@/lib/hl/accounts': { readProfile: (p) => p ?? {} },
    '@/lib/hl/photo-texts': { phoneOwners: async () => ({ owners: [{ accountId: 'acc1', phones: ['(603) 555-0101'] }], notOwner: [] }) },
  })
  return { scan, settings, tickets, asked, bodiesRead }
}

test('a scan reads the client’s email, a stranger’s website email and the client’s texts; mailings and small talk are skipped', async () => {
  const w = world()
  const res = await w.scan.startScan('test', { wait: true })
  assert.deepEqual(res, { started: true })

  // m2 has List-Unsubscribe, m3 is a stranger with no website words: never opened, never asked about.
  assert.deepEqual(w.bodiesRead.sort(), ['m1', 'm4'])
  assert.equal(w.asked.length, 3)
  const textTask = w.asked.find((t) => t.includes('gutter guards'))
  assert.match(textTask, /Agency: Your site is ready/)
  assert.doesNotMatch(w.asked.find((t) => t.includes('603-555-0142')), /On Mon, Dec 15/)

  const byKey = Object.fromEntries(w.tickets.map((t) => [t.sourceKey, t]))
  assert.deepEqual(Object.keys(byKey).sort(), ['email:m1:0', 'email:m4:0', 'text:t3:0'])
  assert.equal(byKey['email:m1:0'].clientId, 'c1')
  assert.equal(byKey['email:m1:0'].attachments[0].gmail.attachmentId, 'att1')
  assert.match(byKey['email:m1:0'].caution, /phone number/)
  assert.equal(byKey['email:m4:0'].clientId, null)
  assert.equal(byKey['email:m4:0'].clientGuess, 'c2')
  assert.equal(byKey['text:t3:0'].clientId, 'c1')
  assert.equal(byKey['text:t3:0'].status, 'new')

  const summary = JSON.parse(w.settings.get('siteChanges.lastScan'))
  assert.equal(summary.emails, 2)
  assert.equal(summary.texts, 1)
  assert.equal(summary.tickets, 3)
  assert.equal(summary.partial, false)
  assert.deepEqual(summary.errors, [])
  // The lease is given back.
  assert.equal(await w.scan.scanRunning(), null)

  // The next scan reads nothing twice.
  w.asked.length = 0
  w.bodiesRead.length = 0
  await w.scan.startScan('test again', { wait: true })
  assert.equal(w.asked.length, 0)
  assert.deepEqual(w.bodiesRead, [])
  assert.equal(w.tickets.length, 3)
})

test('two scans at once: the second is refused while the first holds the lease', async () => {
  const w = world()
  const first = w.scan.startScan('one')
  const second = await w.scan.startScan('two')
  assert.deepEqual(await first, { started: true })
  assert.deepEqual(second, { started: false, reason: 'A scan is already running.' })
})
