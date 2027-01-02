/**
 * "Send Site Update" (Alex, 2026-11-25): the press in a client's Sites folder once their site is
 * live on its own domain. Texts the owner from Lead Genisys's GHL sub-account (the line the team's
 * client texts go out on): the first draft is up at their link, text us the changes, and their
 * Genisys OS login (a link to choose a password, as the client report sends it). Nothing goes out
 * without the press; each send is kept in AppSetting hl.siteUpdate:<clientId>. It goes out at any
 * hour (Alex, 2026-11-27: the 9 AM to 7 PM wait was taken off this text; whoever presses decides).
 * Since 2026-12-10 it can carry their Delivery Packet's link (a box ticked by default): the PDF is
 * made and kept first (src/lib/delivery-packet/packet.ts), and nothing goes out if it can't be.
 * Since 2026-12-14 the same message can go by email too (Alex: "Yes, add email"), from Alex's inbox;
 * the text still decides whether the send counts, and a failed email is reported, not retried.
 * Since 2026-12-29 it can carry the Google step (Alex: "why don't we add to that site update text telling
 * them what to do"): set up or claim their Google profile on their setup page, or put the site on the one
 * they have. The Google Profiles board (src/lib/gbp-setup.ts) says which, and records that it went.
 */
import { makePacket } from '@/lib/delivery-packet/packet'
import { prisma } from '@/lib/prisma'
import { sendSmsToPhone } from '@/lib/ghl'
import { sendEmail } from '@/lib/gmail'
import { EMAIL_RE, digits10 } from '@/lib/gbp-plan'
import { publicSetupLink, recordGoogleStepSent, siteUpdateGoogleStep } from '@/lib/gbp-setup'
import { TEAM_ALERT_PHONES } from '@/lib/team-sms'
import { siteHref } from '@/lib/site-status'
import { readProfile } from './accounts'
import { HlInputError } from './http'
import { inviteLogin, ownerStaffId } from './logins'
import { publicBase } from './twilio'
import { checkBody, checkEmailTo, googleStepLines, ownerContact, prettyPhone, readSentLog, SITE_UPDATE_EMAIL_FROM, SITE_UPDATE_EMAIL_FROM_NAME, SITE_UPDATE_LOG_KEY, siteUpdateBody, siteUpdateEmailSubject, siteUpdateReady, siteUpdateText, type GoogleStep, type GoogleStepKind, type SiteUpdateEmailed, type SiteUpdateLogin, type SiteUpdateSent, type SiteUpdateView } from './site-update-plan'

/** Lead Genisys's GHL sub-account, where the team's own texts to clients go out from. */
const SMS_VAULT_ENTRY = 'GHL Genisys Token'
/** Only the live Hub texts clients. */
const live = () => process.env.NODE_ENV === 'production'
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

async function gather(clientId: string) {
  return prisma.client.findUnique({
    where: { id: clientId },
    select: {
      id: true,
      name: true,
      contactName: true,
      contactPhone: true,
      contactEmail: true,
      address: true,
      siteUrl: true,
      archivedAt: true,
      intakes: { orderBy: { receivedAt: 'desc' }, take: 1, select: { fullName: true, customerPhone: true, leadEmail: true, businessAddress: true } },
      hlAccount: {
        select: {
          id: true,
          name: true,
          profile: true,
          archivedAt: true,
          timezone: true,
          numbers: { where: { status: 'active' }, select: { number: true } },
          members: { select: { user: { select: { email: true, passwordHash: true } } } },
        },
      },
    },
  })
}
type Client = NonNullable<Awaited<ReturnType<typeof gather>>>

/** The logins whose person has already chosen a password. */
const passworded = (a: Client['hlAccount']) => a?.members.filter((m) => m.user.passwordHash).map((m) => m.user.email) ?? []

function facts(c: Client) {
  const a = c.hlAccount && !c.hlAccount.archivedAt ? c.hlAccount : null
  const p = readProfile(a?.profile)
  const intake = c.intakes[0] ?? null
  const owner = ownerContact({
    profile: p,
    contactName: c.contactName,
    contactPhone: c.contactPhone,
    contactEmail: c.contactEmail,
    intake,
    notOwner: [...TEAM_ALERT_PHONES.map((t) => t.phone), ...(a?.numbers.map((n) => n.number) ?? [])],
  })
  return { a, p, owner, business: p.businessName || c.name }
}

async function sentLog(clientId: string): Promise<SiteUpdateSent[]> {
  const row = await prisma.appSetting.findUnique({ where: { key: SITE_UPDATE_LOG_KEY + clientId } }).catch(() => null)
  return readSentLog(row?.value)
}

/** An earlier site update that went out carried the Google step. */
const toldGoogle = (log: SiteUpdateSent[]) => log.some((s) => s.ok && !!s.google)

export async function siteUpdateView(clientId: string): Promise<SiteUpdateView | null> {
  const c = await gather(clientId)
  if (!c) return null
  const { a, owner, business } = facts(c)
  const r = siteUpdateReady(c)
  const log = await sentLog(clientId)
  // The board's trouble mustn't take the button away: the text can go without the step.
  const google = await siteUpdateGoogleStep(clientId, { sentBefore: toldGoogle(log) }).catch((err): GoogleStep => {
    console.error(`[site-update] ${business}'s Google step:`, err)
    return { kind: null, on: false, why: 'The Hub couldn’t read where their Google profile stands.' }
  })
  return {
    ready: r.ready,
    why: r.why,
    business,
    firstName: owner.firstName,
    siteUrl: c.siteUrl?.trim() ? siteHref(c.siteUrl.trim()) : null,
    to: owner.phone,
    email: owner.email,
    canLogin: !!a,
    logins: a?.members.map((m) => m.user.email) ?? [],
    passworded: passworded(a),
    signInUrl: `${publicBase()}/login`,
    google,
    last: log[log.length - 1] ?? null,
  }
}

/**
 * Text the owner from the line the team's client texts go out on; when GHL refuses that number
 * outright, from the sub-account's default. Anything else that goes wrong isn't tried again: GHL
 * may have taken it.
 */
export async function textClient(to: string, text: string, o: { firstName: string; business: string }): Promise<void> {
  const config = await prisma.remindersConfig.findUnique({ where: { id: 'singleton' }, select: { senderPhone: true } }).catch(() => null)
  const sender = config?.senderPhone?.trim() || null
  const params = { phone: `+1${to}`, message: text, firstName: o.firstName || undefined, companyName: o.business }
  const send = async (fromNumber: string | null) => {
    try {
      await sendSmsToPhone(SMS_VAULT_ENTRY, { ...params, fromNumber: fromNumber ?? undefined })
      return null
    } catch (err) {
      const why = message(err)
      // "GHL API error 400: …" is a no; a timeout, a 5xx or an unreadable answer isn't.
      return { why, refused: /GHL API error 4(?!08)\d\d/.test(why) }
    }
  }
  let bad = await send(sender)
  if (bad?.refused && sender) bad = await send(null)
  if (bad) throw new Error(bad.refused ? bad.why : `${bad.why} (it may have gone out)`)
}

/** `emailed`: the email copy's address when it went; `emailError`: why it didn't, when it was asked for. */
export type SendSiteUpdateResult = { ok: true; to: string; login: string | null; packet: boolean; google: GoogleStepKind | null; emailed: string | null; emailError: string | null } | { ok: false; reason: string }

/**
 * The press: checked again, then texted once and kept in the log. `to` is the owner's number as typed;
 * `message` is the message as the person sending it wrote it (the usual one when left out). The Delivery
 * Packet's link and their login, when they go, are always added after it. `includeGoogle` left out (a send
 * that isn't from the dialog): the usual message carries the Google step when it's on for them, a message
 * someone wrote doesn't.
 */
export async function sendSiteUpdate(
  clientId: string,
  o: { to: string; email: string | null; includeLogin: boolean; includePacket?: boolean; includeGoogle?: boolean; emailToo?: boolean; by: string; message?: string | null },
  at = new Date(),
): Promise<SendSiteUpdateResult> {
  const c = await gather(clientId)
  if (!c || c.archivedAt) return { ok: false, reason: 'This client is archived or gone.' }
  if (!live()) return { ok: false, reason: 'Only the live Hub texts clients.' }
  const r = siteUpdateReady(c)
  if (!r.ready) return { ok: false, reason: r.why ?? 'Not ready yet.' }
  const { a, p, owner, business } = facts(c)
  const to = digits10(o.to)
  if (to.length !== 10) return { ok: false, reason: 'That isn’t a 10-digit phone number.' }
  if (TEAM_ALERT_PHONES.some((t) => digits10(t.phone) === to) || a?.numbers.some((n) => digits10(n.number) === to)) {
    return { ok: false, reason: 'That number is Genisys’s own or the business’s line, not the owner’s.' }
  }
  // The message is checked before any login is made: a refused text shouldn't leave a fresh link behind.
  const usual = siteUpdateBody({ firstName: owner.firstName, siteUrl: siteHref(c.siteUrl!.trim()) })
  let body = usual
  if (typeof o.message === 'string') {
    const checked = checkBody(o.message, o.includeGoogle === true)
    if ('error' in checked) return { ok: false, reason: checked.error }
    body = checked.body
  }
  // The email copy's address is checked up front too (Alex, 2026-12-14: the same message by email).
  let emailTo: string | null = null
  if (o.emailToo) {
    const checked = checkEmailTo(o.email)
    if ('error' in checked) return { ok: false, reason: checked.error }
    emailTo = checked.email
  }
  if (o.includeLogin) {
    if (!a) return { ok: false, reason: 'They have no Genisys OS sub-account yet, so there’s no login to send. Untick the login, or set the sub-account up first.' }
    if (!EMAIL_RE.test((o.email ?? '').trim().toLowerCase())) return { ok: false, reason: 'Add the owner’s email: it’s what they sign in with.' }
  }
  // The Google step: which one is settled on a recent look at Maps, and there may be none left to send.
  let google: { kind: GoogleStepKind; lines: string } | null = null
  if (o.includeGoogle ?? body === usual) {
    try {
      const step = await siteUpdateGoogleStep(clientId, { sentBefore: toldGoogle(await sentLog(clientId)), fresh: true })
      if (step.kind && (o.includeGoogle || step.on)) google = { kind: step.kind, lines: googleStepLines(step.kind, { link: step.kind === 'link' ? '' : await publicSetupLink(clientId), siteUrl: siteHref(c.siteUrl!.trim()) }) }
    } catch (err) {
      console.error(`[site-update] ${business}'s Google step failed:`, err)
      return { ok: false, reason: `The Google step couldn’t be made (${message(err)}), so nothing was sent. Try again, or untick it to send the text without it.` }
    }
  }
  const loginEmail = (o.email ?? '').trim().toLowerCase()
  const hasPassword = passworded(a).includes(loginEmail)
  // The packet next, before any login is made: if it can't be made, nothing goes out.
  let packet: string | null = null
  if (o.includePacket) {
    try {
      packet = (await makePacket(clientId, { by: o.by, loginSending: o.includeLogin && !hasPassword })).url
    } catch (err) {
      console.error(`[site-update] ${business}'s Delivery Packet failed:`, err)
      return { ok: false, reason: `The Delivery Packet couldn’t be made (${message(err)}), so nothing was sent. Try again, or untick it to send the text without it.` }
    }
  }
  let login: SiteUpdateLogin | null = null
  if (o.includeLogin && hasPassword) login = { link: null, email: loginEmail, signInUrl: `${publicBase()}/login` }
  else if (o.includeLogin && a) {
    const email = loginEmail
    try {
      const staffId = await ownerStaffId(a.id, email, p.ownerName || c.contactName?.trim() || business, 'site update')
      login = { link: (await inviteLogin({ accountId: a.id, staffId, email, by: o.by, quiet: true })).link, email, signInUrl: `${publicBase()}/login` }
    } catch (err) {
      if (err instanceof HlInputError) return { ok: false, reason: err.message }
      throw err
    }
  }
  const text = siteUpdateText({ firstName: owner.firstName, siteUrl: siteHref(c.siteUrl!.trim()), login, body, google: google?.lines, packet })
  let ok = true
  let detail: string | null = null
  try {
    await textClient(to, text, { firstName: owner.firstName, business })
  } catch (err) {
    ok = false
    detail = message(err)
  }
  // The same message by email, whatever the text did: from Alex's inbox, so their reply (photos too) reaches him.
  let emailed: SiteUpdateEmailed | null = null
  if (emailTo) {
    try {
      await sendEmail({ accountEmail: SITE_UPDATE_EMAIL_FROM, fromName: SITE_UPDATE_EMAIL_FROM_NAME, to: emailTo, subject: siteUpdateEmailSubject(business), body: text })
      emailed = { to: emailTo, ok: true, detail: null }
    } catch (err) {
      emailed = { to: emailTo, ok: false, detail: message(err) }
    }
  }
  // A changed message is kept as written (what was said to them); the login link never is.
  const entry: SiteUpdateSent = { at: at.toISOString(), to: `+1${to}`, by: o.by, login: login?.email ?? null, ok, detail, ...(body !== usual ? { message: body } : {}), ...(packet ? { packet: true } : {}), ...(google ? { google: google.kind } : {}), ...(emailed ? { email: emailed } : {}) }
  const key = SITE_UPDATE_LOG_KEY + clientId
  const log = JSON.stringify([...(await sentLog(clientId)), entry].slice(-20))
  await prisma.appSetting.upsert({ where: { key }, create: { key, value: log }, update: { value: log } })
  // Their Google Profiles board keeps it too, so nobody sends the same page again. The text is out either way.
  if (google && (ok || emailed?.ok)) await recordGoogleStepSent(clientId, { kind: google.kind, to: `+1${to}`, ok, by: o.by }).catch((err) => console.error(`[site-update] recording ${business}'s Google step:`, err))
  console.log(`[site-update] ${o.by} texted ${business}'s site update to +1${to}: ${ok ? 'sent' : `failed (${detail})`}${google ? ` (with the Google step: ${google.kind})` : ''}${packet ? ' (with the Delivery Packet)' : ''}${login ? ` (with a login for ${login.email})` : ''}${emailed ? `; email to ${emailed.to}: ${emailed.ok ? 'sent' : `failed (${emailed.detail})`}` : ''}`)
  if (!ok) return { ok: false, reason: `The text didn’t go out: ${detail}${emailed?.ok ? ` The email did go to ${emailed.to}.` : ''}` }
  return { ok: true, to: prettyPhone(to), login: login?.email ?? null, packet: !!packet, google: google?.kind ?? null, emailed: emailed?.ok ? emailed.to : null, emailError: emailed && !emailed.ok ? emailed.detail : null }
}
