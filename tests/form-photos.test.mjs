import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Photos sent in with a Genisys OS website form or chat (src/lib/hl/form-photos.ts, forms.ts): off unless the
// form switches them on, made safe before they're kept, never the reason a lead is lost, and shown to a
// contractor only once the submission is a lead of theirs.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A src module, with stand-ins for the imports named in `stubs`; the rest load for real. */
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

const sharp = createRequire(import.meta.url)('sharp')
const jpeg = (width, height) => sharp({ create: { width, height, channels: 3, background: '#3366cc' } }).jpeg()
/** A phone's photo: big, with the GPS position of where it was taken. */
const phonePhoto = async () =>
  new Blob([await jpeg(2400, 1800).withExif({ IFD0: { Make: 'TestPhone' }, IFD3: { GPSLatitude: '42/1 21/1 0/1', GPSLatitudeRef: 'N' } }).toBuffer()], { type: 'image/jpeg' })

const FIELDS = [
  { key: 'full_name', label: 'Full name', type: 'text' },
  { key: 'phone', label: 'Phone', type: 'phone', required: true },
]
const ANSWERS = { full_name: 'Pat Doe', phone: '(603) 555-0142' }

function world(settings) {
  const saved = []
  const activity = []
  const queries = []
  const prisma = {
    hlForm: { findUnique: async () => ({ id: 'form-1', kind: 'form', name: 'Website Quote Form', fields: FIELDS, settings, archivedAt: null, account: { id: 'acct-1', name: 'Acme', profile: {}, archivedAt: null } }) },
    hlFormSubmission: {
      create: async ({ data }) => (saved.push(data), { id: 'sub-1' }),
      findUnique: async () => ({ ...saved[0], id: 'sub-1', claimedAt: at, form: { name: 'Website Quote Form', kind: 'form', fields: FIELDS }, photos: (saved[0].photos?.create ?? []).map((_, i) => ({ id: `photo-${i + 1}` })) }),
      updateMany: async () => ({ count: 1 }),
    },
    hlFormPhoto: { findFirst: async (q) => (queries.push(q), null) },
  }
  const stubs = {
    '@/lib/prisma': { prisma },
    './accounts': { readProfile: (p) => p ?? {} },
    './automation': { fireTrigger: async () => undefined },
    './contacts': { upsertContact: async () => ({ contact: { id: 'contact-1' }, created: true }), logActivity: async (...a) => activity.push(a) },
    './legal-links': { ownLegalLinks: async () => ({ privacy: null, terms: null }) },
    './media': {},
    './twilio': {},
  }
  const cache = new Map()
  const forms = loadTs(join(root, 'src/lib/hl/forms.ts'), stubs, cache)
  const photos = loadTs(join(root, 'src/lib/hl/form-photos.ts'), stubs, cache)
  return { forms, photos, saved, activity, queries }
}
const at = new Date()
const meta = { ip: null, pageUrl: null }

test('photos are ignored unless the form switches them on', async () => {
  for (const settings of [{}, { photoUpload: false }, { photoUpload: 'yes' }]) {
    const w = world(settings)
    const r = await w.forms.submitForm('form-1', ANSWERS, meta, [await phonePhoto()])
    assert.equal(r.ok, true)
    assert.equal(r.photosFailed, 0)
    assert.equal(w.saved[0].photos, undefined, JSON.stringify(settings))
  }
})

test('switched on, a photo is kept at web size with its GPS position gone', async () => {
  const w = world({ photoUpload: true })
  const sent = await phonePhoto()
  assert.ok((await sharp(Buffer.from(await sent.arrayBuffer())).metadata()).exif, 'the sample carries metadata')
  const r = await w.forms.submitForm('form-1', ANSWERS, meta, [sent])
  assert.equal(r.photosFailed, 0)
  const [p] = w.saved[0].photos.create
  const m = await sharp(Buffer.from(p.content)).metadata()
  assert.deepEqual([m.format, m.width, m.height, m.exif], ['jpeg', 1600, 1200, undefined])
  assert.deepEqual([p.mimeType, p.sizeBytes, p.position], ['image/jpeg', p.content.length, 0])
})

test('a file that isn’t a photo is dropped and counted; the lead still comes through', async () => {
  const w = world({ photoUpload: true })
  const script = new Blob(['<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'], { type: 'image/png' })
  const r = await w.forms.submitForm('form-1', ANSWERS, meta, [script, await phonePhoto()])
  assert.equal(r.ok, true)
  assert.equal(r.photosFailed, 1)
  assert.deepEqual(w.saved[0].photos.create.map((p) => p.position), [0])
  const all = world({ photoUpload: true })
  assert.equal((await all.forms.submitForm('form-1', ANSWERS, meta, [script])).ok, true)
  assert.equal(all.saved[0].photos, undefined)
})

test('six photos at most, and none that would unpack to more memory than the Hub can spare', async () => {
  const w = world({})
  const small = new Blob([await jpeg(40, 30).toBuffer()])
  const many = await w.photos.keepableFormPhotos(Array(8).fill(small))
  assert.deepEqual([many.photos.length, many.failed], [6, 2])
  // A flat 64-megapixel picture: a small file, 190 MB once opened.
  const huge = await w.photos.keepableFormPhotos([new Blob([await jpeg(8000, 8000).toBuffer()])])
  assert.deepEqual([huge.photos.length, huge.failed], [0, 1])
})

test('an upload over the cap is stopped, whatever length it claims', async () => {
  const { photos } = world({})
  const post = (bytes) => {
    const body = new FormData()
    body.append('full_name', 'Pat Doe')
    body.append('_photos', new Blob([new Uint8Array(bytes)]), 'a.jpg')
    return new Request('http://hub.test/', { method: 'POST', body })
  }
  assert.equal(post(10).headers.get('content-length'), null, 'no length sent, as a chunked upload')
  assert.equal(await photos.cappedFormData(post(5000), 4000), null)
  const form = await photos.cappedFormData(post(1000), 4000)
  assert.equal(form.get('full_name'), 'Pat Doe')
  assert.equal(form.get('_photos').size, 1000)
  const claimed = new Request('http://hub.test/', { method: 'POST', body: 'a=1', headers: { 'content-type': 'application/x-www-form-urlencoded', 'content-length': '999999' } })
  assert.equal(await photos.cappedFormData(claimed, 4000), null)
})

test('the lead’s conversation line carries its photos; one without photos reads as before', async () => {
  const screen = {}
  const w = world({ photoUpload: true })
  await w.forms.submitForm('form-1', ANSWERS, meta, [await phonePhoto(), await phonePhoto()])
  assert.equal(await w.forms.deliverSubmission('sub-1', { claimedAt: at, screen }), true)
  const [, contactId, body, line] = w.activity[0]
  assert.equal(contactId, 'contact-1')
  assert.match(body, /\nPhotos: 2$/)
  assert.deepEqual(line.photos, ['photo-1', 'photo-2'])
  const plain = world({ photoUpload: true })
  await plain.forms.submitForm('form-1', ANSWERS, meta)
  await plain.forms.deliverSubmission('sub-1', { claimedAt: at, screen })
  assert.doesNotMatch(plain.activity[0][2], /Photos/)
  assert.equal('photos' in plain.activity[0][3], false)
})

test('a contractor opens only photos on their own sub-account’s leads; Genisys also sees held ones', async () => {
  const w = world({})
  await w.photos.formPhotoFile('acct-1', 'photo-1', { admin: false })
  await w.photos.formPhotoFile('acct-1', 'photo-1', { admin: true })
  assert.deepEqual(w.queries.map((q) => q.where), [
    { id: 'photo-1', submission: { accountId: 'acct-1', contactId: { not: null } } },
    { id: 'photo-1', submission: { accountId: 'acct-1' } },
  ])
  const route = readFileSync(join(root, 'src/app/api/hl/accounts/[id]/form-photos/[photoId]/route.ts'), 'utf8')
  assert.match(route, /hlAccountGuard\(id\)/)
  assert.match(route, /'cache-control': 'private/)
})

test('saving a form keeps the photo switch, and leaves it off when it was never set', () => {
  const editor = readFileSync(join(root, 'src/app/api/hl/accounts/[id]/forms/[formId]/route.ts'), 'utf8')
  assert.match(editor, /photoUpload: s\.photoUpload === true/)
  assert.match(editor, /photoLabel: t\(s\.photoLabel, 80\)/)
  const { QUOTE_FORM_SETTINGS, CHAT_SETTINGS } = loadTs(join(root, 'src/lib/hl/templates.ts'))
  assert.equal(QUOTE_FORM_SETTINGS.photoUpload, undefined)
  assert.equal(CHAT_SETTINGS.photoUpload, undefined)
})
