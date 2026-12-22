import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Photos a client emails to alex@ (src/lib/hl/photo-emails-plan.ts, photo-emails.ts), asked about and put up
// like the texted ones (photo-texts.ts). Gmail, Drive, Prisma and Media Storage are stand-ins.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath, stubs = {}, cache = new Map()) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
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

const plan = loadTs(join(root, 'src/lib/hl/photo-emails-plan.ts'))
const NOW = new Date('2026-12-21T22:00:00Z')
const HOUR = 3_600_000
const ID = (c) => c.repeat(33)

test('Drive links: files and folders in every shape people paste, each once; other links aren’t', () => {
  const text = `<https://drive.google.com/file/d/${ID('a')}/view?usp=drivesdk>\n1.jpg\n<https://drive.google.com/file/d/${ID('a')}/view?usp=drivesdk>
https://drive.google.com/drive/folders/${ID('b')}?usp=sharing https://drive.google.com/drive/u/0/folders/${ID('c')} https://drive.google.com/open?id=${ID('d')}
https://drive.google.com/uc?export=download&amp;id=${ID('e')} https://docs.google.com/document/d/${ID('f')}/edit https://evil.test/file/d/${ID('g')}/view`
  assert.deepEqual(plan.driveLinks(text), [
    { kind: 'file', id: ID('a') },
    { kind: 'folder', id: ID('b') },
    { kind: 'folder', id: ID('c') },
    { kind: 'file', id: ID('d') },
    { kind: 'file', id: ID('e') },
  ])
  assert.deepEqual(plan.driveLinks('no links'), [])
})

test('an attached photo counts; signature icons, logos mail programs add, PDFs and HEIC don’t', () => {
  const f = (name, mime, size = 900_000) => plan.isPhotoFile({ name, mime, size })
  assert.equal(f('IMG_6633.jpeg', 'image/jpeg'), true)
  assert.equal(f('IMG_1.JPG', 'application/octet-stream'), true)
  assert.equal(f('image001.png', 'image/png'), false)
  assert.equal(f('Outlook-x1.png', 'image/png'), false)
  assert.equal(f('tiny.png', 'image/png', 9_000), false)
  assert.equal(f('ein.pdf', 'application/pdf'), false)
  assert.equal(f('IMG_2.heic', 'image/heic'), false)
})

test('an email is read once; one with unshared links again an hour later', () => {
  const t = NOW.getTime()
  const seen = { done: { a: t - 5 }, waiting: { b: t - HOUR / 2, c: t - 2 * HOUR } }
  assert.deepEqual(plan.mailToRead(['a', 'b', 'c', 'd'], seen, t), ['c', 'd'])
  assert.deepEqual(plan.readMailSeen(JSON.stringify(seen)), seen)
  assert.deepEqual(plan.readMailSeen('{oops'), { done: {}, waiting: {} })
  assert.deepEqual(plan.pruneMailSeen({ done: { old: t - 20 * 86_400_000, a: t }, waiting: {} }, t), { done: { a: t }, waiting: {} })
})

// ---- the whole way: mailbox → question → website ----

function hub({ mails, drive = {} }) {
  const records = []
  const media = new Map()
  const settings = new Map()
  const tickets = []
  let n = 0
  const account = { id: 'acc1', name: 'M&Y Lawncare', profile: {}, archivedAt: null, client: { id: 'cl1', name: 'M&Y Lawncare', contactName: 'Manny Morales', contactEmail: 'manny@example.com', siteUrl: 'https://my.test', archivedAt: null, lifecycle: 'onboarding', intakes: [] } }
  const match = (r, w = {}) =>
    Object.entries(w).every(([k, v]) => {
      if (k === 'OR') return v.some((x) => match(r, x))
      if (v && typeof v === 'object' && !(v instanceof Date)) return 'in' in v ? v.in.includes(r[k]) : 'startsWith' in v ? String(r[k]).startsWith(v.startsWith) : 'lt' in v ? r[k] < v.lt : 'gte' in v ? r[k] >= v.gte : false
      return r[k] === v
    })
  const add = (data) => {
    if (records.some((r) => r.accountId === data.accountId && r.kind === data.kind && r.ghlId === data.ghlId)) throw Object.assign(new Error('dup'), { code: 'P2002' })
    const r = { id: `r${++n}`, createdAt: NOW, updatedAt: new Date(), ...data }
    records.push(r)
    return r
  }
  const prisma = {
    hlAccount: { findMany: async () => [account] },
    appSetting: {
      findUnique: async ({ where }) => (settings.has(where.key) ? { value: settings.get(where.key) } : null),
      upsert: async ({ where, update }) => void settings.set(where.key, update.value),
    },
    hlRecord: {
      findMany: async ({ where }) => records.filter((r) => match(r, where)).map((r) => ({ ...r })),
      findUnique: async ({ where }) => {
        const k = where.accountId_kind_ghlId
        return records.find((r) => r.accountId === k.accountId && r.kind === k.kind && r.ghlId === k.ghlId) ?? null
      },
      create: async ({ data }) => add(data),
      createMany: async ({ data }) => ({ count: data.filter((d) => { try { return add(d) } catch { return false } }).length }),
      update: async ({ where, data }) => Object.assign(records.find((r) => r.id === where.id), data),
      updateMany: async ({ where, data }) => ({ count: records.filter((r) => match(r, where)).map((r) => Object.assign(r, data)).length }),
    },
    hlMedia: {
      findFirst: async ({ where }) => media.get(where.id) ?? null,
      delete: async ({ where }) => media.delete(where.id),
      deleteMany: async ({ where }) => where.id.in.forEach((id) => media.delete(id)),
    },
    siteChangeTicket: { createMany: async ({ data }) => data.forEach((d) => tickets.some((t) => t.sourceKey === d.sourceKey) || tickets.push(d)) },
  }
  const reads = []
  const stubs = {
    '@/lib/prisma': { prisma },
    '@/lib/ghl': {},
    '@/lib/team-sms': { TEAM_ALERT_PHONES: [] },
    '@/lib/gmail': {
      listConnectedAccounts: async () => [{ email: 'alex@leadgenisys.com' }],
      listMailIds: async () => mails.map((m) => ({ id: m.id, threadId: null })),
      readMailHead: async (_a, id) => { const m = mails.find((x) => x.id === id); return { from: m.from, subject: m.subject ?? '', date: new Date(NOW.getTime() - HOUR), threadId: 't1' } },
      readMailBody: async (_a, id) => { reads.push(id); const m = mails.find((x) => x.id === id); return { text: m.text ?? '', html: m.html ?? '', files: m.files ?? [] } },
      readMailAttachment: async (_a, _id, att) => { if (att === 'down') throw new Error('Gmail is down'); return Buffer.from(att) },
    },
    '@/lib/drive': { driveImage: async (_a, id) => drive[id] ?? 'locked', driveFolderImages: async (_a, id) => drive[id] ?? 'locked' },
    './accounts': { readProfile: (p) => p ?? {} },
    './media': { privateHost: () => false, saveMedia: async (o) => { const id = `m${++n}`; media.set(id, { id, by: o.by }); return { id, url: `https://hub.test/hl/media/${id}.jpg` } } },
    './work-photos': { WORK_PHOTO_KIND: 'work_photo', webPhoto: async (b) => ({ bytes: b, mime: 'image/jpeg' }), siteShowsWork: async () => true, workPageUrl: (id) => `https://hub.test/hl/w/${id}` },
  }
  const cache = new Map()
  const emails = loadTs(join(root, 'src/lib/hl/photo-emails.ts'), stubs, cache)
  const texts = loadTs(join(root, 'src/lib/hl/photo-texts.ts'), stubs, cache)
  return { emails, texts, records, media, tickets, reads, settings }
}

const jpeg = (name, attachmentId = name) => ({ name, mime: 'image/jpeg', size: 2_000_000, attachmentId })

test('emailed photos are asked about; a Yes puts them up from the copy already kept, a left-out one is deleted', async () => {
  const h = hub({
    mails: [
      { id: 'e2', from: 'Manny Morales <manny@example.com>', subject: '', text: 'Some of our mulch jobs\nIMG_3.jpeg', files: [jpeg('IMG_3.jpeg')] },
      { id: 'e1', from: 'Manny Morales <manny@example.com>', files: [jpeg('IMG_1.jpeg'), { ...jpeg('image001.png'), mime: 'image/png' }, jpeg('IMG_2.jpeg')] },
      { id: 'x1', from: 'Stranger <who@example.net>', files: [jpeg('spam.jpeg')] },
    ],
  })
  const r = await h.emails.scanPhotoEmails(NOW)
  assert.deepEqual([r.read, r.kept, r.locked, r.failed], [2, 3, 0, 0])
  assert.deepEqual(h.reads, ['e1', 'e2'], 'a stranger’s mail isn’t opened')
  assert.equal((await h.emails.scanPhotoEmails(NOW)).read, 0, 'read once')

  const { asks } = await h.texts.photoTextOffice(NOW)
  assert.equal(asks.length, 1)
  assert.equal(asks[0].question, 'Manny Morales sent 3 service photos. Update M&Y Lawncare’s website?')
  assert.match(asks[0].note, /^Their email said: “Some of our mulch jobs” Yes puts them/)
  const [a, b, c] = asks[0].photos
  const ans = await h.texts.decidePhotoTexts('acc1', { decision: 'add', photos: [a.id, b.id, c.id], skip: [b.id] }, 'Alex')
  assert.equal(ans.ok, true)
  await h.texts.addQueuedPhotos()
  assert.equal(h.records.filter((x) => x.kind === 'work_photo').length, 2)
  assert.deepEqual(h.records.filter((x) => x.kind === 'photo_text').map((x) => x.name).sort(), ['added', 'added', 'declined'])
  assert.equal(h.media.size, 2, 'no second copy, and the left-out one is gone')
})

test('a client writing from an address we don’t have is matched by full name, and the question says so', async () => {
  const people = [{ id: 'a', person: 'Manny Morales' }, { id: 'b', person: 'Sam Lee' }, { id: 'c', person: 'sam  lee' }, { id: 'd', person: 'Cher' }]
  const who = (from) => plan.clientForName(people, from)
  assert.equal(who('"manny morales" <mm@example.net>'), 'a')
  assert.equal(who('Sam Lee <s@example.net>'), null, 'two clients’ name')
  assert.equal(who('Cher <c@example.net>'), null, 'one word isn’t enough')
  assert.equal(who('mm@example.net'), null)
  const h = hub({
    mails: [
      { id: 'e1', from: 'Manny Morales <personal@example.net>', text: '[image: Image]\nIMG_1.jpeg\n[cid:ii_1]', files: [jpeg('IMG_1.jpeg')] },
      { id: 'e2', from: 'Manny Morales <manny@leadgenisys.com>', files: [jpeg('team.jpeg')] },
    ],
  })
  assert.equal((await h.emails.scanPhotoEmails(NOW)).kept, 1)
  const { asks } = await h.texts.photoTextOffice(NOW)
  assert.match(asks[0].note, /^Sent from personal@example\.net, which isn’t an address we have for them: .* Yes puts it/)
  assert.doesNotMatch(asks[0].note, /image|Their email said/i)
})

test('pictures of tax or registration papers are never kept or asked about', async () => {
  const mail = (id, subject, text, file = 'IMG_1.jpeg') => ({ id, from: 'Manny Morales <manny@example.com>', subject, text, files: [jpeg(file)] })
  const h = hub({
    mails: [
      mail('e1', 'Documents', 'These are from the SOSID.'),
      mail('e2', 'Re: Welcome to Lead Genisys: your next step', 'It says my business does not match my ein'),
      mail('e3', 'Submit', 'here is what it says', 'Screenshot_20261215.jpg'),
      mail('e4', 'Re: your EIN and documents', 'Being finished today, some job photos'),
    ],
  })
  const r = await h.emails.scanPhotoEmails(NOW)
  assert.deepEqual([r.kept, h.media.size, h.records.map((x) => x.data.messageId)], [1, 1, ['e4']])
})

test('Drive links: shared ones are kept; unshared ones make one card, and come in once they’re shared', async () => {
  const drive = { [ID('a')]: new Uint8Array([1]), [ID('d')]: 'not_a_photo' }
  const text = ['a', 'b', 'c', 'd'].map((c) => `<https://drive.google.com/file/d/${ID(c)}/view?usp=drivesdk>`).join('\n') + `\n\nOn Mon, Dec 21, 2026 at 9:25 AM Alex <alex@leadgenisys.com> wrote:\n> https://drive.google.com/file/d/${ID('z')}/view`
  const h = hub({ mails: [{ id: 'e1', from: 'manny@example.com', text }], drive })
  assert.deepEqual([(await h.emails.scanPhotoEmails(NOW)).kept, h.tickets.length], [1, 1])
  assert.match(h.tickets[0].summary, /^Get 2 photos Manny Morales emailed/)
  assert.equal(h.tickets[0].clientId, 'cl1')
  assert.equal((await h.emails.scanPhotoEmails(new Date(NOW.getTime() + HOUR / 2))).read, 0, 'not tried again within the hour')
  drive[ID('b')] = drive[ID('c')] = new Uint8Array([2])
  const later = await h.emails.scanPhotoEmails(new Date(NOW.getTime() + 2 * HOUR))
  assert.deepEqual([later.kept, later.locked, h.tickets.length], [2, 0, 1])
  assert.equal(h.records.length, 3)
})

test('a file Gmail wouldn’t give is tried again, without keeping the others twice', async () => {
  const bad = jpeg('IMG_2.jpeg', 'down')
  const h = hub({ mails: [{ id: 'e1', from: 'manny@example.com', files: [jpeg('IMG_1.jpeg'), bad] }] })
  assert.equal((await h.emails.scanPhotoEmails(NOW)).failed, 1)
  bad.attachmentId = 'ok'
  const r = await h.emails.scanPhotoEmails(new Date(NOW.getTime() + 2 * HOUR))
  assert.deepEqual([r.kept, r.failed, h.records.length, h.media.size], [1, 0, 2, 2])
})
