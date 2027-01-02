/**
 * A new client's first login to Genisys OS, right after the onboarding form (the why, the rules and the
 * words: ./first-login-plan.ts). Off until switched on (POST /api/admin/first-login { action: 'on' }).
 *
 *   1. startFirstLogin: as the form is taken in, their link is made, so the form's "You're in" page can show it.
 *   2. finishFirstLogin: once their sub-account exists, their login is made and the link goes by text and email.
 *   3. openFirstLogin: they open the link, and choose a password.
 *
 * Only a client the form just created gets one. A form that was linked to a client already on file (the
 * same business name, say) never does: whoever sent it must not get into that client's leads. Those
 * clients' logins go out as before, with Send Site Update or My Staff → Invite to log in.
 */
import { prisma } from '@/lib/prisma'
import { digits10, firstName } from '@/lib/gbp-plan'
import { sendEmail } from '@/lib/gmail'
import { hubLink } from '@/lib/hub-alerts'
import { textTeam } from '@/lib/team-sms'
import { linkSecret, newNonce } from '@/lib/tracker/token'
import { createAccountForClient } from './accounts'
import {
  accountLate,
  checkStartToken,
  FIRST_LOGIN_KEY,
  FIRST_LOGIN_ON_KEY,
  firstLoginEmail,
  firstLoginText,
  firstLoginTroubleText,
  readFirstLogin,
  startLinkExpired,
  startToken,
  startTokenClient,
  tooLateToTell,
  type FirstLogin,
  type Told,
} from './first-login-plan'
import { HlInputError } from './http'
import { inviteLogin, memberPasswordLink, ownerStaffId } from './logins'
import { lockedOut } from './open-account'
import { textClient } from './site-update'
import { SITE_UPDATE_EMAIL_FROM, SITE_UPDATE_EMAIL_FROM_NAME } from './site-update-plan'
import { ownerSuggestion } from './staff'
import { publicBase } from './twilio'

/** Who the login says it was set up by. */
const BY = 'onboarding form'
/** Only the live Hub texts and emails clients. */
const live = () => process.env.NODE_ENV === 'production'
const message = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 300)
const keyOf = (clientId: string) => FIRST_LOGIN_KEY + clientId

export const firstLoginOn = async (): Promise<boolean> => (await prisma.appSetting.findUnique({ where: { key: FIRST_LOGIN_ON_KEY } }))?.value === 'true'

export async function setFirstLogin(on: boolean): Promise<void> {
  const value = String(on)
  await prisma.appSetting.upsert({ where: { key: FIRST_LOGIN_ON_KEY }, create: { key: FIRST_LOGIN_ON_KEY, value }, update: { value } })
}

async function load(clientId: string): Promise<{ raw: string; rec: FirstLogin } | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: keyOf(clientId) }, select: { value: true } })
  const rec = readFirstLogin(row?.value)
  return row && rec ? { raw: row.value, rec } : null
}

const save = (clientId: string, rec: FirstLogin) => prisma.appSetting.update({ where: { key: keyOf(clientId) }, data: { value: JSON.stringify(rec) } })

function linkFor(clientId: string, rec: FirstLogin): string | null {
  const secret = linkSecret()
  return secret ? `${publicBase()}/login/start/${startToken(clientId, rec.nonce, secret)}` : null
}

/** The link for a client the onboarding form just created; null when this is switched off. Never throws: the form is waiting. */
export async function startFirstLogin(clientId: string, formAt: Date): Promise<string | null> {
  try {
    if (!(await firstLoginOn())) return null
    const fresh: FirstLogin = { v: 1, nonce: newNonce(), at: formAt.toISOString(), state: 'waiting', email: null, text: null, mail: null, why: null }
    // One already there is kept: its link may be out.
    const row = await prisma.appSetting.upsert({ where: { key: keyOf(clientId) }, create: { key: keyOf(clientId), value: JSON.stringify(fresh) }, update: {} })
    const rec = readFirstLogin(row.value)
    return rec ? linkFor(clientId, rec) : null
  } catch (err) {
    console.error(`[first-login] link for ${clientId}:`, message(err))
    return null
  }
}

const clientWithAccount = (clientId: string) =>
  prisma.client.findUnique({ where: { id: clientId }, select: { name: true, archivedAt: true, lifecycle: true, hlAccount: { select: { id: true, archivedAt: true } } } })

/**
 * Their sub-account is there: make the login and send them the link, once. Does nothing while there's no
 * account yet, or when there's no first login to finish. Claimed just before sending, so a restart in the
 * middle loses a message rather than sending it twice; the link on the form's last page works either way.
 */
export async function finishFirstLogin(clientId: string, now = Date.now()): Promise<void> {
  const got = await load(clientId)
  if (!got || got.rec.state !== 'waiting') return
  const c = await clientWithAccount(clientId)
  if (!c || c.archivedAt || lockedOut(c) || c.hlAccount?.archivedAt) {
    await save(clientId, { ...got.rec, state: 'done', why: 'The client is archived or gone.' })
    return
  }
  const account = c.hlAccount
  if (!account) return

  const link = linkFor(clientId, got.rec)
  const owner = await ownerSuggestion(account.id)
  const email = owner?.email ?? null
  let why: string | null = email ? null : 'The Hub has no email for them, and that’s what they sign in with.'
  if (email) {
    try {
      const staffId = await ownerStaffId(account.id, email, owner?.name || c.name, BY)
      await inviteLogin({ accountId: account.id, staffId, email, by: BY, quiet: true })
    } catch (err) {
      // An email that can't have a login (a Genisys address, another Hub login). Anything else is tried again.
      if (!(err instanceof HlInputError)) throw err
      why = err.message
    }
  }

  const quiet = why ?? (tooLateToTell(got.rec, now) ? 'The form reached the Hub too late to text them.' : !live() ? 'Only the live Hub texts clients.' : null)
  const claimed: FirstLogin = { ...got.rec, state: quiet ? 'done' : 'telling', email: why ? null : email, why: quiet }
  if ((await prisma.appSetting.updateMany({ where: { key: keyOf(clientId), value: got.raw }, data: { value: JSON.stringify(claimed) } })).count !== 1) return
  if (quiet || !email) {
    console.log(`[first-login] ${c.name}: ${why ? 'no login' : `login made for ${email}, nothing sent`}. ${quiet}`)
    if (why && live()) await tellTeam(clientId, c.name, why)
    return
  }

  const words = { firstName: firstName(owner?.name), email, link: (await memberPasswordLink(account.id, email, { make: false })) === 'chosen' ? null : link, signInUrl: `${publicBase()}/login` }
  const send = async (to: string, go: () => Promise<unknown>): Promise<Told> => {
    try {
      await go()
      return { to, ok: true, detail: null }
    } catch (err) {
      return { to, ok: false, detail: message(err) }
    }
  }
  const phone = digits10(owner?.phone ?? '')
  const mail = firstLoginEmail(words)
  const [text, mailed] = await Promise.all([
    phone ? send(`+1${phone}`, () => textClient(phone, firstLoginText(words), { firstName: words.firstName, business: c.name })) : null,
    // From Alex's inbox, like the onboarding emails, so their reply reaches him.
    send(email, () => sendEmail({ accountEmail: SITE_UPDATE_EMAIL_FROM, fromName: SITE_UPDATE_EMAIL_FROM_NAME, to: email, ...mail })),
  ])
  await save(clientId, { ...claimed, state: 'done', text, mail: mailed })
  const said = (what: string, t: Told | null) => `${what} ${t ? (t.ok ? 'sent' : `failed (${t.detail})`) : 'skipped (no cell number)'}`
  console.log(`[first-login] ${c.name}: login for ${email}; ${said('text', text)}; ${said('email', mailed)}`)
  if (!text?.ok && !mailed.ok) await tellTeam(clientId, c.name, `${text ? `The text failed: ${text.detail}.` : 'There is no cell number for them.'} The email failed: ${mailed.detail}.`)
}

const tellTeam = (clientId: string, business: string, why: string) =>
  textTeam(firstLoginTroubleText({ business, why, link: hubLink(`/sites/${clientId}`) }), 'Genisys OS login').catch((err) => console.warn(`[first-login] team text for ${clientId}:`, message(err)))

/** Nothing left to wait for: their account is there (made here when a deploy, say, cut onboarding off before it was), or never will be. */
async function accountReady(clientId: string, rec: FirstLogin, now: number): Promise<boolean> {
  const c = await clientWithAccount(clientId)
  if (!c || c.archivedAt || c.hlAccount) return true
  if (!accountLate(rec, now)) return false
  await createAccountForClient(clientId)
  return true
}

const EVERY_MS = 2 * 60_000
let lastRun = 0
let running = false

/** Scheduler: finish the ones a restart cut off between the form and the messages. */
export async function maybeFinishFirstLogins(now = Date.now()): Promise<number> {
  if (!live() || running || now - lastRun < EVERY_MS) return 0
  lastRun = now
  running = true
  try {
    const rows = await prisma.appSetting.findMany({ where: { key: { startsWith: FIRST_LOGIN_KEY }, value: { contains: '"state":"waiting"' } }, select: { key: true, value: true }, take: 20 })
    let n = 0
    for (const row of rows) {
      const clientId = row.key.slice(FIRST_LOGIN_KEY.length)
      const rec = readFirstLogin(row.value)
      // Onboarding itself normally gets to it; give it its few minutes first.
      if (!rec || !accountLate(rec, now)) continue
      try {
        if (await accountReady(clientId, rec, now)) await finishFirstLogin(clientId, now)
        n++
      } catch (err) {
        console.warn(`[first-login] ${clientId}:`, message(err))
      }
    }
    return n
  } finally {
    running = false
  }
}

/** What opening the link shows: not ready yet, choose a password, sign in (they've chosen one), or the link is over. */
export type OpenedFirstLogin = { state: 'waiting' } | { state: 'choose'; u: string; t: string } | { state: 'signin'; email: string } | { state: 'gone' }

export async function openFirstLogin(token: string, now = Date.now()): Promise<OpenedFirstLogin> {
  const gone: OpenedFirstLogin = { state: 'gone' }
  const clientId = startTokenClient(token)
  const secret = linkSecret()
  const found = clientId ? await load(clientId) : null
  if (!clientId || !secret || !found || !checkStartToken(token, found.rec.nonce, secret)) return gone

  let { rec } = found
  if (rec.state === 'waiting') {
    if (!(await accountReady(clientId, rec, now))) return { state: 'waiting' }
    await finishFirstLogin(clientId, now)
    rec = (await load(clientId))?.rec ?? rec
    if (rec.state === 'waiting') return { state: 'waiting' }
  }
  // A login taken away since, or a client who left, stays out: the link never makes one again.
  const c = await clientWithAccount(clientId)
  if (!rec.email || !c?.hlAccount || c.archivedAt || c.hlAccount.archivedAt || lockedOut(c)) return gone
  const link = await memberPasswordLink(c.hlAccount.id, rec.email, { make: !startLinkExpired(rec, now) })
  if (link === 'chosen') return { state: 'signin', email: rec.email }
  return link ? { state: 'choose', ...link } : gone
}

/** For GET /api/admin/first-login: the switch, and the last ones with how their messages went (never a link). */
export async function firstLoginView(): Promise<{ on: boolean; recent: (Omit<FirstLogin, 'v' | 'nonce'> & { clientId: string; client: string | null })[] }> {
  const [on, rows] = await Promise.all([firstLoginOn(), prisma.appSetting.findMany({ where: { key: { startsWith: FIRST_LOGIN_KEY } }, select: { key: true, value: true } })])
  const all = rows
    .flatMap((r) => {
      const rec = readFirstLogin(r.value)
      return rec ? [{ clientId: r.key.slice(FIRST_LOGIN_KEY.length), rec }] : []
    })
    .sort((a, b) => b.rec.at.localeCompare(a.rec.at))
    .slice(0, 30)
  const names = new Map((await prisma.client.findMany({ where: { id: { in: all.map((x) => x.clientId) } }, select: { id: true, name: true } })).map((c) => [c.id, c.name]))
  return { on, recent: all.map(({ clientId, rec: { at, state, email, text, mail, why } }) => ({ clientId, client: names.get(clientId) ?? null, at, state, email, text, mail, why })) }
}
