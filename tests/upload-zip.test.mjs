import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// What goes into a client's uploads zip and under what names (src/lib/upload-zip.ts),
// with a fake fetch standing in for the form's storage. Nothing is sent.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

// Transpile a src module; relative imports load the neighbouring .ts file (type-only imports vanish).
const cache = new Map()
function loadTs(absPath) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const req = (name) => {
    if (name.startsWith('./')) return loadTs(join(dirname(absPath), `${name.slice(2)}.ts`))
    throw new Error(`Unexpected dependency: ${name}`)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  cache.set(absPath, m.exports)
  return m.exports
}

const up = loadTs(join(root, 'src/lib/upload-zip.ts'))
const zip = loadTs(join(root, 'src/lib/zip-stream.ts'))
const enc = (s) => new TextEncoder().encode(s)
const dec = (b) => new TextDecoder().decode(b)

/** A signed link as the onboarding form stores them, for a file called `name` (a different folder per upload). */
const link = (name, folder = 'c6b49ad5') =>
  `https://c--3609dc47-prod.lovable.cloud/storage/v1/object/sign/intake-uploads/fbb39628/returning/${folder}/${name}?token=abc.def.ghi`

test('uploadZipFiles: every https link once, named as uploaded, numbered when two share a name', () => {
  const files = up.uploadZipFiles([
    link('inbound7646111165656304819.jpg'),
    ` ${link('inbound7646111165656304819.jpg')} `, // the same link twice: once
    'http://plain.example/x.jpg', // not https: out
    '', // blank: out
    link('IMG%200265.jpeg', 'e1cfce7c'), // the name as the phone named it
    link('inbound7646111165656304819.JPG', '6a5d5104'), // a second upload with the same name, by case: numbered
    link('inbound7646111165656304819.jpg', '868a9149'), // a third
    link('cp575-inbound7075730650269617854.pdf', 'c7d7e094'),
  ])
  assert.deepEqual(
    files.map((f) => f.name),
    ['inbound7646111165656304819.jpg', 'IMG 0265.jpeg', 'inbound7646111165656304819 (2).JPG', 'inbound7646111165656304819 (3).jpg', 'cp575-inbound7075730650269617854.pdf'],
  )
  assert.equal(files[0].url, link('inbound7646111165656304819.jpg'))
  assert.deepEqual(up.uploadZipFiles([]), [])
})

test('safeFileName: nothing a desktop refuses, the extension kept when a long name is cut', () => {
  assert.equal(up.safeFileName('a/b\\c:d*e?f"g<h>i|j.png'), 'a_b_c_d_e_f_g_h_i_j.png')
  assert.equal(up.safeFileName(' ..hidden. '), 'hidden')
  assert.equal(up.safeFileName('photo\u0000\u001f.jpg'), 'photo_.jpg')
  assert.equal(up.safeFileName(''), '')
  const long = `${'x'.repeat(200)}.jpeg`
  assert.equal(up.safeFileName(long).length, 120)
  assert.ok(up.safeFileName(long).endsWith('.jpeg'))
  // A link with no file part (the URL parser folds "%2E%2E/" away, leaving "/") still gets a name, never the link itself.
  assert.deepEqual(
    up.uploadZipFiles(['https://files.example.test/uploads/%2E%2E/', 'https://files.example.test/', 'https://files.example.test/uploads/ok.jpg']).map((f) => f.name),
    ['upload-1', 'upload-2', 'ok.jpg'],
  )
})

test('uploadZipName: the business as a slug', () => {
  assert.equal(up.uploadZipName('North Country Coating LLC'), 'north-country-coating-llc-uploads.zip')
  assert.equal(up.uploadZipName('  L&L Pro Roofing Inc. '), 'l-l-pro-roofing-inc-uploads.zip')
  assert.equal(up.uploadZipName('???'), 'client-uploads.zip')
  assert.equal(up.uploadZipName('x'.repeat(80)).length, 60 + '-uploads.zip'.length)
})

const streamOf = (chunks) =>
  new ReadableStream({
    start(c) {
      for (const x of chunks) c.enqueue(x)
      c.close()
    },
  })

test('uploadZipEntries: each upload fetched in turn; one that fails is named in missing.txt at the end', async () => {
  const asked = []
  const fetchImpl = async (url, init) => {
    asked.push(url)
    assert.ok(init.signal instanceof AbortSignal, 'every fetch has a timeout')
    if (url.includes('/one.jpg')) return new Response(streamOf([enc('ab'), enc('cd')]), { status: 200, headers: { 'last-modified': 'Tue, 08 Dec 2026 14:05:31 GMT' } })
    if (url.includes('/gone.jpg')) return new Response('nope', { status: 404 })
    if (url.includes('/down.png')) throw new TypeError('fetch failed')
    return new Response(enc('z'), { status: 200 })
  }
  const files = up.uploadZipFiles([link('one.jpg', 'a'), link('gone.jpg', 'b'), link('down.png', 'c'), link('two.webp', 'd')])
  const entries = []
  for await (const e of up.uploadZipEntries(files, fetchImpl)) {
    const parts = []
    for await (const chunk of e.data) parts.push(dec(chunk))
    entries.push({ name: e.name, text: parts.join(''), mtime: e.mtime })
  }
  assert.deepEqual(
    entries.map((e) => [e.name, e.text]),
    [
      ['one.jpg', 'abcd'],
      ['two.webp', 'z'],
      ['missing.txt', 'These uploads couldn’t be fetched, so they aren’t in this zip:\n\ngone.jpg: the file host answered 404\ndown.png: fetch failed\n'],
    ],
  )
  assert.equal(entries[0].mtime.toISOString(), '2026-12-08T14:05:31.000Z')
  assert.equal(entries[1].mtime, undefined, 'no Last-Modified: the zip dates it now')
  assert.deepEqual(asked, files.map((f) => f.url), 'fetched in upload order, one at a time')
})

test('uploadZipEntries: no missing.txt when every upload arrives, and the zip of them reads back', async () => {
  const fetchImpl = async (url) => new Response(enc(url.includes('/a.jpg') ? 'AAA' : 'BB'), { status: 200 })
  const files = up.uploadZipFiles([link('a.jpg', 'a'), link('b.jpg', 'b')])
  const bytes = Buffer.from(await zip.zipBytes(up.uploadZipEntries(files, fetchImpl)))
  // Two entries and no third: the end record counts them.
  assert.equal(bytes.readUInt16LE(bytes.length - 22 + 10), 2)
  assert.ok(bytes.includes(Buffer.from('a.jpg')) && bytes.includes(Buffer.from('b.jpg')))
  assert.ok(!bytes.includes(Buffer.from('missing.txt')))
  assert.ok(bytes.includes(Buffer.from('AAA')) && bytes.includes(Buffer.from('BB')))
})
