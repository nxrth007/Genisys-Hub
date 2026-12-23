import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { decryptSecret, encryptSecret } from '@/lib/crypto'
import { getWriterAccountEmail } from '@/lib/drive'
import { gbpBoard, idForToken, publicSetupLink, type GbpBoard } from '@/lib/gbp-setup'
import { sendEmail } from '@/lib/gmail'
import { WORK_PHOTO_KIND } from '@/lib/hl/work-photos'
import { mediaUrl } from '@/lib/hl/media'
import { placesApiKey } from '@/lib/places-key'
import { digits10, EMAIL_RE, ownHost, statesIn } from '@/lib/gbp-plan'
import {
  consentItems,
  CONSENT_PROMISES,
  CONSENT_VERSION,
  GBP_SCOPE,
  guidesIn,
  heldFields,
  locationTown,
  MIN_PHOTO_BYTES,
  noticeFor,
  PHOTOS_PER_RUN,
  pickLocation,
  postDue,
  postFrom,
  pruneChanges,
  READ_MASK,
  readMode,
  serviceAreaEdit,
  servicesEdit,
  townsToAdd,
  troubleOf,
  websiteEdit,
  type Change,
  type ConnectMode,
  type Edit,
  type Found,
  type GLocation,
  type Left,
  type Made,
  type Post,
  type Trouble,
} from '@/lib/gbp-connect-plan'

/**
 * Connect Google (rules in gbp-connect-plan.ts): the owner opens /gbp-setup/<token>/connect, sees exactly
 * what we'll do, and signs in with Google. The Hub then keeps their Business Profile current: the website
 * button, services, towns, job photos, and one update a week from the site's own guides.
 *
 * Off until Google opens its Business Profile API to our project (AppSetting `gbp.connect`, set by an admin
 * on Google Profiles). The Google app is its own, in the Vault as "Google Profile App" (client ID) and
 * "Google Profile App Secret": adding this permission to the calendar app would reopen that app's review.
 *
 * A connection is AppSetting `gbp.google.<clientId>`, changed only through change() (compare-and-swap); the
 * refresh token in it is encrypted. Google's answers are read live and never kept, except the profile's name
 * and what it said before an edit (30 days at most).
 */

const PREFIX = 'gbp.google.'
const KEY = (id: string) => `${PREFIX}${id}`
const MODE_KEY = 'gbp.connect'
const APP_VAULT: [string, string] = ['Google Profile App', 'Google Profile App Secret']
export const GOOGLE_CALLBACK = '/api/public/gbp/callback'
export const STATE_COOKIE = 'gbp_connect'
const SYNC_EVERY_MS = 23 * 3_600_000
const SYNC_LOST_MS = 10 * 60_000

const live = () => process.env.NODE_ENV === 'production'
const now = () => new Date().toISOString()
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

type Place = { account: string; name: string; title: string; town: string }

type Connection = {
  status: 'connected' | 'pick' | 'broken' | 'disconnected'
  email: string | null
  /** Encrypted, base64. */
  refresh: string | null
  nonce: string | null
  connectedAt: string | null
  /** What the owner agreed to, word for word. */
  consent: { at: string; version: number; items: string[] } | null
  location: Place | null
  /** Theirs to choose from, when we couldn't tell. */
  choices: Place[]
  made: Made
  /** Towns Google Maps has no place for: not looked up again. */
  noPlace: string[]
  changes: Change[]
  /** What was left alone last time, and why. */
  left: string[]
  trouble: { kind: Trouble; text: string; at: string } | null
  syncingAt: string | null
  lastSyncAt: string | null
  lastPostAt: string | null
  disconnectedAt: string | null
}

const blank = (): Connection => ({
  status: 'disconnected',
  email: null,
  refresh: null,
  nonce: null,
  connectedAt: null,
  consent: null,
  location: null,
  choices: [],
  made: {},
  noPlace: [],
  changes: [],
  left: [],
  trouble: null,
  syncingAt: null,
  lastSyncAt: null,
  lastPostAt: null,
  disconnectedAt: null,
})

function parse(raw: string | null | undefined): Connection | null {
  try {
    const p = raw ? (JSON.parse(raw) as Partial<Connection>) : null
    return p && typeof p === 'object' ? { ...blank(), ...p } : null
  } catch {
    return null
  }
}

const load = async (id: string) => parse((await prisma.appSetting.findUnique({ where: { key: KEY(id) }, select: { value: true } }))?.value)

/** Change a connection from exactly what's stored; again if someone else changed it meanwhile. False from the edit leaves it (null back). */
async function change(id: string, edit: (c: Connection) => void | false): Promise<Connection | null> {
  const key = KEY(id)
  for (let tries = 0; tries < 10; tries++) {
    const row = await prisma.appSetting.findUnique({ where: { key }, select: { value: true } })
    const c = parse(row?.value) ?? blank()
    if (edit(c) === false) return null
    c.changes = pruneChanges(c.changes, Date.now())
    const value = JSON.stringify(c)
    if (row) {
      if ((await prisma.appSetting.updateMany({ where: { key, value: row.value }, data: { value } })).count === 1) return c
      continue
    }
    try {
      await prisma.appSetting.create({ data: { key, value } })
      return c
    } catch (err) {
      if ((err as { code?: string }).code !== 'P2002') throw err
    }
  }
  throw new Error('Couldn’t save the Google connection: it keeps changing. Try again.')
}

// ---------------------------------------------------------------------------
// The switch and the Google app
// ---------------------------------------------------------------------------

export async function connectMode(): Promise<ConnectMode> {
  const row = await prisma.appSetting.findUnique({ where: { key: MODE_KEY }, select: { value: true } })
  try {
    return readMode((JSON.parse(row?.value ?? '{}') as { mode?: unknown }).mode)
  } catch {
    return 'off'
  }
}

export async function setConnectMode(mode: unknown, by: string | null): Promise<ConnectMode> {
  const next = readMode(mode)
  const value = JSON.stringify({ mode: next, by, at: now() })
  await prisma.appSetting.upsert({ where: { key: MODE_KEY }, create: { key: MODE_KEY, value }, update: { value } })
  return next
}

type App = { id: string; secret: string }

async function googleApp(): Promise<App | null> {
  const [id, secret] = [process.env.GBP_GOOGLE_CLIENT_ID?.trim(), process.env.GBP_GOOGLE_CLIENT_SECRET?.trim()]
  if (id && secret) return { id, secret }
  const read = async (name: string) => {
    const e = await prisma.vaultEntry.findFirst({ where: { name: { equals: name, mode: 'insensitive' } }, select: { ciphertext: true, nonce: true } })
    return e ? decryptSecret(e.ciphertext, e.nonce).trim() : ''
  }
  const [a, b] = await Promise.all(APP_VAULT.map(read))
  return a && b ? { id: a, secret: b } : null
}

/** For the strip on Google Profiles. */
export async function connectSettings(): Promise<{ mode: ConnectMode; app: boolean; connected: { id: string; status: Connection['status'] }[] }> {
  const [mode, app, rows] = await Promise.all([connectMode(), googleApp(), prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { key: true, value: true } })])
  return {
    mode,
    app: !!app,
    connected: rows.flatMap((r) => {
      const c = parse(r.value)
      return c && c.status !== 'disconnected' ? [{ id: r.key.slice(PREFIX.length), status: c.status }] : []
    }),
  }
}

// ---------------------------------------------------------------------------
// Talking to Google
// ---------------------------------------------------------------------------

class GoogleError extends Error {
  constructor(
    readonly kind: Trouble,
    text: string,
    /** Google said no, so nothing happened; false when it may have. */
    readonly refused: boolean,
  ) {
    super(text)
  }
}

async function call<T>(token: string | null, url: string, init: { method?: string; json?: unknown; form?: Record<string, string> } = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, {
      method: init.method ?? (init.json || init.form ? 'POST' : 'GET'),
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.json ? { 'Content-Type': 'application/json' } : init.form ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
      },
      ...(init.json ? { body: JSON.stringify(init.json) } : init.form ? { body: new URLSearchParams(init.form).toString() } : {}),
      signal: AbortSignal.timeout(20_000),
    })
  } catch (err) {
    throw new GoogleError('busy', `Google didn’t answer (${message(err)}).`, false)
  }
  const raw = await res.text().catch(() => '')
  if (!res.ok) {
    let said = raw
    try {
      const e = (JSON.parse(raw) as { error?: { message?: string } | string; error_description?: string }) ?? {}
      const main = typeof e.error === 'string' ? `${e.error}: ${e.error_description ?? ''}` : (e.error?.message ?? '')
      // The quota's size (0 for a project without access) is only in the details.
      const t = troubleOf(res.status, raw)
      said = t.kind === 'other' ? main : raw
    } catch {
      // not JSON: read as it is
    }
    const t = troubleOf(res.status, said)
    throw new GoogleError(t.kind, t.text, res.status < 500)
  }
  return (raw ? JSON.parse(raw) : {}) as T
}

const INFO = 'https://mybusinessbusinessinformation.googleapis.com/v1'
const ACCOUNTS = 'https://mybusinessaccountmanagement.googleapis.com/v1/accounts'
const V4 = 'https://mybusiness.googleapis.com/v4'
const TOKEN = 'https://oauth2.googleapis.com/token'

async function accessToken(c: Connection): Promise<string> {
  const app = await googleApp()
  if (!app) throw new GoogleError('other', `The Vault has no “${APP_VAULT[0]}”.`, true)
  if (!c.refresh || !c.nonce) throw new GoogleError('signed_out', 'Not connected.', true)
  const refresh = decryptSecret(Buffer.from(c.refresh, 'base64'), Buffer.from(c.nonce, 'base64'))
  const t = await call<{ access_token?: string }>(null, TOKEN, { form: { client_id: app.id, client_secret: app.secret, refresh_token: refresh, grant_type: 'refresh_token' } })
  if (!t.access_token) throw new GoogleError('signed_out', 'Google gave no access.', true)
  return t.access_token
}

/** Every profile the signed-in account manages. */
async function allLocations(token: string): Promise<Found[]> {
  const out: Found[] = []
  const accounts: string[] = []
  let page = ''
  do {
    const r = await call<{ accounts?: { name?: string }[]; nextPageToken?: string }>(token, `${ACCOUNTS}?pageSize=20${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`)
    accounts.push(...(r.accounts ?? []).flatMap((a) => (a.name ? [a.name] : [])))
    page = r.nextPageToken ?? ''
  } while (page && accounts.length < 40)
  for (const account of accounts) {
    page = ''
    do {
      const r = await call<{ locations?: GLocation[]; nextPageToken?: string }>(token, `${INFO}/${account}/locations?pageSize=100&readMask=${READ_MASK}${page ? `&pageToken=${encodeURIComponent(page)}` : ''}`)
      out.push(...(r.locations ?? []).map((location) => ({ account, location })))
      page = r.nextPageToken ?? ''
    } while (page && out.length < 300)
  }
  return out
}

const placeOf = (f: Found): Place => ({ account: f.account, name: f.location.name, title: f.location.title ?? '', town: locationTown(f.location) })

const detailsOf = (b: GbpBoard) => ({ ...b.prefill, ...b.state.values })
const siteOf = (b: GbpBoard): string | null => {
  const h = ownHost(b.client.siteUrl)
  return h ? `https://${h}` : null
}

function matchFor(b: GbpBoard, found: Found[]) {
  const x = detailsOf(b)
  return pickLocation(found, {
    name: x.businessName || b.client.name,
    phones: [x.phone, x.ownerPhone].map(digits10).filter(Boolean),
    site: siteOf(b),
    // Only a listing a person set or one that's surely theirs says which profile it is.
    placeIds: (b.state.lookup?.candidates ?? []).filter((c) => c.placeId && (c.byHand || c.matches.includes('same phone') || c.matches.includes('same website'))).map((c) => c.placeId),
  })
}

/** Another client's connection already keeps this profile. */
async function takenBy(id: string, location: string): Promise<boolean> {
  const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX }, value: { contains: `"${location}"` } }, select: { key: true, value: true } })
  return rows.some((r) => r.key !== KEY(id) && parse(r.value)?.location?.name === location)
}

// ---------------------------------------------------------------------------
// Connecting
// ---------------------------------------------------------------------------

const STATE_TTL = 3_600_000
const sign = (body: string) => {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET
  if (!secret) throw new Error('AUTH_SECRET is not set')
  return createHmac('sha256', secret).update(`gbp-connect:${body}`).digest('base64url')
}
const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)]
  return x.length === y.length && timingSafeEqual(x, y)
}

export type ConnectPage = {
  business: string
  first: string
  items: { title: string; detail: string }[]
  promises: string[]
  view: 'closed' | 'ready' | 'pick' | 'connected' | 'broken'
  /** Part of the connected address, enough to recognise: "sa…@gmail.com". */
  email: string | null
  profile: string | null
  choices: { name: string; title: string; town: string }[]
}

const hint = (email: string | null) => (email ? email.replace(/^(.{1,2})[^@]*/, '$1…') : null)

/** What the owner's page shows. The link's token is the access, as on their setup page. */
export async function connectPage(token: string): Promise<ConnectPage | null> {
  const id = await idForToken(token)
  const board = id ? await gbpBoard(id) : null
  if (!id || !board) return null
  const [c, mode, app] = await Promise.all([load(id), connectMode(), googleApp()])
  const x = detailsOf(board)
  const on = c && c.status !== 'disconnected' ? c.status : null
  return {
    business: x.businessName || board.client.name,
    first: x.ownerFirstName,
    items: consentItems(siteOf(board)?.replace(/^https:\/\//, '') ?? null),
    promises: CONSENT_PROMISES,
    view: on ?? (mode !== 'off' && app && board.active ? 'ready' : 'closed'),
    email: on ? hint(c!.email) : null,
    profile: on ? (c!.location?.title ?? null) : null,
    choices: on === 'pick' ? c!.choices.map(({ name, title, town }) => ({ name, title, town })) : [],
  }
}

/** They read the list and pressed Connect: Google's sign-in address, and the cookie that ties its answer to this browser. */
export async function startConnect(token: string, origin: string): Promise<{ url: string; cookie: string } | null> {
  const id = await idForToken(token)
  const board = id ? await gbpBoard(id) : null
  const [mode, app] = await Promise.all([connectMode(), googleApp()])
  if (!id || !board?.active || !app || mode === 'off') return null
  const cookie = randomBytes(18).toString('base64url')
  const body = Buffer.from(JSON.stringify({ k: token, t: Date.now(), v: CONSENT_VERSION })).toString('base64url')
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: app.id,
    redirect_uri: `${origin}${GOOGLE_CALLBACK}`,
    response_type: 'code',
    scope: `openid email ${GBP_SCOPE}`,
    access_type: 'offline',
    prompt: 'consent select_account',
    state: `${body}.${sign(`${body}.${cookie}`)}`,
  }).toString()
  return { url: url.toString(), cookie }
}

function readState(state: string | null, cookie: string | null): { token: string; at: number; trusted: boolean } | null {
  const [body, sig] = (state ?? '').split('.')
  if (!body || !sig) return null
  try {
    const d = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as { k?: unknown; t?: unknown; v?: unknown }
    if (typeof d.k !== 'string' || !/^[A-Za-z0-9_-]{20,40}$/.test(d.k) || typeof d.t !== 'number') return null
    return { token: d.k, at: d.t, trusted: !!cookie && same(sig, sign(`${body}.${cookie}`)) && Date.now() - d.t < STATE_TTL && d.v === CONSENT_VERSION }
  } catch {
    return null
  }
}

/** Why a sign-in didn't connect; the page has the words for each. */
export type ConnectFail = 'cancelled' | 'expired' | 'permission' | 'noprofile' | 'taken' | 'failed'

/** Google's sign-in coming back. The page to show next. */
export async function finishConnect(origin: string, q: { code: string | null; state: string | null; error: string | null; cookie: string | null }): Promise<string> {
  const s = readState(q.state, q.cookie)
  if (!s) return `${origin}/gbp-setup/expired/connect`
  const back = (e?: ConnectFail) => `${origin}/gbp-setup/${s.token}/connect${e ? `?e=${e}` : ''}`
  if (q.error) return back('cancelled')
  if (!s.trusted || !q.code) return back('expired')
  const id = await idForToken(s.token)
  const board = id ? await gbpBoard(id) : null
  const [app, mode] = await Promise.all([googleApp(), connectMode()])
  if (!id || !board?.active || !app || mode === 'off') return back('failed')
  let refresh = ''
  try {
    const t = await call<{ access_token?: string; refresh_token?: string; scope?: string }>(null, TOKEN, {
      form: { client_id: app.id, client_secret: app.secret, code: q.code, redirect_uri: `${origin}${GOOGLE_CALLBACK}`, grant_type: 'authorization_code' },
    })
    refresh = t.refresh_token ?? ''
    // Google lets them untick the box.
    if (!t.scope?.split(/\s+/).includes(GBP_SCOPE)) {
      if (refresh || t.access_token) await revoke(refresh || t.access_token!)
      return back('permission')
    }
    if (!t.access_token || !refresh) return back('failed')
    const who = await call<{ email?: string }>(t.access_token, 'https://openidconnect.googleapis.com/v1/userinfo')
    let place: Place | null = null
    let choices: Place[] = []
    let trouble: Connection['trouble'] = null
    try {
      const found = await allLocations(t.access_token)
      const m = matchFor(board, found)
      if (m.kind === 'none') {
        await revoke(refresh)
        return back('noprofile')
      }
      if (m.kind === 'one') place = placeOf(m.found)
      else choices = [...new Map(found.map((f) => [f.location.name, placeOf(f)])).values()].slice(0, 25)
    } catch (err) {
      // Connected all the same: which profile is theirs is settled on a later run.
      if (!(err instanceof GoogleError)) throw err
      trouble = { kind: err.kind, text: err.message, at: now() }
    }
    if (place && (await takenBy(id, place.name))) {
      await revoke(refresh)
      return back('taken')
    }
    const { ciphertext, nonce } = encryptSecret(refresh)
    await change(id, (c) => {
      const keep = { changes: c.changes, noPlace: c.noPlace, lastPostAt: c.lastPostAt, made: { ...(c.made.photos ? { photos: c.made.photos } : {}), ...(c.made.posts ? { posts: c.made.posts } : {}) } }
      Object.assign(c, blank(), keep, {
        status: choices.length ? 'pick' : 'connected',
        email: who.email ?? null,
        refresh: Buffer.from(ciphertext).toString('base64'),
        nonce: Buffer.from(nonce).toString('base64'),
        connectedAt: now(),
        consent: { at: new Date(s.at).toISOString(), version: CONSENT_VERSION, items: consentItems(ownHost(siteOf(board)) || null).map((i) => `${i.title}: ${i.detail}`) },
        location: place,
        choices,
        trouble,
      })
    })
    return back()
  } catch (err) {
    console.warn('[google connect]', message(err))
    if (refresh) await revoke(refresh)
    return back('failed')
  }
}

async function revoke(token: string): Promise<boolean> {
  return call(null, 'https://oauth2.googleapis.com/revoke', { form: { token } }).then(
    () => true,
    () => false,
  )
}

/** Which of their profiles is this business: the owner on their page, or staff on the board. */
export async function chooseProfile(id: string, name: unknown): Promise<{ ok: boolean; error?: string }> {
  const c = await load(id)
  const pick = c?.status === 'pick' ? c.choices.find((p) => p.name === name) : null
  if (!pick) return { ok: false, error: 'Pick one of the profiles on the list.' }
  if (await takenBy(id, pick.name)) return { ok: false, error: 'That profile is already connected to another business here.' }
  const done = await change(id, (s) => {
    if (s.status !== 'pick') return false
    s.status = 'connected'
    s.location = pick
    s.choices = []
  })
  return done ? { ok: true } : { ok: false, error: 'That changed a moment ago. Reload the page.' }
}

/** Ends it now: Google drops our access and we drop the sign-in. What was agreed and what we changed stay on record. */
export async function disconnectGoogle(id: string): Promise<boolean> {
  const c = await load(id)
  if (!c || c.status === 'disconnected') return false
  if (c.refresh && c.nonce) {
    try {
      await revoke(decryptSecret(Buffer.from(c.refresh, 'base64'), Buffer.from(c.nonce, 'base64')))
    } catch {
      // unreadable: deleting it is all that's left to do
    }
  }
  await change(id, (s) => {
    Object.assign(s, { status: 'disconnected', email: null, refresh: null, nonce: null, location: null, choices: [], left: [], trouble: null, syncingAt: null, disconnectedAt: now() })
    s.changes = s.changes.map((x) => ({ ...x, from: null, noticedAt: x.noticedAt ?? now() }))
  })
  return true
}

export async function pageAction(token: string, body: { action?: unknown; name?: unknown }): Promise<{ ok: boolean; error?: string }> {
  const id = await idForToken(token)
  if (!id) return { ok: false, error: 'This link is no longer valid.' }
  if (body.action === 'pick') return chooseProfile(id, body.name)
  if (body.action === 'disconnect') return { ok: await disconnectGoogle(id) }
  return { ok: false, error: 'unknown action' }
}

/** Their connect page. Works while the switch isn't off. */
export const connectLink = async (id: string): Promise<string> => `${await publicSetupLink(id)}/connect`

/** A new client whose form says they have a profile: the link for the form's last page, once the switch is on. */
export async function connectLinkForNewIntake(clientId: string): Promise<string | null> {
  try {
    if ((await connectMode()) !== 'on' || !(await googleApp())) return null
    const [board, c] = await Promise.all([gbpBoard(clientId), load(clientId)])
    if (!board?.active || board.intake.says !== 'yes' || (c && c.status !== 'disconnected')) return null
    return await connectLink(clientId)
  } catch (err) {
    console.warn(`[google connect] link for ${clientId}:`, message(err))
    return null
  }
}

export type OsConnect = { status: 'ready' | 'pick' | 'broken' | 'connected'; profile: string | null; last: { what: string; at: string } | null }

/**
 * The card on the client's Genisys OS dashboard: ask them to connect once the switch is on and they have a
 * profile, then what we last did. Null shows nothing. `href` is their connect page: owners only, since the
 * agreement on it is theirs to make.
 */
export async function osConnect(clientId: string): Promise<(OsConnect & { href: string }) | null> {
  const [c, mode] = await Promise.all([load(clientId), connectMode()])
  const on = c && c.status !== 'disconnected' ? c : null
  // Most dashboards stop here: this runs on every open.
  if (!on && mode !== 'on') return null
  const board = await gbpBoard(clientId)
  if (!board?.active) return null
  if (!on) {
    const s = board.effectiveStatus
    if (!(s === 'has_profile' || s === 'verified' || board.state.clientDoneAt) || !(await googleApp())) return null
  }
  const last = on?.changes.at(-1)
  return { status: on?.status === 'pick' || on?.status === 'broken' ? on.status : on ? 'connected' : 'ready', profile: on?.location?.title ?? null, last: last ? { what: last.what, at: last.at } : null, href: new URL(await connectLink(clientId)).pathname }
}

// ---------------------------------------------------------------------------
// Keeping the profile current
// ---------------------------------------------------------------------------

/** A page of the client's own site; null when it isn't there (or goes elsewhere). */
async function sitePage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000), headers: { 'User-Agent': 'GenisysHub' } })
    if (!res.ok || (res.url && ownHost(res.url) !== ownHost(url))) return null
    return (await res.text()).slice(0, 1_500_000)
  } catch {
    return null
  }
}

const REGIONS = new Set(['locality', 'sublocality', 'sublocality_level_1', 'administrative_area_level_2', 'postal_code'])

/** Google's place for a town, only when the name and the state both match. */
async function townPlace(key: string, town: string, state: string): Promise<{ placeId: string; placeName: string; town: string } | null> {
  const name = town.split(',')[0].trim()
  const r = await fetch('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.types' },
    body: JSON.stringify({ textQuery: `${name}, ${state}`, pageSize: 5, regionCode: 'US' }),
    signal: AbortSignal.timeout(15_000),
  })
  if (!r.ok) throw new GoogleError('busy', `Google Maps answered ${r.status}.`, true)
  const d = (await r.json()) as { places?: { id?: string; displayName?: { text?: string }; formattedAddress?: string; types?: string[] }[] }
  const hit = (d.places ?? []).find(
    (p) => p.id && p.displayName?.text?.trim().toLowerCase() === name.toLowerCase() && statesIn(p.formattedAddress).includes(state) && (p.types ?? []).some((t) => REGIONS.has(t)),
  )
  return hit ? { placeId: hit.id!, placeName: `${hit.displayName!.text}, ${state}, USA`, town: `${name}, ${state}` } : null
}

async function areaEdit(l: GLocation, c: Connection, board: GbpBoard): Promise<{ edit: Edit | Left | null; noPlace: string[] }> {
  const x = detailsOf(board)
  const towns = townsToAdd(
    l,
    x.serviceAreas.split('\n').filter((t) => !c.noPlace.includes(t.trim())),
    c.made,
  )
  if (!towns.length) return { edit: null, noPlace: [] }
  const probe = serviceAreaEdit(l, [], c.made)
  if (probe) return { edit: probe, noPlace: [] }
  const home = [...new Set([x.address, ...board.places].flatMap(statesIn))]
  const key = await placesApiKey()
  const places: { placeId: string; placeName: string; town: string }[] = []
  const noPlace: string[] = []
  for (const town of towns) {
    const own = statesIn(town.split(',').slice(1).join(','))
    const state = own.length === 1 ? own[0] : !own.length && home.length === 1 ? home[0] : null
    const hit = state ? await townPlace(key, town, state) : null
    if (hit) places.push(hit)
    else noPlace.push(town)
  }
  return { edit: serviceAreaEdit(l, places, c.made), noPlace }
}

/** Job photos on their Recent Work that Google hasn't had, oldest first. */
async function photosFor(clientId: string, sent: string[]): Promise<{ id: string; url: string }[]> {
  const account = await prisma.hlAccount.findUnique({ where: { clientId }, select: { id: true } })
  if (!account) return []
  const rows = await prisma.hlRecord.findMany({ where: { accountId: account.id, kind: WORK_PHOTO_KIND }, orderBy: { createdAt: 'asc' }, select: { data: true } })
  const ids = rows.flatMap((r) => {
    const d = (r.data ?? {}) as { mediaId?: unknown; shown?: unknown }
    return typeof d.mediaId === 'string' && d.shown !== false && !sent.includes(d.mediaId) ? [d.mediaId] : []
  })
  if (!ids.length) return []
  const media = await prisma.hlMedia.findMany({ where: { id: { in: ids }, accountId: account.id, sizeBytes: { gte: MIN_PHOTO_BYTES }, mimeType: { in: ['image/jpeg', 'image/png'] } }, select: { id: true, mimeType: true } })
  const by = new Map(media.map((m) => [m.id, m]))
  return ids.flatMap((i) => (by.has(i) ? [{ id: i, url: mediaUrl(by.get(i)!) }] : [])).slice(0, PHOTOS_PER_RUN)
}

/** The newest guide they haven't posted. `passed`: looked at and not fit to post, so not looked at again. */
async function nextPost(site: string, used: string[]): Promise<{ post: Post | null; passed: string[] }> {
  const map = await sitePage(`${site}/sitemap.xml`)
  const passed: string[] = []
  for (const url of guidesIn(map ?? '', site).filter((u) => !used.includes(u)).slice(0, 5)) {
    const html = await sitePage(url)
    if (html === null) continue
    const post = postFrom(url, html)
    if (post) return { post, passed }
    passed.push(url)
  }
  return { post: null, passed }
}

export type SyncResult = { ok: boolean; did: string[]; left: string[]; error: string | null }

/**
 * Bring one client's profile up to date. `dry` says what it would do and changes nothing. Each edit is
 * checked with Google before it's made and recorded the moment it is; a photo or a post is recorded first,
 * so one that went out as the Hub restarted isn't sent twice.
 */
export async function syncProfile(id: string, o: { by: string | null; dry?: boolean }): Promise<SyncResult> {
  const out: SyncResult = { ok: false, did: [], left: [], error: null }
  const stop = (error: string) => ({ ...out, error })
  const [first, board, mode] = await Promise.all([load(id), gbpBoard(id), connectMode()])
  if (!first || first.status === 'disconnected') return stop('Not connected.')
  if (mode === 'off') return stop('Connect Google is switched off.')
  if (first.status === 'pick') return stop('The owner needs to pick which profile is theirs.')
  if (!board?.active) return stop('Not an active client.')
  if (!o.dry) {
    if (!live()) return stop('Only the live Hub changes profiles.')
    const mine = await change(id, (c) => {
      if (c.status === 'disconnected' || (c.syncingAt && Date.now() - Date.parse(c.syncingAt) < SYNC_LOST_MS)) return false
      c.syncingAt = now()
    })
    if (!mine) return stop('Already being updated.')
  }
  const record = async (what: string, from: string | null, made: Made) => {
    out.did.push(what)
    if (o.dry) return
    await change(id, (c) => {
      if (c.status === 'disconnected') return false
      c.made = { ...c.made, ...made }
      c.changes.push({ at: now(), what, from, by: o.by, noticedAt: null })
    })
  }
  let trouble: Connection['trouble'] = null
  let noPlace: string[] = []
  try {
    let c = first
    const token = await accessToken(c)
    if (!c.location) {
      const found = await allLocations(token)
      const m = matchFor(board, found)
      if (m.kind !== 'one' || (await takenBy(id, m.found.location.name))) {
        if (!o.dry && m.kind === 'ask')
          await change(id, (s) => {
            s.status = 'pick'
            s.choices = [...new Map(found.map((f) => [f.location.name, placeOf(f)])).values()].slice(0, 25)
          })
        throw new GoogleError('other', m.kind === 'none' ? 'That Google account has no Business Profile.' : m.kind === 'ask' ? 'The owner needs to pick which profile is theirs.' : 'That profile is already connected to another client.', true)
      }
      const place = placeOf(m.found)
      c = { ...c, location: place }
      if (!o.dry) await change(id, (s) => void (s.location = place))
    }
    const { account, name } = c.location!
    const l = await call<GLocation>(token, `${INFO}/${name}?readMask=${READ_MASK}`)
    // The name we keep is refreshed on every look (Google's 30-day rule).
    const seen = placeOf({ account, location: { ...l, name } })
    if (!o.dry && (seen.title !== c.location!.title || seen.town !== c.location!.town)) await change(id, (s) => (s.location ? void (s.location = seen) : false))
    if (l.metadata?.hasVoiceOfMerchant === false) throw new GoogleError('other', 'The profile isn’t verified with Google yet, so nothing was changed.', true)
    if (/^CLOSED/.test(l.openInfo?.status ?? '')) throw new GoogleError('other', 'Google shows this business as closed, so nothing was changed.', true)
    const held = heldFields(l.metadata?.hasGoogleUpdated || l.metadata?.hasPendingEdits ? await call<{ diffMask?: string; pendingMask?: string }>(token, `${INFO}/${name}:getGoogleUpdated?readMask=websiteUri,serviceItems,serviceArea`) : null)

    // The website, services and towns.
    const site = siteOf(board)
    const siteUp = !!site && (await sitePage(site)) !== null
    const area = await areaEdit(l, c, board).catch((err) => ({ edit: { field: 'serviceArea', why: `Towns not looked up: ${message(err)}` } as Left, noPlace: [] }))
    noPlace = area.noPlace
    const x = detailsOf(board)
    for (const e of [websiteEdit(l, siteUp ? site : null, c.made), servicesEdit(l, x.services.split('\n'), c.made), area.edit]) {
      if (!e) continue
      if ('why' in e) {
        out.left.push(e.why)
        continue
      }
      if (held.has(e.field)) {
        out.left.push(`${e.what}: waiting, Google has its own change to that part.`)
        continue
      }
      try {
        const url = `${INFO}/${name}?updateMask=${e.field}`
        await call(token, `${url}&validateOnly=true`, { method: 'PATCH', json: e.body })
        if (!o.dry) await call(token, url, { method: 'PATCH', json: e.body })
        await record(e.what, e.from, e.made)
      } catch (err) {
        if (!(err instanceof GoogleError) || err.kind !== 'other') throw err
        out.left.push(`${e.what}: Google said no (${err.message})`)
      }
    }

    // Photos and the weekly update.
    const send = async (what: string, key: 'photos' | 'posts', item: string, make: () => Promise<unknown>, sent?: (s: Connection) => void) => {
      if (o.dry) return void out.did.push(what)
      await change(id, (s) => {
        s.made = { ...s.made, [key]: [...(s.made[key] ?? []), item].slice(-400) }
      })
      try {
        await make()
        await record(what, null, {})
        if (sent) await change(id, sent)
      } catch (err) {
        if (!(err instanceof GoogleError)) throw err
        // Refused for now: free to try again. Refused for good, or it may have gone: not sent twice.
        if (err.refused && err.kind !== 'other') await change(id, (s) => void (s.made = { ...s.made, [key]: (s.made[key] ?? []).filter((i) => i !== item) }))
        if (err.kind !== 'other') throw err
        out.left.push(`${what}: Google said no (${err.message})`)
      }
    }
    const photos = await photosFor(id, c.made.photos ?? [])
    for (const p of photos) await send('Added a job photo', 'photos', p.id, () => call(token, `${V4}/${account}/${name}/media`, { json: { mediaFormat: 'PHOTO', locationAssociation: { category: 'ADDITIONAL' }, sourceUrl: p.url } }))
    if (site && siteUp && postDue(c.lastPostAt, Date.now())) {
      const { post, passed } = await nextPost(site, c.made.posts ?? [])
      if (passed.length && !o.dry) await change(id, (s) => void (s.made = { ...s.made, posts: [...(s.made.posts ?? []), ...passed].slice(-400) }))
      if (post)
        await send(
          `Posted an update: ${post.summary.split('\n')[0]}`,
          'posts',
          post.url,
          () =>
            call(token, `${V4}/${account}/${name}/localPosts`, {
              json: { languageCode: 'en-US', summary: post.summary, callToAction: { actionType: 'LEARN_MORE', url: post.url }, ...(post.image ? { media: [{ mediaFormat: 'PHOTO', sourceUrl: post.image }] } : {}), topicType: 'STANDARD' },
            }),
          (s) => void (s.lastPostAt = now()),
        )
    }
    out.ok = true
  } catch (err) {
    const e = err instanceof GoogleError ? err : new GoogleError('other', message(err), true)
    trouble = { kind: e.kind, text: e.message, at: now() }
    out.error = e.message
  }
  if (!o.dry) {
    await change(id, (c) => {
      c.syncingAt = null
      if (c.status === 'disconnected') return
      c.lastSyncAt = now()
      c.trouble = trouble
      c.left = out.left.slice(0, 20)
      c.noPlace = [...new Set([...c.noPlace, ...noPlace])].slice(-100)
      if (trouble?.kind === 'signed_out') c.status = 'broken'
    })
    await sendNotice(id).catch((err) => console.warn('[google connect] notice:', message(err)))
  }
  return out
}

/** Tell the owner what changed, at the Google account they connected (within a day: Google's rule is 48 hours). */
async function sendNotice(id: string): Promise<boolean> {
  if (!live()) return false
  const [c, board] = await Promise.all([load(id), gbpBoard(id)])
  if (!c?.email || !EMAIL_RE.test(c.email) || !board || c.status === 'disconnected') return false
  const x = detailsOf(board)
  const mail = noticeFor({ first: x.ownerFirstName, business: x.businessName || board.client.name, changes: c.changes, page: await connectLink(id) })
  if (!mail) return false
  const at = now()
  const told = new Set(c.changes.filter((h) => !h.noticedAt).map((h) => `${h.at}${h.what}`))
  const mark = (from: string | null, to: string | null) =>
    change(id, (s) => {
      const hit = s.changes.filter((h) => h.noticedAt === from && told.has(`${h.at}${h.what}`))
      if (!hit.length) return false
      hit.forEach((h) => (h.noticedAt = to))
    })
  if (!(await mark(null, at))) return false
  try {
    await sendEmail({ accountEmail: process.env.AGENT_APPROVAL_FROM_EMAIL || (await getWriterAccountEmail()), to: c.email, subject: mail.subject, body: mail.body, fromName: 'Genisys' })
    return true
  } catch (err) {
    await mark(at, null)
    throw err
  }
}

let nextRun = 0
let running = false

/**
 * Scheduler: with the switch on, each connected profile once a day, two at a time every five minutes. A
 * client who's left is disconnected. Any notice that didn't go out is tried again, whatever the switch says.
 */
export async function maybeSyncGoogleProfiles(at = Date.now()): Promise<{ synced: number; changes: number } | null> {
  if (!live() || running || at < nextRun) return null
  running = true
  nextRun = at + 5 * 60_000
  try {
    const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: PREFIX } }, select: { key: true, value: true } })
    const all = rows.flatMap((r) => {
      const c = parse(r.value)
      return c && c.status !== 'disconnected' ? [{ id: r.key.slice(PREFIX.length), c }] : []
    })
    if (!all.length) return null
    const mode = await connectMode()
    let synced = 0
    let changes = 0
    for (const { id, c } of all) {
      const board = await gbpBoard(id).catch(() => undefined)
      if (board === undefined) continue
      // They've left us, or never said which profile is theirs: we don't hold on to the sign-in.
      if (!board?.active || (c.status === 'pick' && at - Date.parse(c.connectedAt ?? '') > 30 * 86_400_000)) {
        await disconnectGoogle(id)
        continue
      }
      // Not looked at for 30 days (Test, or switched off): Google's words about them go, our IDs stay.
      if (c.location?.title && at - Date.parse(c.lastSyncAt ?? c.connectedAt ?? '') > 30 * 86_400_000) await change(id, (s) => (s.location ? void (s.location = { ...s.location, title: '', town: '' }) : false))
      const due = mode === 'on' && c.status === 'connected' && (!c.lastSyncAt || at - Date.parse(c.lastSyncAt) >= SYNC_EVERY_MS)
      if (due && synced < 2) {
        const r = await syncProfile(id, { by: null })
        synced++
        changes += r.did.length
      } else if (c.changes.some((h) => !h.noticedAt)) await sendNotice(id).catch((err) => console.warn('[google connect] notice:', message(err)))
    }
    return synced ? { synced, changes } : null
  } finally {
    running = false
  }
}

/** For the client's board. Never the sign-in itself. */
export type ConnectView = Omit<Connection, 'refresh' | 'nonce' | 'made' | 'noPlace' | 'syncingAt'> & { mode: ConnectMode; app: boolean }

export async function connectView(id: string): Promise<ConnectView> {
  const [c, mode, app] = await Promise.all([load(id), connectMode(), googleApp()])
  const { status, email, connectedAt, consent, location, choices, changes, left, trouble, lastSyncAt, lastPostAt, disconnectedAt } = c ?? blank()
  return { mode, app: !!app, status, email, connectedAt, consent, location, choices, changes: changes.slice(-15).reverse(), left, trouble, lastSyncAt, lastPostAt, disconnectedAt }
}
