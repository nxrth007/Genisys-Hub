/**
 * The staff Knowledge Base (Alex, 2026-12-28: somewhere "information about what we build compiles and
 * compounds"). One dated entry per thing we built or decided: what it is, where it is in the Hub, why.
 * Staff write on /knowledge; Claude sessions use /api/knowledge (CLAUDE.md tells them when).
 *
 * One entry per thing: a second one with the same title is refused, so a change updates the first.
 * Never passwords, keys, card or Social Security numbers: `secretIn` refuses what looks like one. It
 * can't recognize a client's private details, so the rules handed to whoever writes say to leave them out.
 * Pure: the page, the routes and the tests load it.
 */

export type KnowledgeFields = {
  day: string
  title: string
  what: string
  place: string | null
  href: string | null
  why: string | null
}
export type KnowledgeEntryView = KnowledgeFields & {
  id: string
  createdBy: string | null
  updatedBy: string | null
  createdAt: string
  updatedAt: string
}

export const LIMITS = { title: 140, what: 3000, place: 160, href: 300, why: 2000 } as const

/** Sent with every list, so an assistant reading it can't miss them. */
export const RULES = [
  'Plain English, a few short sentences. Say what it does for us, not how the code works.',
  'One entry per thing. Search first (?q=); when something changed, PATCH its entry instead of adding another.',
  'Never a password, key, card number, or a client’s private details (phone, email, address, billing).',
  'Leave "why" out when the reason isn’t known. Never guess one.',
]

type Result<T> = { ok: true; data: T } | { ok: false; error: string }

/** Today in Boston, "2026-12-28". */
export function todayET(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

/** "Changes Board!" and "changes  board" are the same thing. */
export function titleKey(title: string): string {
  return title
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

const KEY_SHAPES: RegExp[] = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{6,}/,
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\b(?:rnd_|ghub_|gh[pousr]_|github_pat_|whsec_|xox[abeprs]-|pit-|apik_|GOCSPX-|AKIA|AIza|re_)[A-Za-z0-9_-]{10,}/,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/,
  /\bBearer\s+(?=\S*\d)[A-Za-z0-9._~+/=-]{12,}/i,
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/i,
]
/** "password: hunter2", "the api key is abc123": a label and then a value. "Password: in the Vault" is words, not one. */
const LABELLED = /\b(?:password|passcode|passwd|pwd|pin|api[ _-]?key|secret|access[ _-]?token|token)\b["']?\s*(?:[:=]|\bis\b)\s*["']?([^\s"',;]{4,})/gi

function luhn(digits: string): boolean {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i])
    if (i % 2 === 1) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
  }
  return sum % 10 === 0
}

/** What kind of secret the text seems to hold, or null. */
export function secretIn(text: string): 'a key or token' | 'a password' | 'a card number' | 'a Social Security number' | null {
  if (KEY_SHAPES.some((re) => re.test(text))) return 'a key or token'
  // One long unbroken run of letters and digits. 40 hex characters is a git commit, which is fine to mention.
  for (const [run] of text.matchAll(/[A-Za-z0-9]{32,}/g)) {
    if (/\d/.test(run) && /[A-Za-z]/.test(run) && !/^[0-9a-f]{40}$/.test(run)) return 'a key or token'
  }
  for (const m of text.matchAll(LABELLED)) {
    if (/\d/.test(m[1]) || /[!@#$%^&*]/.test(m[1])) return 'a password'
  }
  for (const [run] of text.matchAll(/(?<!\d)\d(?:[ -]?\d){12,18}(?!\d)/g)) {
    const digits = run.replace(/\D/g, '')
    if (/^[2-6]/.test(digits) && luhn(digits)) return 'a card number'
  }
  if (/(?<![\d-])\d{3}-\d{2}-\d{4}(?![\d-])/.test(text)) return 'a Social Security number'
  return null
}

function realDay(v: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

const FIELD_NAME: Record<keyof KnowledgeFields, string> = {
  day: 'The date',
  title: 'The title',
  what: '"What it is"',
  place: '"Where it is"',
  href: 'The link',
  why: '"Why"',
}

/** The fields the body names, cleaned, or the first thing wrong with them. */
function readFields(body: unknown): Result<Partial<KnowledgeFields>> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { ok: false, error: 'Send a JSON object.' }
  const b = body as Record<string, unknown>
  const unknown = Object.keys(b).filter((k) => !(k in FIELD_NAME))
  if (unknown.length) return { ok: false, error: `Unknown field: ${unknown.join(', ')}. Use ${Object.keys(FIELD_NAME).join(', ')}.` }

  const out: Partial<KnowledgeFields> = {}
  for (const key of Object.keys(FIELD_NAME) as (keyof KnowledgeFields)[]) {
    if (b[key] === undefined) continue
    if (b[key] !== null && typeof b[key] !== 'string') return { ok: false, error: `${FIELD_NAME[key]} must be text.` }
    let v = ((b[key] as string | null) ?? '').replace(/\r\n?/g, '\n').trim()
    if (key === 'title' || key === 'place') v = v.replace(/\s+/g, ' ')

    if (!v) {
      if (key === 'day' || key === 'title' || key === 'what') return { ok: false, error: `${FIELD_NAME[key]} can’t be empty.` }
      out[key] = null
      continue
    }
    if (key === 'day') {
      if (!realDay(v)) return { ok: false, error: 'The date must be a real day, like 2026-12-28.' }
    } else {
      if (v.length > LIMITS[key]) return { ok: false, error: `${FIELD_NAME[key]} is too long: ${v.length} characters, ${LIMITS[key]} at most.` }
      if (key === 'title' && !titleKey(v)) return { ok: false, error: 'The title needs letters or numbers.' }
      if (key === 'href' && !/^\/(?![/\\])[^\s\\]*$/.test(v)) return { ok: false, error: 'The link must be a page in the Hub, starting with one "/", like /payments.' }
      const secret = secretIn(v)
      if (secret) return { ok: false, error: `${FIELD_NAME[key]} looks like it holds ${secret}. Take it out: secrets belong in the Vault.` }
    }
    out[key] = v
  }
  return { ok: true, data: out }
}

export function parseNew(body: unknown, now: Date = new Date()): Result<KnowledgeFields> {
  const r = readFields(body)
  if (!r.ok) return r
  if (!r.data.title) return { ok: false, error: 'title is required.' }
  if (!r.data.what) return { ok: false, error: 'what is required: what it is, in plain English.' }
  return {
    ok: true,
    data: {
      day: r.data.day ?? todayET(now),
      title: r.data.title,
      what: r.data.what,
      place: r.data.place ?? null,
      href: r.data.href ?? null,
      why: r.data.why ?? null,
    },
  }
}

export function parseChanges(body: unknown): Result<Partial<KnowledgeFields>> {
  const r = readFields(body)
  if (r.ok && !Object.keys(r.data).length) return { ok: false, error: 'Nothing to change.' }
  return r
}

/** Every word typed has to appear somewhere in the entry. */
export function matches(e: KnowledgeFields, q: string): boolean {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const text = [e.title, e.what, e.place, e.why, e.day].filter(Boolean).join('\n').toLowerCase()
  return words.every((w) => text.includes(w))
}

/** Who wrote it. Claude and Grok sign in as the admin who made their access, so the entry says it was an AI. */
export function writerName(user: { name?: string | null; email?: string | null; viaClaude?: boolean }): string {
  const name = user.name?.trim() || user.email || 'Staff'
  return user.viaClaude ? `AI, signed in as ${name}` : name
}

type Row = KnowledgeFields & { id: string; createdBy: string | null; updatedBy: string | null; createdAt: Date; updatedAt: Date }
export function entryView(r: Row): KnowledgeEntryView {
  return {
    id: r.id,
    day: r.day,
    title: r.title,
    what: r.what,
    place: r.place,
    href: r.href,
    why: r.why,
    createdBy: r.createdBy,
    updatedBy: r.updatedBy,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
  }
}
