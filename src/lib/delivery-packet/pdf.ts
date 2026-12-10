/**
 * A small vector PDF writer for the Delivery Packet (./render.ts): pages of shapes, outlines and
 * text in the two standard Helvetica fonts, tappable links, and the document's title. No packages
 * and no browser: node:zlib is all it needs, nothing is embedded, and a seven-page packet comes to
 * a few dozen KB. Coordinates are points from the page's top-left corner (PDF itself counts up from
 * the bottom; the conversion happens here). Same spirit as src/lib/disputes/pdf.ts, with drawing.
 */
import { deflateSync } from 'node:zlib'
import { HELVETICA, HELVETICA_BOLD } from './helvetica'

export type Font = 'regular' | 'bold'

const WIDTHS: Record<Font, readonly number[]> = { regular: HELVETICA, bold: HELVETICA_BOLD }
const FONT_KEY: Record<Font, string> = { regular: 'F1', bold: 'F2' }

/** The Unicode characters WinAnsi keeps in 128–159 (curly quotes, dashes, bullet…). */
const WIN_ANSI_HIGH: Record<number, number> = {
  0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
  0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
  0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
  0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
}

/** Look-alikes for characters Helvetica's set lacks. */
const STAND_INS: Record<string, string> = {
  '‐': '-', '‑': '-', '‒': '-', '−': '-', '―': '—',
  '\u2002': ' ', '\u2003': ' ', '\u2007': ' ', '\u2009': ' ', '\u200a': ' ', '\u202f': ' ',
  '′': "'", '″': '"', 'Đ': 'D', 'đ': 'd', 'Ł': 'L', 'ł': 'l', 'ı': 'i',
  '→': '->', '←': '<-', '✓': '', '✔': '',
}

const latin1 = (cp: number) => (cp >= 0x20 && cp <= 0x7e) || (cp >= 0xa0 && cp <= 0xff)

/**
 * The text as WinAnsi bytes, what Helvetica can show: Latin-1 and the curly punctuation as they are,
 * other accented letters without their accent ("Ş" → "S"), a few look-alikes, and anything else
 * (emoji, other scripts) left out. Tabs and line breaks become spaces.
 */
export function winAnsi(text: string): number[] {
  const out: number[] = []
  for (const ch of text) {
    const sub = STAND_INS[ch]
    if (sub !== undefined) {
      for (const s of sub) out.push(WIN_ANSI_HIGH[s.codePointAt(0)!] ?? s.codePointAt(0)!)
      continue
    }
    const cp = ch.codePointAt(0)!
    if (latin1(cp)) out.push(cp)
    else if (WIN_ANSI_HIGH[cp]) out.push(WIN_ANSI_HIGH[cp])
    else if (cp === 0x09 || cp === 0x0a || cp === 0x0d) out.push(0x20)
    else for (const b of ch.normalize('NFD').replace(/\p{M}/gu, '')) if (b !== ch && latin1(b.codePointAt(0)!)) out.push(b.codePointAt(0)!)
  }
  return out
}

function bytesWidth(bytes: number[], font: Font, size: number, tracking: number): number {
  if (!bytes.length) return 0
  const table = WIDTHS[font]
  let units = 0
  for (const b of bytes) units += table[b] ?? 0
  return (units * size) / 1000 + tracking * (bytes.length - 1)
}

/** How wide the text sets, in points: the glyphs, plus `tracking` between each pair of them. */
export function measure(text: string, font: Font, size: number, tracking = 0): number {
  return bytesWidth(winAnsi(text), font, size, tracking)
}

/**
 * The text broken into lines no wider than `width`: at spaces, kept line breaks, and a word too long
 * for a line split where it has to be (a long web address).
 */
export function wrap(text: string, font: Font, size: number, width: number, tracking = 0): string[] {
  const lines: string[] = []
  for (const para of text.split('\n')) {
    const words = para.split(' ').filter((w) => w.length)
    if (!words.length) {
      lines.push('')
      continue
    }
    let line = ''
    for (const word of words) {
      const next = line ? `${line} ${word}` : word
      if (measure(next, font, size, tracking) <= width) {
        line = next
        continue
      }
      if (line) lines.push(line)
      line = ''
      let rest = word
      while (measure(rest, font, size, tracking) > width) {
        let cut = rest.length - 1
        while (cut > 1 && measure(rest.slice(0, cut), font, size, tracking) > width) cut--
        lines.push(rest.slice(0, cut))
        rest = rest.slice(cut)
      }
      line = rest
    }
    lines.push(line)
  }
  return lines
}

const num = (x: number): string => {
  const r = Math.round(x * 100) / 100
  return Object.is(r, -0) ? '0' : String(r)
}

/** "#0b0b0c" → "0.043 0.043 0.047". */
function rgb(hex: string): string {
  const m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex.trim())
  if (!m) throw new Error(`not a colour: ${hex}`)
  return [m[1], m[2], m[3]].map((h) => String(Math.round((parseInt(h, 16) / 255) * 1000) / 1000)).join(' ')
}

export type Paint = {
  fill?: string | null
  stroke?: string | null
  /** Line width, points. */
  width?: number
  /** Dash and gap lengths, points. */
  dash?: number[]
  /** 0 butt, 1 round, 2 square. */
  cap?: 0 | 1 | 2
  /** 0 miter, 1 round, 2 bevel. */
  join?: 0 | 1 | 2
}

export type TextStyle = {
  font?: Font
  size: number
  color?: string
  /** Extra space between letters, points (negative tightens). */
  tracking?: number
  align?: 'left' | 'center' | 'right'
  /** Draw the letters as outlines this wide instead of filling them. */
  outline?: number
}

type Link = { x: number; y: number; w: number; h: number; url: string }

/** For `shape`: move, line, arc (centre x, y, radius, from°, to°), close. */
export type Segment = ['M', number, number] | ['L', number, number] | ['A', number, number, number, number, number] | ['Z']

export class PdfPage {
  readonly ops: string[] = []
  readonly links: Link[] = []

  constructor(
    readonly width: number,
    readonly height: number,
  ) {}

  /** Top-left y → PDF y. */
  private py(y: number): number {
    return this.height - y
  }

  private draw(p: Paint, path: string): void {
    const ops = ['q']
    if (p.width !== undefined) ops.push(`${num(p.width)} w`)
    if (p.cap !== undefined) ops.push(`${p.cap} J`)
    if (p.join !== undefined) ops.push(`${p.join} j`)
    if (p.dash?.length) ops.push(`[${p.dash.map(num).join(' ')}] 0 d`)
    if (p.fill) ops.push(`${rgb(p.fill)} rg`)
    if (p.stroke) ops.push(`${rgb(p.stroke)} RG`)
    ops.push(path, p.fill && p.stroke ? 'B' : p.fill ? 'f' : 'S', 'Q')
    this.ops.push(ops.join('\n'))
  }

  /** A rectangle, square-cornered or with `radius` corners. */
  rect(x: number, y: number, w: number, h: number, p: Paint & { radius?: number }): void {
    const r = Math.max(0, Math.min(p.radius ?? 0, w / 2, h / 2))
    if (!r) return this.draw(p, `${num(x)} ${num(this.py(y + h))} ${num(w)} ${num(h)} re`)
    const k = r * 0.5523
    const x0 = x
    const x1 = x + w
    const y0 = this.py(y + h)
    const y1 = this.py(y)
    const c = (...v: number[]) => `${v.map(num).join(' ')} c`
    this.draw(
      p,
      [
        `${num(x0 + r)} ${num(y0)} m`,
        `${num(x1 - r)} ${num(y0)} l`,
        c(x1 - r + k, y0, x1, y0 + r - k, x1, y0 + r),
        `${num(x1)} ${num(y1 - r)} l`,
        c(x1, y1 - r + k, x1 - r + k, y1, x1 - r, y1),
        `${num(x0 + r)} ${num(y1)} l`,
        c(x0 + r - k, y1, x0, y1 - r + k, x0, y1 - r),
        `${num(x0)} ${num(y0 + r)} l`,
        c(x0, y0 + r - k, x0 + r - k, y0, x0 + r, y0),
        'h',
      ].join('\n'),
    )
  }

  line(x1: number, y1: number, x2: number, y2: number, p: Paint): void {
    this.draw({ ...p, fill: null }, `${num(x1)} ${num(this.py(y1))} m ${num(x2)} ${num(this.py(y2))} l`)
  }

  /** Straight segments through the points; `closed` joins the last to the first. */
  path(points: [number, number][], p: Paint & { closed?: boolean }): void {
    if (points.length < 2) return
    const [first, ...rest] = points
    const segs = [`${num(first[0])} ${num(this.py(first[1]))} m`, ...rest.map(([x, y]) => `${num(x)} ${num(this.py(y))} l`)]
    if (p.closed) segs.push('h')
    this.draw(p, segs.join('\n'))
  }

  circle(cx: number, cy: number, r: number, p: Paint): void {
    this.draw(p, `${arcPath(cx, this.py(cy), r, 0, 360, 'm')}\nh`)
  }

  /**
   * Part of a circle, from `from` to `to` degrees: 0° points right and angles turn clockwise, as on
   * a clock face read from 3 o'clock (the page's y runs down). `to` below `from` goes the other way.
   * Filled, it closes straight across (half a disc from a half circle).
   */
  arc(cx: number, cy: number, r: number, from: number, to: number, p: Paint): void {
    this.draw(p, arcPath(cx, this.py(cy), r, -from, -to, 'm'))
  }

  /** A path of moves, lines and arcs (angles as `arc` takes them), drawn as one: joins are real joins. */
  shape(segments: Segment[], p: Paint): void {
    const out: string[] = []
    let open = false
    for (const s of segments) {
      if (s[0] === 'M') out.push(`${num(s[1])} ${num(this.py(s[2]))} m`)
      else if (s[0] === 'L') out.push(`${num(s[1])} ${num(this.py(s[2]))} l`)
      else if (s[0] === 'A') out.push(arcPath(s[1], this.py(s[2]), s[3], -s[4], -s[5], open ? 'l' : 'm'))
      else out.push('h')
      open = true
    }
    this.draw(p, out.join('\n'))
  }

  /** One line of text with its baseline at y. Returns how wide it set. */
  text(s: string, x: number, y: number, t: TextStyle): number {
    const bytes = winAnsi(s)
    if (!bytes.length) return 0
    const font = t.font ?? 'regular'
    const tracking = t.tracking ?? 0
    const w = bytesWidth(bytes, font, t.size, tracking)
    const x0 = t.align === 'right' ? x - w : t.align === 'center' ? x - w / 2 : x
    const color = rgb(t.color ?? '#ffffff')
    const ops = ['q']
    if (t.outline) ops.push(`${num(t.outline)} w`, `${color} RG`)
    else ops.push(`${color} rg`)
    ops.push('BT', `/${FONT_KEY[font]} ${num(t.size)} Tf`, `${num(tracking)} Tc`, `${t.outline ? 1 : 0} Tr`, `1 0 0 1 ${num(x0)} ${num(this.py(y))} Tm`)
    ops.push(`<${bytes.map((b) => b.toString(16).padStart(2, '0')).join('')}> Tj`, 'ET', 'Q')
    this.ops.push(ops.join('\n'))
    return w
  }

  /**
   * Wrapped text whose first baseline sits `size` below `top`, each next one `leading` lower. Returns
   * where the block ends (the last baseline plus the descent), for whatever comes under it.
   */
  paragraph(s: string, x: number, top: number, width: number, t: TextStyle & { leading: number; maxLines?: number }): number {
    let lines = wrap(s, t.font ?? 'regular', t.size, width, t.tracking ?? 0)
    if (t.maxLines && lines.length > t.maxLines) {
      lines = lines.slice(0, t.maxLines)
      const last = lines[t.maxLines - 1]
      let cut = last.length
      while (cut > 0 && measure(`${last.slice(0, cut).trimEnd()}…`, t.font ?? 'regular', t.size, t.tracking ?? 0) > width) cut--
      lines[t.maxLines - 1] = `${last.slice(0, cut).trimEnd()}…`
    }
    const ax = t.align === 'center' ? x + width / 2 : t.align === 'right' ? x + width : x
    let y = top + t.size
    lines.forEach((line, i) => {
      if (i) y += t.leading
      this.text(line, ax, y, t)
    })
    return y + t.size * 0.25
  }

  /** A tappable area that opens `url`. */
  link(x: number, y: number, w: number, h: number, url: string): void {
    this.links.push({ x, y: this.py(y + h), w, h, url })
  }
}

/**
 * Bézier curves for an arc in PDF space (y up), angles in degrees counterclockwise, at most 90° a
 * piece. `lead` reaches the arc's first point: a move (a new path) or a line (one already going).
 */
function arcPath(cx: number, cy: number, r: number, from: number, to: number, lead: 'm' | 'l'): string {
  const total = to - from
  const pieces = Math.max(1, Math.ceil(Math.abs(total) / 90))
  const step = ((total / pieces) * Math.PI) / 180
  const k = (4 / 3) * Math.tan(step / 4)
  let a = (from * Math.PI) / 180
  const out: string[] = []
  const pt = (t: number) => [cx + r * Math.cos(t), cy + r * Math.sin(t)]
  out.push(`${num(pt(a)[0])} ${num(pt(a)[1])} ${lead}`)
  for (let i = 0; i < pieces; i++) {
    const b = a + step
    const [x0, y0] = pt(a)
    const [x3, y3] = pt(b)
    const x1 = x0 - k * r * Math.sin(a)
    const y1 = y0 + k * r * Math.cos(a)
    const x2 = x3 + k * r * Math.sin(b)
    const y2 = y3 - k * r * Math.cos(b)
    out.push(`${[x1, y1, x2, y2, x3, y3].map(num).join(' ')} c`)
    a = b
  }
  return out.join('\n')
}

/** A PDF text string for the document's info: UTF-16 with its byte-order mark, as hex. */
function textString(s: string): string {
  let hex = 'FEFF'
  for (let i = 0; i < s.length; i++) hex += s.charCodeAt(i).toString(16).padStart(4, '0').toUpperCase()
  return `<${hex}>`
}

const asciiHex = (s: string) => `<${Buffer.from(s, 'latin1').toString('hex')}>`

/** "D:20261210143000Z". */
function pdfDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `D:${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`
}

export type PdfInfo = { title: string; author?: string; subject?: string; created?: Date }

export class PdfDocument {
  readonly pages: PdfPage[] = []

  /** US Letter unless told otherwise. */
  addPage(width = 612, height = 792): PdfPage {
    const page = new PdfPage(width, height)
    this.pages.push(page)
    return page
  }

  /** The finished file. `compress: false` leaves the page streams readable (the tests use it). */
  toBytes(info: PdfInfo, o: { compress?: boolean } = {}): Uint8Array {
    const compress = o.compress !== false
    const objects: Buffer[] = []
    const reserve = () => objects.push(Buffer.alloc(0))
    const set = (id: number, body: string | Buffer) => {
      objects[id - 1] = typeof body === 'string' ? Buffer.from(body, 'latin1') : body
    }
    const add = (body: string | Buffer) => {
      reserve()
      set(objects.length, body)
      return objects.length
    }
    const catalog = add('')
    const pagesId = add('')
    const regular = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
    const bold = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
    const meta = [`/Title ${textString(info.title)}`, `/Author ${textString(info.author ?? 'Genisys')}`, '/Producer (Genisys Hub)', `/CreationDate (${pdfDate(info.created ?? new Date())})`]
    if (info.subject) meta.push(`/Subject ${textString(info.subject)}`)
    const infoId = add(`<< ${meta.join(' ')} >>`)
    const kids: number[] = []
    for (const page of this.pages) {
      const raw = Buffer.from(page.ops.join('\n'), 'latin1')
      const data = compress ? deflateSync(raw) : raw
      const head = Buffer.from(`<< /Length ${data.length}${compress ? ' /Filter /FlateDecode' : ''} >>\nstream\n`, 'latin1')
      const contents = add(Buffer.concat([head, data, Buffer.from('\nendstream', 'latin1')]))
      const annots = page.links.map((l) =>
        add(`<< /Type /Annot /Subtype /Link /Rect [${[l.x, l.y, l.x + l.w, l.y + l.h].map(num).join(' ')}] /Border [0 0 0] /A << /S /URI /URI ${asciiHex(l.url)} >> >>`),
      )
      kids.push(
        add(
          `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(page.width)} ${num(page.height)}] /Resources << /Font << /F1 ${regular} 0 R /F2 ${bold} 0 R >> >> /Contents ${contents} 0 R${annots.length ? ` /Annots [${annots.map((a) => `${a} 0 R`).join(' ')}]` : ''} >>`,
        ),
      )
    }
    set(catalog, `<< /Type /Catalog /Pages ${pagesId} 0 R /PageLayout /OneColumn /Lang (en-US) /ViewerPreferences << /DisplayDocTitle true >> >>`)
    set(pagesId, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] >>`)

    const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
    let at = chunks[0].length
    const offsets: number[] = []
    objects.forEach((body, i) => {
      offsets.push(at)
      const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`, 'latin1'), body, Buffer.from('\nendobj\n', 'latin1')])
      chunks.push(chunk)
      at += chunk.length
    })
    const xref = [`xref\n0 ${objects.length + 1}\n`, '0000000000 65535 f \n', ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('')
    chunks.push(Buffer.from(`${xref}trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${infoId} 0 R >>\nstartxref\n${at}\n%%EOF\n`, 'latin1'))
    const out = Buffer.concat(chunks)
    const bytes = new Uint8Array(out.byteLength)
    bytes.set(out)
    return bytes
  }
}
