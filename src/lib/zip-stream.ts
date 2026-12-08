/**
 * A zip written as it is read.
 *
 * Each entry's bytes go out as they come, followed by its size and checksum
 * (a data descriptor, flag bit 3), and the table of contents (the central
 * directory) goes last. Nothing is held in memory but the chunk in hand, so a
 * zip of a client's photos costs the Hub no more than one chunk of one photo
 * (Render gives it 2 GB, shared with Chromium).
 *
 * Entries are stored, never deflated: photos and PDFs are compressed already,
 * and deflating them again spends CPU to save nothing. Every mainstream reader
 * (Explorer, Finder, 7-Zip, bsdtar, Python's zipfile) takes the sizes and
 * checksums from the table at the end, which is how Go's archive/zip has
 * always written zips. No zip64: the writer stops with an error past 4 GB or
 * 65,535 entries rather than write a zip that won't open.
 */

export type ZipEntry = {
  /** The path inside the zip, "/" between folders, in UTF-8. */
  name: string
  /** The file's bytes, in whatever pieces they come. */
  data: AsyncIterable<Uint8Array> | Iterable<Uint8Array>
  /** The file's date in the zip; now when left out. */
  mtime?: Date
}

const LOCAL_HEADER = 0x04034b50
const DATA_DESCRIPTOR = 0x08074b50
const CENTRAL_HEADER = 0x02014b50
const END_OF_CENTRAL = 0x06054b50
/** The zip version a reader needs: 2.0, for data descriptors. */
const VERSION = 20
/** Bit 3: the size and checksum follow the data. Bit 11: the name is UTF-8. */
const FLAGS = 0x0808
const STORED = 0
const MAX_32 = 0xffffffff
const MAX_ENTRIES = 0xffff

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

/** CRC-32 (the zip and gzip one) of `bytes`, continuing from `crc` (0 to start). */
export function crc32(bytes: Uint8Array, crc = 0): number {
  let c = ~crc >>> 0
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  return ~c >>> 0
}

/** A date as zip stores it: MS-DOS time and date, in 2-second steps, 1980 to 2107, local time. */
export function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.min(Math.max(d.getFullYear(), 1980), 2107)
  const date = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)
  return { time, date }
}

/** Little-endian fields, written in order into one buffer. */
class Bytes {
  readonly buf: Uint8Array
  private readonly view: DataView
  private pos = 0
  constructor(size: number) {
    this.buf = new Uint8Array(size)
    this.view = new DataView(this.buf.buffer)
  }
  u16(v: number): this {
    this.view.setUint16(this.pos, v & 0xffff, true)
    this.pos += 2
    return this
  }
  u32(v: number): this {
    this.view.setUint32(this.pos, v >>> 0, true)
    this.pos += 4
    return this
  }
  bytes(b: Uint8Array): this {
    this.buf.set(b, this.pos)
    this.pos += b.length
    return this
  }
}

type Central = { name: Uint8Array; time: number; date: number; crc: number; size: number; offset: number }

/** Before an entry's data: sizes and checksum are zero here and real in the descriptor. */
function localHeader(name: Uint8Array, time: number, date: number): Uint8Array {
  return new Bytes(30 + name.length)
    .u32(LOCAL_HEADER)
    .u16(VERSION)
    .u16(FLAGS)
    .u16(STORED)
    .u16(time)
    .u16(date)
    .u32(0)
    .u32(0)
    .u32(0)
    .u16(name.length)
    .u16(0)
    .bytes(name).buf
}

/** After an entry's data: its checksum, then its size twice (stored, so compressed = uncompressed). */
function dataDescriptor(crc: number, size: number): Uint8Array {
  return new Bytes(16).u32(DATA_DESCRIPTOR).u32(crc).u32(size).u32(size).buf
}

/** One line of the table at the end: everything about the entry, and where its local header is. */
function centralHeader(e: Central): Uint8Array {
  return new Bytes(46 + e.name.length)
    .u32(CENTRAL_HEADER)
    .u16(VERSION) // made by
    .u16(VERSION) // needed
    .u16(FLAGS)
    .u16(STORED)
    .u16(e.time)
    .u16(e.date)
    .u32(e.crc)
    .u32(e.size)
    .u32(e.size)
    .u16(e.name.length)
    .u16(0) // extra
    .u16(0) // comment
    .u16(0) // disk
    .u16(0) // internal attributes
    .u32(0) // external attributes
    .u32(e.offset)
    .bytes(e.name).buf
}

/** The last record: how many entries, and where the table is. */
function endOfCentral(count: number, size: number, offset: number): Uint8Array {
  return new Bytes(22).u32(END_OF_CENTRAL).u16(0).u16(0).u16(count).u16(count).u32(size).u32(offset).u16(0).buf
}

/** The zip's bytes, piece by piece, as the entries are read. Throws rather than write a zip that won't open. */
export async function* zipChunks(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): AsyncGenerator<Uint8Array, void, undefined> {
  const central: Central[] = []
  const encoder = new TextEncoder()
  let offset = 0
  for await (const entry of entries) {
    if (central.length >= MAX_ENTRIES) throw new Error(`A zip holds at most ${MAX_ENTRIES} files.`)
    if (offset > MAX_32) throw new Error('The zip is over 4 GB, which this writer can’t hold.')
    const name = encoder.encode(entry.name)
    const { time, date } = dosDateTime(entry.mtime ?? new Date())
    const start = offset
    const header = localHeader(name, time, date)
    offset += header.length
    yield header
    let crc = 0
    let size = 0
    for await (const chunk of entry.data) {
      if (!chunk.length) continue
      crc = crc32(chunk, crc)
      size += chunk.length
      if (size > MAX_32) throw new Error(`${entry.name} is over 4 GB, which this zip can’t hold.`)
      offset += chunk.length
      yield chunk
    }
    const descriptor = dataDescriptor(crc, size)
    offset += descriptor.length
    yield descriptor
    central.push({ name, time, date, crc, size, offset: start })
  }
  const dirStart = offset
  for (const e of central) {
    const header = centralHeader(e)
    offset += header.length
    yield header
  }
  if (offset > MAX_32) throw new Error('The zip is over 4 GB, which this writer can’t hold.')
  yield endOfCentral(central.length, offset - dirStart, dirStart)
}

/** The zip as a web stream, for a Response body. Reading the entries stops when the download is cancelled. */
export function zipStream(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): ReadableStream<Uint8Array> {
  const chunks = zipChunks(entries)
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next()
      if (next.done) controller.close()
      else controller.enqueue(next.value)
    },
    async cancel() {
      await chunks.return(undefined).catch(() => undefined)
    },
  })
}

/** The whole zip in memory: for tests and small zips only. */
export async function zipBytes(entries: AsyncIterable<ZipEntry> | Iterable<ZipEntry>): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  let total = 0
  for await (const chunk of zipChunks(entries)) {
    parts.push(chunk)
    total += chunk.length
  }
  const out = new Uint8Array(total)
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}
