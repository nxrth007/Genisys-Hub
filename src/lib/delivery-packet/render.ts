/**
 * The Delivery Packet's pages (./plan.ts says what it is): dark and monochrome, Helvetica, US Letter,
 * seven pages. Pure: facts in, PDF bytes out (./pdf.ts writes them).
 *
 *   1 Cover            the business, the date, their site and plan
 *   2 The short version   one system, five parts
 *   3 What we've done     their numbers and a checklist, from evidence only
 *   4 How you get found   programmatic SEO in plain English, with their own counts
 *   5 Answers, AI, time   their articles, AI search, and what to expect when
 *   6 How it works        a search becoming a booked job (and a review)
 *   7 Value and your part what it replaces, the little we need from them
 */
import { measure, PdfDocument, PdfPage, wrap, type Font, type TextStyle } from './pdf'
import { listOf, packetChecklist, packetStats, prettyLine, priceWords, townWord, type CheckGroup, type CheckState, type PacketFacts } from './plan'

const W = 612
const H = 792
const L = 54
const R = 558
const CW = R - L

const C = {
  cover: '#050505',
  bg: '#0a0a0a',
  ink: '#f4f4f4',
  body: '#b2b2b2',
  soft: '#9a9a9a',
  muted: '#727272',
  dim: '#565656',
  faint: '#3a3a3a',
  line: '#262626',
  hair: '#1c1c1c',
  card: '#111111',
  cardLine: '#242424',
  white: '#ffffff',
  black: '#000000',
}

const pad = (n: number) => String(n).padStart(2, '0')

/** "North Country Coating LLC" → "North Country Coating", for sentences. */
export function shortName(business: string): string {
  const s = business
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[,.]?\s+(?:l\.?l\.?c\.?|inc\.?|incorporated|corp\.?|corporation|co\.?|company|ltd\.?|pllc|l\.?p\.?)$/i, '')
    .trim()
  return s || business.trim()
}

/** "December 10, 2026", Eastern time. */
export function dateWords(d: Date): string {
  return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'America/New_York' })
}

/** The text cut to fit `width`, with an ellipsis when it had to be. */
function fit(s: string, font: Font, size: number, width: number, tracking = 0): string {
  if (measure(s, font, size, tracking) <= width) return s
  let cut = s.length
  while (cut > 1 && measure(`${s.slice(0, cut).trimEnd()}…`, font, size, tracking) > width) cut--
  return `${s.slice(0, cut).trimEnd()}…`
}

const EYEBROW: TextStyle = { font: 'bold', size: 7.5, tracking: 1.8, color: C.muted }

function eyebrow(p: PdfPage, s: string, x: number, y: number, o: Partial<TextStyle> = {}): number {
  return p.text(s.toUpperCase(), x, y, { ...EYEBROW, ...o })
}

/** Genisys's G (src/app/icon.svg) on a square, `size` points across. */
function gMark(p: PdfPage, x: number, y: number, size: number, o: { square?: string; g?: string } = {}): void {
  const s = size / 64
  p.rect(x, y, size, size, { fill: o.square ?? C.white, radius: 14 * s })
  // From the upper right, the long way round to three o'clock, then in to the middle.
  p.shape(
    [
      ['A', x + 32 * s, y + 32 * s, 17 * s, 315, 0],
      ['L', x + 33 * s, y + 32 * s],
    ],
    { stroke: o.g ?? C.black, width: 8 * s, join: 0, cap: 0 },
  )
}

/** Done: a white disc with a check. Under way: half filled. Next: a dotted ring. */
function mark(p: PdfPage, state: CheckState, cx: number, cy: number, r = 6.5): void {
  if (state === 'done') {
    p.circle(cx, cy, r, { fill: C.white })
    p.path(
      [
        [cx - r * 0.43, cy + r * 0.02],
        [cx - r * 0.12, cy + r * 0.34],
        [cx + r * 0.46, cy - r * 0.34],
      ],
      { stroke: C.black, width: r * 0.21, cap: 1, join: 1 },
    )
  } else if (state === 'working') {
    p.circle(cx, cy, r - 0.5, { stroke: C.white, width: 1 })
    p.arc(cx, cy, r - 0.5, 90, 270, { fill: C.white })
  } else {
    p.circle(cx, cy, r - 0.5, { stroke: C.dim, width: 1, dash: [1.4, 1.6] })
  }
}

type Ctx = { f: PacketFacts; total: number; name: string }

/** Background, the header strip and the footer every inside page shares. */
function chrome(p: PdfPage, ctx: Ctx, n: number): void {
  p.rect(0, 0, W, H, { fill: C.bg })
  gMark(p, L, 35, 12)
  const brand = p.text('GENISYS', L + 19, 44.6, { font: 'bold', size: 7.5, tracking: 2.4, color: C.ink })
  p.text('DELIVERY PACKET', L + 19 + brand + 12, 44.6, { ...EYEBROW, size: 7.5, tracking: 2.4 })
  p.text(fit(ctx.name.toUpperCase(), 'bold', 7.5, 250, 1.8), R, 44.6, { ...EYEBROW, align: 'right' })
  p.line(L, 58, R, 58, { stroke: C.hair, width: 0.7 })
  p.line(L, 748, R, 748, { stroke: C.hair, width: 0.7 })
  p.text('Websites, lead systems and SEO for contractors', L, 764, { size: 7.5, color: C.dim })
  p.text(`${pad(n)} / ${pad(ctx.total)}`, R, 764, { ...EYEBROW, size: 7.5, color: C.muted, align: 'right' })
}

/** The page's number and name over its headline. Returns where the headline ends. */
function heading(p: PdfPage, num: string, label: string, title: string, size = 28): number {
  const top = 98
  const w = p.text(num, L, top, { font: 'bold', size: 8, tracking: 1.8, color: C.ink })
  p.line(L + w + 8, top - 2.8, L + w + 26, top - 2.8, { stroke: C.dim, width: 0.8 })
  p.text(label.toUpperCase(), L + w + 34, top, { font: 'bold', size: 8, tracking: 1.8, color: C.muted })
  return p.paragraph(title, L, top + 16, 480, { font: 'bold', size, leading: size * 1.1, tracking: -size * 0.022, color: C.ink })
}

const bodyStyle = (size = 10.5, color = C.body) => ({ size, leading: size * 1.5, color })

/** Their shortest service name, for an example search: "painting and staining". */
const shortestService = (m: PacketFacts['map']): string | null =>
  m?.services.length ? [...m.services].sort((a, b) => a.name.length - b.name.length)[0].name.toLowerCase() : null

/** The kind of specific search a new page ranks for first: "painting and staining in Bemidji". */
const firstSearch = (m: PacketFacts['map']): string => `${shortestService(m) ?? 'your service'} in ${m?.towns.length ? townWord(m.towns[0].name) : 'your town'}`

// ---- 1. cover ------------------------------------------------------------------------------

function cover(p: PdfPage, ctx: Ctx): void {
  const f = ctx.f
  p.rect(0, 0, W, H, { fill: C.cover })

  // Orbits: the system around the business, in the dark.
  const ox = 492
  const oy = 250
  const radii = [44, 88, 140, 200, 268, 344, 428]
  radii.forEach((r, i) => p.circle(ox, oy, r, { stroke: i === 2 || i === 4 ? '#222222' : '#151515', width: 0.7 }))
  const dots: [number, number, number, string][] = [
    [0, 230, 2.2, '#9a9a9a'],
    [1, 160, 2.8, C.white],
    [1, 300, 1.7, '#5c5c5c'],
    [2, 205, 2.4, '#d6d6d6'],
    [2, 40, 1.8, '#6a6a6a'],
    [3, 140, 3, C.white],
    [3, 240, 1.8, '#7a7a7a'],
    [4, 188, 2.2, '#bdbdbd'],
    [4, 118, 1.6, '#4c4c4c'],
    [5, 172, 2.6, C.white],
    [6, 200, 1.8, '#5c5c5c'],
  ]
  for (const [ri, deg, r, col] of dots) {
    const a = (deg * Math.PI) / 180
    p.circle(ox + radii[ri] * Math.cos(a), oy + radii[ri] * Math.sin(a), r, { fill: col })
  }
  p.circle(ox, oy, 6, { fill: C.white })
  p.circle(ox, oy, 13, { stroke: '#3a3a3a', width: 0.7 })

  gMark(p, L, 50, 24)
  p.text('GENISYS', L + 34, 66.4, { font: 'bold', size: 11, tracking: 3.4, color: C.ink })
  eyebrow(p, 'Delivery packet', R, 60, { align: 'right', tracking: 2.2 })
  p.text(dateWords(f.at), R, 73.5, { size: 8.5, color: C.soft, align: 'right' })

  // The business, as large as it fits in two lines (three for a very long name).
  const name = f.business.replace(/\s+/g, ' ').trim()
  let size = 50
  let lines = wrap(name, 'bold', size, 480, -size * 0.025)
  for (const s of [50, 46, 42, 38, 34, 30]) {
    size = s
    lines = wrap(name, 'bold', s, 480, -s * 0.025)
    if (lines.length <= 2) break
  }
  if (lines.length > 3) lines = [...lines.slice(0, 2), fit(lines.slice(2).join(' '), 'bold', size, 480, -size * 0.025)]
  const nameTop = 446
  eyebrow(p, f.firstName ? `Prepared for ${f.firstName}` : 'Prepared for', L, nameTop - 14, { color: C.soft, tracking: 2.2 })
  let y = nameTop + size * 0.78
  lines.forEach((line, i) => {
    if (i) y += size * 1.02
    p.text(line, L - size * 0.03, y, { font: 'bold', size, tracking: -size * 0.025, color: C.ink })
  })
  y = p.paragraph(
    "Everything we've built for you, how it gets you found, and how it turns a search into a booked job. In plain English.",
    L,
    y + 24,
    360,
    { size: 12.5, leading: 18.5, color: '#9c9c9c' },
  )

  // Website, plan, date.
  const rowY = 664
  p.line(L, rowY, R, rowY, { stroke: C.line, width: 0.7 })
  const cols = [L, L + 180, L + 360]
  const plan = f.plan?.price ? `${f.plan.name ? `${f.plan.name} · ` : ''}${f.plan.price}` : null
  const cells: [string, string, string | null][] = [
    ['Your website', f.site?.host ?? 'Being built', f.site?.url ?? null],
    plan ? ['Your plan', plan, null] : ['Your system', 'Website, leads and SEO', null],
    ['Prepared', dateWords(f.at), null],
  ]
  cells.forEach(([label, value, url], i) => {
    eyebrow(p, label, cols[i], rowY + 20, { size: 7 })
    const v = fit(value, 'regular', 11, 166)
    const w = p.text(v, cols[i], rowY + 38, { size: 11, color: C.ink })
    if (url) p.link(cols[i], rowY + 26, w, 16, url)
  })
  p.text('Genisys · websites, lead systems and SEO for contractors', L, 764, { size: 7.5, color: C.dim })
}

// ---- 2. the short version ------------------------------------------------------------------

const PARTS: { title: string; body: string; outcome: string }[] = [
  {
    title: 'A website that sells',
    body: 'Built around your real services, the towns you serve and your work. Fast on any phone, and every page asks for the job.',
    outcome: 'You look like the obvious choice',
  },
  {
    title: 'Instant replies to every lead',
    body: 'Quote form or website chat: they get a text from your business within seconds, day or night.',
    outcome: 'No lead sits waiting',
  },
  {
    title: 'Missed-call text-back',
    body: "Can't pick up? The caller gets a text from you right away, so they wait for you instead of calling the next company.",
    outcome: "A missed call isn't a lost job",
  },
  {
    title: 'Google reviews on autopilot',
    body: 'After a job, your customer gets a friendly text asking for a Google review.',
    outcome: 'More 5-star reviews, more trust',
  },
  {
    title: 'SEO that keeps working',
    body: 'A page for every service and every town you serve, plus articles that answer what homeowners search. Built for Google and for AI answers.',
    outcome: 'Found by people ready to hire',
  },
]

function shortVersion(p: PdfPage, ctx: Ctx): void {
  chrome(p, ctx, 2)
  let y = heading(p, '01', 'The short version', "You didn't just get a website. You got a system that gets you found and books the job.")
  y = p.paragraph(
    "Most contractors don't lose jobs because of their work. They lose them because nobody found them, or because a homeowner called while they were up a ladder and hired whoever answered next. Your Genisys system fixes both: it puts you in front of people searching for what you do, and it makes sure every one of them hears back from you in seconds.",
    L,
    y + 16,
    470,
    bodyStyle(11),
  )
  y += 30
  eyebrow(p, 'One system, five parts', L, y)
  eyebrow(p, 'What it means for you', R, y, { align: 'right' })
  y += 12
  PARTS.forEach((part, i) => {
    p.line(L, y, R, y, { stroke: C.line, width: 0.7 })
    const top = y + 15
    p.text(pad(i + 1), L, top + 19, { font: 'bold', size: 24, tracking: -0.6, color: '#7a7a7a', outline: 0.6 })
    p.text(part.title, L + 58, top + 10.5, { font: 'bold', size: 12.5, tracking: -0.15, color: C.ink })
    const end = p.paragraph(part.body, L + 58, top + 17, 262, bodyStyle(9.5))
    const right = p.paragraph(part.outcome, R - 162, top + 1, 162, { font: 'bold', size: 10, leading: 13.5, color: C.ink, align: 'right' })
    y = Math.max(end, right) + 13
  })
  p.line(L, y, R, y, { stroke: C.line, width: 0.7 })
}

// ---- 3. what we've done -------------------------------------------------------------------

/** One group of the checklist; returns where it ends. Drawn on a scratch page first to measure. */
function checkGroup(p: PdfPage, g: CheckGroup, x: number, y: number, w: number): number {
  eyebrow(p, g.title, x, y + 8)
  y += 15
  p.line(x, y, x + w, y, { stroke: C.line, width: 0.7 })
  y += 13
  for (const it of g.items) {
    mark(p, it.state, x + 6.5, y + 6.2)
    const tx = x + 22
    const t = p.paragraph(it.title, tx, y - 1.5, w - 22, { font: 'bold', size: 10, leading: 13, tracking: -0.05, color: it.state === 'next' ? C.soft : C.ink })
    const d = p.paragraph(it.detail, tx, t + 1, w - 22, { size: 8.5, leading: 11.6, color: '#8e8e8e', maxLines: 3 })
    y = d + 10
  }
  return y + 8
}

function done(p: PdfPage, ctx: Ctx): void {
  const f = ctx.f
  chrome(p, ctx, 3)
  // Their name in the headline unless it would run past two lines.
  const named = `Here's everything we've set up for ${ctx.name} so far.`
  const title = wrap(named, 'bold', 26, 480, -26 * 0.022).length <= 2 ? named : "Here's everything we've set up for you so far."
  let y = heading(p, '02', "What we've done for you", title, 26)
  const stats = packetStats(f)
  if (stats.length) {
    y += 22
    p.line(L, y, R, y, { stroke: C.line, width: 0.7 })
    const cw = CW / stats.length
    stats.forEach((s, i) => {
      const x = L + i * cw
      if (i) p.line(x, y + 14, x, y + 74, { stroke: C.line, width: 0.7 })
      const tx = x + (i ? 16 : 0)
      p.text(s.value.toLocaleString('en-US'), tx, y + 52, { font: 'bold', size: 40, tracking: -1.6, color: C.ink })
      eyebrow(p, s.label, tx, y + 70, { size: 6.8, tracking: 1.5 })
    })
    y += 88
    p.line(L, y, R, y, { stroke: C.line, width: 0.7 })
  }
  y += 26

  // Two columns, each group going to whichever is shorter so far.
  const groups = packetChecklist(f)
  const gap = 28
  const colW = (CW - gap) / 2
  const scratch = new PdfPage(W, H)
  const heights = groups.map((g) => checkGroup(scratch, g, 0, 0, colW))
  const colY = [y, y]
  const place = groups.map((_, i) => {
    const c = colY[0] <= colY[1] ? 0 : 1
    const at = colY[c]
    colY[c] += heights[i]
    return { c, at }
  })
  groups.forEach((g, i) => checkGroup(p, g, L + place[i].c * (colW + gap), place[i].at, colW))

  // The legend, on the right of the page's label line.
  const legend: [CheckState, string][] = [
    ['done', 'Done'],
    ['working', 'In progress'],
    ['next', 'Coming next'],
  ]
  const ly = 98
  const widths = legend.map(([, word]) => 15 + measure(word, 'regular', 8))
  let x = R - widths.reduce((a, b) => a + b, 0) - 18 * (legend.length - 1)
  legend.forEach(([state, word], i) => {
    mark(p, state, x + 5, ly - 2.8, 5)
    p.text(word, x + 15, ly, { size: 8, color: C.muted })
    x += widths[i] + 18
  })
}

// ---- 4. how you get found ----------------------------------------------------------------

function found(p: PdfPage, ctx: Ctx): void {
  const f = ctx.f
  const m = f.map
  chrome(p, ctx, 4)
  let y = heading(p, '03', 'How you get found', 'Programmatic SEO, in plain English.', 30)
  y = p.paragraph(
    'SEO (search engine optimization) means showing up when someone types what you do into Google. Programmatic SEO is how we do it at scale: instead of writing pages one at a time, we build one proven page design and fill it with your real details, to make a page for every service you offer and every town you serve.',
    L,
    y + 16,
    470,
    bodyStyle(11),
  )

  // The door analogy, with their own service and town when the site lists them.
  const town = m?.towns.length ? townWord(m.towns[0].name) : null
  const search = m?.services.length ? (town ? firstSearch(m) : `${shortestService(m)} near me`) : 'contractor near me'
  const doorText = town && m?.services.length
    ? `Google can only send people through doors that exist. A typical contractor site has five: Home, About, Services, Gallery and Contact. When someone searches "${search}", a five-door site has nothing made for that. Yours has a page for ${town} and a page for each service you offer.`
    : `Google can only send people through doors that exist. A typical contractor site has five: Home, About, Services, Gallery and Contact. When someone searches "${search}", a five-door site has nothing made for that. Every page we add for your services and towns is another door.`
  y += 22
  const cardTop = y
  const textX = L + 74
  const cardH = Math.max(96, new PdfPage(W, H).paragraph(doorText, textX, cardTop + 40, CW - 96, bodyStyle(10)) - cardTop + 20)
  p.rect(L, cardTop, CW, cardH, { fill: C.card, stroke: C.cardLine, width: 0.7, radius: 10 })
  // A door: frame, panel lines, knob.
  const dx = L + 22
  const dy = cardTop + 20
  p.rect(dx, dy, 32, 50, { stroke: C.white, width: 1.2, radius: 2 })
  p.rect(dx + 6, dy + 6, 20, 16, { stroke: '#5a5a5a', width: 0.7, radius: 1 })
  p.rect(dx + 6, dy + 27, 20, 17, { stroke: '#5a5a5a', width: 0.7, radius: 1 })
  p.circle(dx + 25, dy + 26, 1.6, { fill: C.white })
  p.text('Think of every page on your site as a door.', textX, cardTop + 30, { font: 'bold', size: 13, tracking: -0.15, color: C.ink })
  p.paragraph(doorText, textX, cardTop + 40, CW - 96, bodyStyle(10))
  y = cardTop + cardH + 30

  // When the site couldn't be read: how it adds up, without numbers.
  if (!(m && (m.services.length || m.towns.length))) {
    eyebrow(p, 'How it adds up', L, y)
    y += 14
    const boxes: [string, string][] = [
      ['Your services', 'A page for every service you offer.'],
      ['Your towns', 'A page for every town you serve.'],
      ['Your answers', 'Articles for the questions homeowners ask.'],
    ]
    const opW = 22
    const boxW = (CW - boxes.length * opW) / (boxes.length + 1)
    const boxH = 92
    boxes.forEach(([title, sub], i) => {
      const x = L + i * (boxW + opW)
      p.rect(x, y, boxW, boxH, { stroke: C.cardLine, width: 0.8, fill: C.card, radius: 9 })
      p.text(fit(title, 'bold', 13, boxW - 22), x + 12, y + 32, { font: 'bold', size: 13, tracking: -0.15, color: C.ink })
      p.paragraph(sub, x + 12, y + 42, boxW - 22, { size: 7.8, leading: 10.4, color: '#8a8a8a', maxLines: 4 })
      const ox = x + boxW + opW / 2
      p.line(ox - 4, y + boxH / 2, ox + 4, y + boxH / 2, { stroke: C.soft, width: 1 })
      if (i < boxes.length - 1) p.line(ox, y + boxH / 2 - 4, ox, y + boxH / 2 + 4, { stroke: C.soft, width: 1 })
      else p.path([[ox + 1, y + boxH / 2 - 3.5], [ox + 4.5, y + boxH / 2], [ox + 1, y + boxH / 2 + 3.5]], { stroke: C.soft, width: 1, join: 0 })
    })
    const rx = L + boxes.length * (boxW + opW)
    p.rect(rx, y, boxW, boxH, { fill: C.white, radius: 9 })
    p.text(fit('More ways in', 'bold', 13, boxW - 22), rx + 12, y + 32, { font: 'bold', size: 13, tracking: -0.15, color: C.black })
    p.paragraph('Each page is one more way for Google to show you.', rx + 12, y + 42, boxW - 22, { size: 7.8, leading: 10.4, color: '#3c3c3c', maxLines: 4 })
    y += boxH + 28
  }

  // Their own numbers: services + towns + articles → pages Google can show.
  if (m && (m.services.length || m.towns.length)) {
    eyebrow(p, 'What we built from your details', L, y)
    y += 14
    const inputs: { n: number; label: string; names: string }[] = []
    if (m.services.length) inputs.push({ n: m.services.length, label: m.services.length === 1 ? 'Service page' : 'Service pages', names: listOf(m.services.map((s) => s.name), 3) })
    if (m.towns.length) inputs.push({ n: m.towns.length, label: m.towns.length === 1 ? 'Town page' : 'Town pages', names: listOf(m.towns.map((t) => townWord(t.name)), 4) })
    if (m.articles.length) inputs.push({ n: m.articles.length, label: m.articles.length === 1 ? 'Article' : 'Articles', names: 'Answers to what homeowners in your area search for' })
    const total = m.pages ?? inputs.reduce((a, b) => a + b.n, 0)
    const opW = 22
    const boxW = (CW - inputs.length * opW) / (inputs.length + 1)
    const boxH = 132
    inputs.forEach((b, i) => {
      const x = L + i * (boxW + opW)
      p.rect(x, y, boxW, boxH, { stroke: C.cardLine, width: 0.8, fill: C.card, radius: 9 })
      p.text(String(b.n), x + 12, y + 42, { font: 'bold', size: 34, tracking: -1.2, color: C.ink })
      eyebrow(p, fit(b.label.toUpperCase(), 'bold', 6.6, boxW - 22, 1.3), x + 12, y + 58, { size: 6.6, tracking: 1.3 })
      p.paragraph(b.names, x + 12, y + 66, boxW - 22, { size: 7.8, leading: 10.4, color: '#8a8a8a', maxLines: 5 })
      const ox = x + boxW + opW / 2
      if (i < inputs.length - 1) {
        p.line(ox - 4, y + boxH / 2, ox + 4, y + boxH / 2, { stroke: C.soft, width: 1 })
        p.line(ox, y + boxH / 2 - 4, ox, y + boxH / 2 + 4, { stroke: C.soft, width: 1 })
      } else {
        p.line(ox - 5, y + boxH / 2, ox + 4, y + boxH / 2, { stroke: C.soft, width: 1 })
        p.path(
          [
            [ox + 1, y + boxH / 2 - 3.5],
            [ox + 4.5, y + boxH / 2],
            [ox + 1, y + boxH / 2 + 3.5],
          ],
          { stroke: C.soft, width: 1, join: 0 },
        )
      }
    })
    const rx = L + inputs.length * (boxW + opW)
    p.rect(rx, y, boxW, boxH, { fill: C.white, radius: 9 })
    p.text(String(total), rx + 12, y + 42, { font: 'bold', size: 34, tracking: -1.2, color: C.black })
    eyebrow(p, fit(total === 1 ? 'PAGE IN TOTAL' : 'PAGES IN TOTAL', 'bold', 6.6, boxW - 22, 1.3), rx + 12, y + 58, { size: 6.6, tracking: 1.3, color: '#333333' })
    p.paragraph(m.pages ? 'Each one a way for Google to show you. Home, About and Contact included.' : 'Your service, town and article pages: each one a way for Google to show you.', rx + 12, y + 66, boxW - 22, {
      size: 7.8,
      leading: 10.4,
      color: '#3c3c3c',
      maxLines: 5,
    })
    y += boxH + 28
  }

  // One real town page as a search result, searched for the way its own title reads.
  if (f.sample && y < 640) {
    eyebrow(p, 'How one of your pages can show up in Google', L, y)
    y += 12
    const head = f.sample.title.split(/\s+[|–—]\s+|\s+-\s+/)[0].replace(/,\s*[A-Z]{2}$/, '').trim()
    const query = / in /i.test(head) && head.length <= 70 ? head.toLowerCase() : search
    p.rect(L, y, CW, 32, { fill: '#151515', stroke: '#2a2a2a', width: 0.8, radius: 16 })
    p.circle(L + 20, y + 14.5, 5, { stroke: C.soft, width: 1.2 })
    p.line(L + 23.6, y + 18.2, L + 27.5, y + 22, { stroke: C.soft, width: 1.4, cap: 1 })
    p.text(fit(query, 'regular', 10.5, CW - 60), L + 38, y + 20, { size: 10.5, color: '#d8d8d8' })
    y += 52
    let where = f.site?.host ?? ''
    try {
      const u = new URL(f.sample.url)
      where = [`${u.protocol}//${u.hostname}`, ...u.pathname.split('/').filter(Boolean)].join(' › ')
    } catch {
      /* the host alone */
    }
    // As Google lists a result: the site's initial and name, its address, then the page's own title.
    p.circle(L + 10, y - 4, 10, { fill: '#262626' })
    p.text(ctx.name.slice(0, 1).toUpperCase(), L + 10, y - 0.6, { font: 'bold', size: 9, color: C.ink, align: 'center' })
    p.text(fit(ctx.name, 'regular', 9, CW - 40), L + 28, y - 7, { size: 9, color: '#d8d8d8' })
    p.text(fit(where, 'regular', 7.8, CW - 40), L + 28, y + 4, { size: 7.8, color: C.muted })
    const titleEnd = p.paragraph(f.sample.title, L, y + 14, CW, { size: 14, leading: 18, color: C.ink, maxLines: 2 })
    p.link(L, y + 12, CW, titleEnd - y - 10, f.sample.url)
    p.paragraph(`A real page on your site: one of ${m?.towns.length ?? 'your'} town ${m?.towns.length === 1 ? 'page' : 'pages'}. Where it ranks depends on the search and the competition in your area.`, L, titleEnd + 8, CW, {
      size: 8.5,
      leading: 12,
      color: C.muted,
    })
  }
}

// ---- 5. answers, AI and time -------------------------------------------------------------

function answers(p: PdfPage, ctx: Ctx): void {
  const f = ctx.f
  const m = f.map
  chrome(p, ctx, 5)
  let y = heading(p, '04', 'Answers, AI and time', 'Articles bring in the searchers. Time makes them add up.', 28)
  const scratch = new PdfPage(W, H)
  const BOTTOM = 730

  // The AI card and the timeline are measured first, so the article list takes only the room left.
  const aiText = m?.aiSummary
    ? 'More homeowners now ask ChatGPT, Google’s AI answers or Siri instead of scrolling through results. AI assistants recommend businesses they can read clearly, so your site carries a plain-language summary (a file called llms.txt) and labeled business details that spell out who you are, what you do and where you do it.'
    : 'More homeowners now ask ChatGPT, Google’s AI answers or Siri instead of scrolling through results. AI assistants recommend businesses they can read clearly, so we write your pages to spell out who you are, what you do and where you do it.'
  const aiH = scratch.paragraph(aiText, 0, 34, CW - 40, bodyStyle(10)) + 16
  const steps: [string, string][] = [
    ['Weeks 1–4', 'Google finds and reads your new pages.'],
    ['Months 1–3', `First rankings, usually for specific searches like "${firstSearch(m)}".`],
    ['Months 3–6', 'More searches find you as articles and reviews add up.'],
    ['Month 6 on', 'The site keeps working for you, every day, while you work.'],
  ]
  const colW = CW / steps.length
  const stepStyle = { size: 9, leading: 12.8, color: C.body }
  const stepsH = Math.max(...steps.map(([, what]) => scratch.paragraph(what, 0, 0, colW - 16, stepStyle)))
  const orchard = 'SEO works like planting an orchard, not flipping a switch: what we add each month makes the next month stronger. How fast depends on your market and your competition.'
  const orchardStyle = { size: 9.5, leading: 13.6, color: C.soft }
  const orchardH = scratch.paragraph(orchard, 0, 0, CW, orchardStyle)
  // Title, the orchard line, the labels and the line through the dots, the text under them.
  const timeH = 18 + orchardH + 22 + 34 + stepsH

  y += 22
  p.text('Expert articles that answer real questions', L, y + 10, { font: 'bold', size: 13.5, tracking: -0.15, color: C.ink })
  const ROW = 22
  const articles = m?.articles ?? []
  const intro = `People don't only search for services. They search for answers: "Do I need a permit for this?" "How often should this be done?" ${articles.length ? 'We write' : 'Next, we write'} articles that answer those questions for your area (permit and code facts checked against official sources) and publish them on your site. Each one is another door in, and proof to Google that you know your trade.`
  const introEnd = scratch.paragraph(`${intro} Here are some of yours:`, L, y + 18, CW, bodyStyle(10.5))
  const room = BOTTOM - timeH - 26 - aiH - 22 - (introEnd + 10)
  let rows = Math.max(0, Math.min(5, articles.length, Math.floor((room - 4) / ROW)))
  if (rows && rows < articles.length) rows = Math.max(0, Math.min(rows, Math.floor((room - 22) / ROW)))
  y = p.paragraph(rows ? `${intro} Here are some of yours:` : articles.length ? `${intro} You have ${articles.length} on your site so far.` : intro, L, y + 18, CW, bodyStyle(10.5))
  if (rows) {
    y += 10
    for (const a of articles.slice(0, rows)) {
      p.line(L, y, R, y, { stroke: C.hair, width: 0.7 })
      p.rect(L, y + 9.5, 4, 4, { fill: C.white })
      const w = p.text(fit(a.title, 'regular', 10.5, CW - 40), L + 16, y + 15, { size: 10.5, color: '#e2e2e2' })
      p.link(L + 16, y + 4, w, 15, a.url)
      y += ROW
    }
    p.line(L, y, R, y, { stroke: C.hair, width: 0.7 })
    if (articles.length > rows) {
      p.text(`And ${articles.length - rows} more on your site.`, L + 16, y + 14, { size: 9, color: C.muted })
      y += 18
    }
    y += 4
  }

  // AI search.
  y += 22
  const aiTop = y
  p.rect(L, aiTop, CW, aiH, { fill: C.card, stroke: C.cardLine, width: 0.7, radius: 10 })
  p.text('Built for AI search, too', L + 20, aiTop + 25, { font: 'bold', size: 13.5, tracking: -0.15, color: C.ink })
  p.paragraph(aiText, L + 20, aiTop + 34, CW - 40, bodyStyle(10))

  // What to expect, and when.
  y = aiTop + aiH + 26
  p.text('What to expect, and when', L, y + 10, { font: 'bold', size: 13.5, tracking: -0.15, color: C.ink })
  y = p.paragraph(orchard, L, y + 18, CW, orchardStyle) + 22
  const lineY = y + 18
  p.line(L + 6, lineY, R - 6, lineY, { stroke: '#3a3a3a', width: 1 })
  steps.forEach(([when, what], i) => {
    const x = L + i * colW
    eyebrow(p, when, x, y + 2, { color: i === 0 ? C.ink : C.soft, size: 7.2 })
    if (i === 0) p.circle(x + 6, lineY, 5.5, { fill: C.white })
    else p.circle(x + 6, lineY, 5, { fill: C.bg, stroke: i === 3 ? C.white : '#8a8a8a', width: 1.2 })
    p.paragraph(what, x, lineY + 16, colW - 16, stepStyle)
  })
}

// ---- 6. how a lead becomes a job ---------------------------------------------------------

function flow(p: PdfPage, ctx: Ctx): void {
  const f = ctx.f
  chrome(p, ctx, 6)
  let y = heading(p, '05', 'How your system works', 'From a Google search to a booked job, with nothing slipping through.', 28)
  y += 34
  const steps: [string, string][] = [
    ['Found', 'A homeowner searches Google or asks an AI, and lands on one of your pages.'],
    ['Reaches out', 'They call your business line, fill out your quote form, or chat on your site.'],
    ['Answered in seconds', "Form or chat: they get a text from your business right away. Missed call: they get a text back, so they don't move on to the next contractor."],
    ['You get the alert', 'The lead lands on your phone with their details and the conversation, so you can reply or book in a tap.'],
    ['Job done, review asked', 'When the job is finished, your customer gets a text asking for a Google review.'],
    ['The loop', 'Every new review makes your Google profile stronger, which brings in the next search. The system feeds itself.'],
  ]
  const textW = 286
  const startY = y
  const ends: number[] = []
  steps.forEach(([title, body], i) => {
    const cx = L + 12
    const cy = y + 7
    p.text(title, L + 38, y + 11.5, { font: 'bold', size: 12.5, tracking: -0.15, color: C.ink })
    const end = p.paragraph(body, L + 38, y + 18, textW, bodyStyle(9.8))
    ends.push(cy)
    p.circle(cx, cy, 12, i === steps.length - 1 ? { fill: C.white } : { fill: C.bg, stroke: '#8a8a8a', width: 1 })
    p.text(String(i + 1), cx, cy + 3.3, { font: 'bold', size: 9.5, color: i === steps.length - 1 ? C.black : C.ink, align: 'center' })
    y = end + 22
  })
  // The thread between the steps, drawn under nothing: it stops at each circle's edge.
  for (let i = 0; i < ends.length - 1; i++) p.line(L + 12, ends[i] + 12, L + 12, ends[i + 1] - 12, { stroke: '#333333', width: 1 })
  // The loop back from the last step to the first, along the left margin.
  const lx = L - 14
  p.path(
    [
      [L, ends[ends.length - 1]],
      [lx, ends[ends.length - 1]],
      [lx, ends[0]],
      [L - 4, ends[0]],
    ],
    { stroke: '#4a4a4a', width: 0.8, dash: [2, 2.4], join: 0 },
  )
  p.path(
    [
      [L - 7.5, ends[0] - 3.2],
      [L - 3, ends[0]],
      [L - 7.5, ends[0] + 3.2],
    ],
    { stroke: '#6a6a6a', width: 0.9 },
  )

  // A phone with the text a missed caller gets (the kit's words, src/lib/hl/client-kit.ts).
  const px = 396
  const pw = 162
  const py = startY - 4
  const ph = 318
  p.rect(px, py, pw, ph, { fill: '#0f0f0f', stroke: '#3a3a3a', width: 1.2, radius: 24 })
  p.rect(px + pw / 2 - 24, py + 10, 48, 11, { fill: '#000000', radius: 5.5 })
  p.circle(px + pw / 2, py + 44, 13, { fill: '#2a2a2a' })
  p.text(shortName(f.business).slice(0, 1).toUpperCase(), px + pw / 2, py + 48.5, { font: 'bold', size: 12, color: C.ink, align: 'center' })
  p.text(fit(shortName(f.business), 'bold', 8, pw - 24), px + pw / 2, py + 70, { font: 'bold', size: 8, color: C.ink, align: 'center' })
  p.text('Text message · now', px + pw / 2, py + 81, { size: 6.5, color: C.muted, align: 'center' })
  const sig = `- ${f.firstName || 'The team'} from ${shortName(f.business)}`
  const msg = `Hey, sorry I missed your call! I'll get back to you asap.\n\nIf you want to give me a few details about the job that would be great. You can click this link for a free quote ${f.site?.host ?? 'on our website'}\n\n${sig}`
  const bw = pw - 34
  const lines = wrap(msg, 'regular', 7.6, bw - 16)
  const bh = lines.length * 10.4 + 14
  const by = py + 94
  p.rect(px + 12, by, bw, bh, { fill: '#262626', radius: 10 })
  lines.forEach((line, i) => p.text(line, px + 20, by + 15 + i * 10.4, { size: 7.6, color: '#ededed' }))
  p.rect(px + pw - 12 - 70, by + bh + 10, 70, 22, { fill: C.white, radius: 10 })
  p.text('Sounds good!', px + pw - 12 - 35, by + bh + 24.5, { size: 7.6, color: C.black, align: 'center' })
  eyebrow(p, 'Example: what a missed caller gets', px + pw / 2, py + ph + 18, { align: 'center', size: 6.6, tracking: 1.3 })

  // What it adds up to, across the bottom.
  const ny = Math.max(y + 6, py + ph + 40, 624)
  const nh = 96
  p.rect(L, ny, CW, nh, { fill: C.card, stroke: C.cardLine, width: 0.7, radius: 10 })
  p.text('24/7', L + 24, ny + 62, { font: 'bold', size: 44, tracking: -1.6, color: '#8a8a8a', outline: 0.8 })
  const nx = L + 150
  p.text("It works while you're on the job.", nx, ny + 34, { font: 'bold', size: 13.5, tracking: -0.15, color: C.ink })
  p.paragraph(
    'Nights, weekends, or up a ladder: every form, chat and missed call gets a reply in seconds, and every lead lands in one place for you to pick up.',
    nx,
    ny + 42,
    R - 20 - nx,
    bodyStyle(9.8),
  )
}

// ---- 7. what you get, and your part ---------------------------------------------------------

function value(p: PdfPage, ctx: Ctx): void {
  const f = ctx.f
  chrome(p, ctx, 7)
  const price = priceWords(f.plan?.price)
  let y = heading(p, '06', 'What you get, and your part', price ? `All of this, for ${price}.` : 'All of this, for one monthly fee.', 30)
  y = p.paragraph(
    "Hiring each piece out on its own would mean a web designer, a hosting plan, an SEO writer, a phone and texting service, a review tool and a CRM, each with its own bill, login and learning curve. With Genisys it's one system, built and run for you.",
    L,
    y + 16,
    470,
    bodyStyle(11),
  )
  y += 24
  eyebrow(p, 'What it replaces', L, y)
  y += 10
  const tiles: [string, string][] = [
    ['Web designer', 'Design, build and changes'],
    ['Hosting and security', 'Kept online, fast and secure'],
    ['SEO writer', 'Answers to local questions'],
    ['Local landing pages', 'A page per service and town'],
    ['Business phone line', 'Calls ring your cell'],
    ['Text-back software', 'Replies in seconds'],
    ['Review tool', 'Google review requests'],
    ['Lead CRM and app', 'Every lead in one place'],
  ]
  const tw = (CW - 3 * 10) / 4
  const th = 54
  tiles.forEach(([title, sub], i) => {
    const x = L + (i % 4) * (tw + 10)
    const ty = y + Math.floor(i / 4) * (th + 8)
    p.rect(x, ty, tw, th, { fill: C.card, stroke: C.cardLine, width: 0.7, radius: 8 })
    mark(p, 'done', x + 16, ty + 16, 5.5)
    p.text(fit(title, 'bold', 9.6, tw - 20), x + 10, ty + 34, { font: 'bold', size: 9.6, tracking: -0.1, color: C.ink })
    p.text(fit(sub, 'regular', 7.6, tw - 20), x + 10, ty + 46, { size: 7.6, color: C.muted })
  })
  y += 2 * th + 8 + 26

  eyebrow(p, "Your part (it's small)", L, y)
  y += 10
  const line = f.line ? prettyLine(f.line.number) : null
  const parts: [string, string][] = [
    ['Answer fast', 'We text every lead the moment they reach out. Call or text them back and book it.'],
    ['Send us photos', 'Text us photos of your jobs and we’ll add them to your site. Real work builds trust faster than anything we write.'],
    line && f.automations?.reviews
      ? ['Text DONE', `When a job is finished, text DONE and your customer's cell to ${line.replace(/ /g, '\u00a0')}. We'll ask them for a review.`]
      : ['Tell us what changes', 'New service, new town or new hours? Text us and we’ll update your site. Every new town is a new page.'],
  ]
  const pw = (CW - 2 * 18) / 3
  let bottom = y
  parts.forEach(([title, body], i) => {
    const x = L + i * (pw + 18)
    p.line(x, y, x + pw, y, { stroke: C.line, width: 0.7 })
    p.text(pad(i + 1), x, y + 22, { font: 'bold', size: 9, tracking: 1, color: C.muted })
    p.text(title, x + 22, y + 22, { font: 'bold', size: 11.5, tracking: -0.1, color: C.ink })
    bottom = Math.max(bottom, p.paragraph(body, x, y + 30, pw, bodyStyle(9.2)))
  })

  // Their own links, in one row.
  const colW = CW / 4
  const handy: [string, string, string | null][] = []
  if (f.site) handy.push(['Website', f.site.host, f.site.url])
  if (line) handy.push(['Business line', line, null])
  if (f.reviewLink) {
    const bare = f.reviewLink.replace(/^https?:\/\/(www\.)?/, '')
    handy.push(['Google review link', measure(bare, 'regular', 10) <= colW - 14 ? bare : 'Tap to open', f.reviewLink])
  }
  if (f.appUrl) handy.push(['Genisys OS app', f.appUrl.replace(/^https?:\/\//, '').replace(/\/login\/?$/, ''), f.appUrl])
  if (handy.length) {
    y = bottom + 28
    eyebrow(p, 'Keep these handy', L, y)
    y += 10
    p.line(L, y, R, y, { stroke: C.line, width: 0.7 })
    handy.forEach(([label, shown, url], i) => {
      const x = L + i * colW
      eyebrow(p, fit(label.toUpperCase(), 'bold', 6.6, colW - 14, 1.3), x, y + 19, { size: 6.6, tracking: 1.3 })
      // A long address steps down a size or two before it's cut.
      const size = [10, 9.5, 9, 8.5].find((s) => measure(shown, 'regular', s) <= colW - 14) ?? 8.5
      const w = p.text(fit(shown, 'regular', size, colW - 14), x, y + 36, { size, color: C.ink })
      if (url) p.link(x, y + 25, w, 15, url)
    })
    bottom = y + 44
  }

  // The sign-off: one white band.
  const by = Math.max(bottom + 30, 628)
  const bh = 84
  p.rect(L, by, CW, bh, { fill: C.white, radius: 12 })
  gMark(p, L + 22, by + 24, 36, { square: C.black, g: C.white })
  p.text('Questions? Just reply to our text.', L + 76, by + 38, { font: 'bold', size: 15, tracking: -0.3, color: C.black })
  p.text("It comes straight to the Genisys team. We're glad you're with us.", L + 76, by + 56, { size: 9.5, color: '#3a3a3a' })
}

/** The whole packet as a PDF. */
export function renderPacket(f: PacketFacts, o: { compress?: boolean } = {}): Uint8Array {
  const doc = new PdfDocument()
  const ctx: Ctx = { f, total: 7, name: shortName(f.business) }
  cover(doc.addPage(), ctx)
  shortVersion(doc.addPage(), ctx)
  done(doc.addPage(), ctx)
  found(doc.addPage(), ctx)
  answers(doc.addPage(), ctx)
  flow(doc.addPage(), ctx)
  value(doc.addPage(), ctx)
  return doc.toBytes(
    { title: `${shortName(f.business)}: Delivery Packet`, author: 'Genisys', subject: 'What we have built for you, how it gets you found, and how it turns searches into booked jobs.', created: f.at },
    o,
  )
}
