import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import zlib from 'node:zlib'
import ts from 'typescript'

// The streaming zip writer (src/lib/zip-stream.ts): the bytes it writes are read
// back here the way every zip reader does it, from the table at the end.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath) {
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, () => {
    throw new Error('zip-stream.ts must not import anything')
  })
  return m.exports
}

const zip = loadTs(join(root, 'src/lib/zip-stream.ts'))
const enc = (s) => new TextEncoder().encode(s)
/** zlib's CRC-32 (Node 22+), or ours when this Node has none. */
const referenceCrc = (b) => (typeof zlib.crc32 === 'function' ? zlib.crc32(b) >>> 0 : zip.crc32(b))

/** The zip read back: the end record, the table, then each entry's local header, data and descriptor. */
function readZip(buf) {
  const eocd = buf.length - 22
  assert.equal(buf.readUInt32LE(eocd), 0x06054b50, 'ends with the end-of-central-directory record')
  const count = buf.readUInt16LE(eocd + 10)
  assert.equal(buf.readUInt16LE(eocd + 8), count)
  const dirSize = buf.readUInt32LE(eocd + 12)
  const dirStart = buf.readUInt32LE(eocd + 16)
  assert.equal(dirStart + dirSize, eocd, 'the table sits right before the end record')
  const entries = []
  let p = dirStart
  for (let n = 0; n < count; n++) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, `entry ${n}: central header`)
    const flags = buf.readUInt16LE(p + 8)
    const method = buf.readUInt16LE(p + 10)
    const time = buf.readUInt16LE(p + 12)
    const date = buf.readUInt16LE(p + 14)
    const crc = buf.readUInt32LE(p + 16)
    const csize = buf.readUInt32LE(p + 20)
    const usize = buf.readUInt32LE(p + 24)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const offset = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    p += 46 + nameLen + extraLen + commentLen
    assert.equal(buf.readUInt32LE(offset), 0x04034b50, `${name}: a local header where the table points`)
    assert.equal(buf.readUInt16LE(offset + 6), flags, `${name}: the same flags in both headers`)
    assert.equal(buf.readUInt16LE(offset + 8), method)
    assert.equal(buf.readUInt16LE(offset + 10), time)
    assert.equal(buf.readUInt16LE(offset + 12), date)
    const localNameLen = buf.readUInt16LE(offset + 26)
    const localExtraLen = buf.readUInt16LE(offset + 28)
    assert.equal(buf.subarray(offset + 30, offset + 30 + localNameLen).toString('utf8'), name)
    const dataStart = offset + 30 + localNameLen + localExtraLen
    const data = buf.subarray(dataStart, dataStart + csize)
    const d = dataStart + csize
    assert.equal(buf.readUInt32LE(d), 0x08074b50, `${name}: a data descriptor after the data`)
    assert.equal(buf.readUInt32LE(d + 4), crc, `${name}: the descriptor's checksum matches the table`)
    assert.equal(buf.readUInt32LE(d + 8), csize)
    assert.equal(buf.readUInt32LE(d + 12), usize)
    entries.push({ name, flags, method, time, date, crc, csize, usize, data })
  }
  assert.equal(p, eocd, 'the table holds exactly the entries the end record counts')
  return entries
}

test('crc32: the standard check value, continued across pieces, and the same as zlib’s', () => {
  const check = enc('123456789')
  assert.equal(zip.crc32(check), 0xcbf43926)
  assert.equal(zip.crc32(check.subarray(4), zip.crc32(check.subarray(0, 4))), 0xcbf43926)
  assert.equal(zip.crc32(new Uint8Array(0)), 0)
  const big = randomBytes(100_000)
  assert.equal(zip.crc32(big), referenceCrc(big))
})

test('dosDateTime: 2-second steps, local time, clamped to 1980–2107', () => {
  const { time, date } = zip.dosDateTime(new Date(2026, 11, 8, 14, 5, 31))
  assert.equal(date, ((2026 - 1980) << 9) | (12 << 5) | 8)
  assert.equal(time, (14 << 11) | (5 << 5) | 15)
  assert.equal(zip.dosDateTime(new Date(1970, 0, 1)).date >> 9, 0)
  assert.equal(zip.dosDateTime(new Date(2200, 0, 1)).date >> 9, 2107 - 1980)
})

test('a zip of text, a big file in uneven pieces, an empty file and a UTF-8 name reads back whole', async () => {
  const photo = randomBytes(70_000)
  async function* pieces() {
    yield photo.subarray(0, 1)
    yield new Uint8Array(0)
    yield photo.subarray(1, 40_000)
    yield photo.subarray(40_000)
  }
  const when = new Date(2026, 11, 8, 14, 5, 30)
  const bytes = Buffer.from(
    await zip.zipBytes([
      { name: 'hello.txt', data: [enc('hello '), enc('world')], mtime: when },
      { name: 'photos/IMG_0265.jpeg', data: pieces() },
      { name: 'empty.bin', data: [] },
      { name: 'Fotos/café ☕.jpg', data: [enc('x')] },
    ]),
  )
  const entries = readZip(bytes)
  assert.deepEqual(
    entries.map((e) => e.name),
    ['hello.txt', 'photos/IMG_0265.jpeg', 'empty.bin', 'Fotos/café ☕.jpg'],
  )
  for (const e of entries) {
    assert.equal(e.method, 0, `${e.name}: stored`)
    assert.equal(e.flags, 0x0808, `${e.name}: data descriptor and UTF-8 name flags`)
    assert.equal(e.csize, e.usize)
    assert.equal(e.crc, referenceCrc(e.data), `${e.name}: the checksum is of the data`)
  }
  assert.equal(entries[0].data.toString(), 'hello world')
  assert.deepEqual(zip.dosDateTime(when), { time: entries[0].time, date: entries[0].date })
  assert.equal(entries[1].usize, 70_000)
  assert.ok(entries[1].data.equals(photo), 'the pieces came out in order, the empty one skipped')
  assert.equal(entries[2].usize, 0)
  assert.equal(entries[2].crc, 0)
  assert.equal(entries[3].data.toString(), 'x')
  // An entry's header names the file exactly as the table does, bytes included.
  assert.ok(bytes.includes(Buffer.from('Fotos/café ☕.jpg', 'utf8')))
})

test('zipStream: the same bytes as zipChunks, and a cancelled download stops reading the entries', async () => {
  const entries = () => [
    { name: 'a.txt', data: [enc('aaa')], mtime: new Date(2026, 0, 1) },
    { name: 'b.txt', data: [enc('bbbb')], mtime: new Date(2026, 0, 1) },
  ]
  const direct = Buffer.from(await zip.zipBytes(entries()))
  const parts = []
  for await (const chunk of zip.zipStream(entries())) parts.push(Buffer.from(chunk))
  assert.ok(Buffer.concat(parts).equals(direct))
  assert.equal(readZip(direct).length, 2)

  let stopped = false
  let served = 0
  async function* endless() {
    try {
      for (;;) {
        served++
        yield { name: `${served}.bin`, data: [new Uint8Array(10)] }
      }
    } finally {
      stopped = true
    }
  }
  const reader = zip.zipStream(endless()).getReader()
  await reader.read()
  await reader.cancel()
  assert.equal(stopped, true, 'the entries generator was closed')
  assert.ok(served <= 2, `read only what was pulled (served ${served})`)
})

test('an entry that fails mid-way fails the zip instead of writing a short one', async () => {
  async function* broken() {
    yield enc('part')
    throw new Error('the file host went away')
  }
  await assert.rejects(zip.zipBytes([{ name: 'x.jpg', data: broken() }]), /went away/)
})
