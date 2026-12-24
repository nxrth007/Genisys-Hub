import twilio from 'twilio'
import { prisma } from '@/lib/prisma'
import { getSecretByName } from '@/lib/vault-service'
import { HlInputError } from './http'
import { genisysSender } from './genisys-sender'
import { hubAddresses } from './hub-address'
import { alertQuery, type AlertTag } from './alert-failures-plan'

/**
 * Twilio for Genisys OS: the Hub's own Twilio account (Vault "Twilio Account
 * SID" + "Twilio Auth Token", the same ones src/lib/twilio.ts uses). Numbers
 * are bought into it per sub-account and pointed at the Hub's webhooks, so
 * texts and calls to a client's number land in that client's sub-account.
 */

export type TwilioClient = ReturnType<typeof twilio>

let cached: { client: TwilioClient; token: string; at: number } | null = null
const CACHE_MS = 5 * 60_000

async function creds(): Promise<{ client: TwilioClient; token: string }> {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached
  let sid: string
  let token: string
  try {
    ;[sid, token] = await Promise.all([getSecretByName('Twilio Account SID'), getSecretByName('Twilio Auth Token')])
  } catch {
    throw new HlInputError('Twilio isn’t set up: add "Twilio Account SID" and "Twilio Auth Token" to the Vault.')
  }
  cached = { client: twilio(sid.trim(), token.trim()), token: token.trim(), at: Date.now() }
  return cached
}

export async function twilioClient(): Promise<TwilioClient> {
  return (await creds()).client
}

/** Where Twilio reaches the Hub. */
export function publicBase(): string {
  return hubAddresses()[0]
}

export const HOOKS = {
  sms: '/api/hl/twilio/sms',
  voice: '/api/hl/twilio/voice',
  dial: '/api/hl/twilio/dial',
  status: '/api/hl/twilio/status',
} as const

export const hookUrl = (path: string) => `${publicBase()}${path}`

/** Form fields of a Twilio webhook request. */
export async function twilioParams(req: Request): Promise<Record<string, string>> {
  const form = await req.formData().catch(() => null)
  const out: Record<string, string> = {}
  form?.forEach((v, k) => {
    if (typeof v === 'string') out[k] = v
  })
  return out
}

/**
 * Is this really Twilio? Checks X-Twilio-Signature against the public URL
 * Twilio called (the Hub sits behind Render's proxy, so req.url is internal):
 * the address in use, or the first one, which numbers bought before a move still call.
 */
export async function isFromTwilio(req: Request, params: Record<string, string>): Promise<boolean> {
  const signature = req.headers.get('x-twilio-signature')
  if (!signature) return false
  const u = new URL(req.url)
  const { token } = await creds()
  return hubAddresses().some((base) => twilio.validateRequest(token, signature, `${base}${u.pathname}${u.search}`, params))
}

export type AvailableNumber = { number: string; friendly: string; locality: string | null; region: string | null }

export async function searchNumbers(o: { kind: 'toll_free' | 'local'; areaCode?: string; contains?: string }): Promise<AvailableNumber[]> {
  const client = await twilioClient()
  const area = (o.areaCode ?? '').replace(/\D/g, '')
  const contains = (o.contains ?? '').replace(/[^\d*]/g, '')
  const opts = { limit: 20, smsEnabled: true, voiceEnabled: true, ...(contains ? { contains } : {}) }
  const list =
    o.kind === 'toll_free'
      ? await client.availablePhoneNumbers('US').tollFree.list(opts)
      : await client.availablePhoneNumbers('US').local.list({ ...opts, ...(area.length === 3 ? { areaCode: Number(area) } : {}) })
  return list.map((n) => ({ number: n.phoneNumber, friendly: n.friendlyName, locality: n.locality || null, region: n.region || null }))
}

/** Buy a number into the Hub's Twilio account and point it at Genisys OS's webhooks. */
export async function buyNumber(accountId: string, number: string, kind: 'toll_free' | 'local') {
  const account = await prisma.hlAccount.findUnique({ where: { id: accountId }, select: { name: true } })
  if (!account) throw new HlInputError('Sub-account not found.')
  if (!/^\+1\d{10}$/.test(number)) throw new HlInputError('Pick a number from the search results.')
  const client = await twilioClient()
  const bought = await client.incomingPhoneNumbers.create({
    phoneNumber: number,
    // Twilio's own label for the number, as every number bought before the rename to Genisys OS has it.
    friendlyName: `Hell-level: ${account.name}`.slice(0, 64),
    smsUrl: hookUrl(HOOKS.sms),
    smsMethod: 'POST',
    voiceUrl: hookUrl(HOOKS.voice),
    voiceMethod: 'POST',
  })
  const hasDefault = await prisma.hlPhoneNumber.count({ where: { accountId, status: 'active', isDefault: true } })
  return prisma.hlPhoneNumber.create({
    data: {
      accountId,
      number: bought.phoneNumber,
      providerSid: bought.sid,
      kind,
      isDefault: !hasDefault,
    },
  })
}

/** Point an existing number's webhooks back at the Hub (after a manual change in Twilio, or an older number). */
export async function repointNumber(providerSid: string): Promise<void> {
  const client = await twilioClient()
  await client.incomingPhoneNumbers(providerSid).update({
    smsUrl: hookUrl(HOOKS.sms),
    smsMethod: 'POST',
    voiceUrl: hookUrl(HOOKS.voice),
    voiceMethod: 'POST',
  })
}

/** Give a number back to Twilio. Irreversible: the number can be bought by someone else. */
export async function releaseNumber(numberId: string): Promise<void> {
  const row = await prisma.hlPhoneNumber.findUnique({ where: { id: numberId } })
  if (!row || row.status !== 'active') throw new HlInputError('That number isn’t active.')
  if (row.providerSid) {
    const client = await twilioClient()
    await client.incomingPhoneNumbers(row.providerSid).remove()
  }
  await prisma.hlPhoneNumber.update({ where: { id: numberId }, data: { status: 'released', isDefault: false } })
}

/** `alert`: an owner alert, so its delivery receipt says whose it was and a failed one shows in the Office (./alert-failures.ts). */
export async function sendTwilioSms(o: { from: string; to: string; body: string; alert?: AlertTag }): Promise<{ sid: string; status: string }> {
  const client = await twilioClient()
  const m = await client.messages.create({ from: o.from, to: o.to, body: o.body, statusCallback: `${hookUrl(HOOKS.status)}${o.alert ? alertQuery(o.alert) : ''}` })
  return { sid: m.sid, status: m.status }
}

/**
 * A photo (or other file) from an inbound MMS, which Twilio keeps behind the account's credentials
 * and hands over through a short-lived redirect. Null when it isn't Twilio's, doesn't come, or is
 * bigger than `maxBytes`.
 */
export async function fetchTwilioMedia(url: string, maxBytes: number): Promise<{ bytes: Uint8Array; contentType: string } | null> {
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.hostname !== 'api.twilio.com') return null
  const { client, token } = await creds()
  // The redirect goes to Twilio's storage, where the Authorization header isn't sent on (nor wanted).
  const res = await fetch(u, { headers: { authorization: `Basic ${Buffer.from(`${client.accountSid}:${token}`).toString('base64')}` }, redirect: 'follow', signal: AbortSignal.timeout(20_000) })
  if (!res.ok || !res.body) return null
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let at = 0
  for (const c of chunks) {
    bytes.set(c, at)
    at += c.length
  }
  return { bytes, contentType: (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() }
}

/** Trial or Full (null when Twilio can't be reached). */
export async function twilioAccountType(): Promise<string | null> {
  const client = await twilioClient()
  return (await client.api.v2010.accounts(client.accountSid).fetch()).type ?? null
}

/**
 * Every Trust Hub profile on the account, with no cap: Twilio makes one for each client's toll-free filing and
 * lists the newest first, so a capped read loses Genisys's own primary profile, the oldest. (At 100, on
 * 2026-12-21, every filing was refused as if that profile weren't approved.)
 */
export function allCustomerProfiles(client: TwilioClient) {
  return client.trusthub.v1.customerProfiles.list()
}

/** Trust Hub policies: Genisys's primary business profile, and the profiles made for clients (A2P secondary, sole-proprietor starter). */
export const PRIMARY_PROFILE_POLICY = 'RN7a97559effdf62d00f4298208492a5ea'
const CLIENT_PROFILE_POLICIES = new Set(['RNdfbf3fae0e1107f8aded0e7cead80bf5', 'RN806dd6cd175f314e1f96a9727ee271f4'])
/** Twilio's policy names by sid, kept once read (a failed read is tried again next time). */
let policyNames: Map<string, string> | null = null

/** primary: Genisys's own business profile (toll-free verifications and every client's A2P profile hang off it). client: made for a client's A2P. */
export type ProfileKind = 'primary' | 'client' | 'other'

/**
 * Which Trust Hub profiles are Genisys's primary business profile. An account
 * can hold several approved profiles (Lead Genisys's holds two), and only the
 * primary one can have clients' profiles tied to it; anything unrecognised
 * counts as "other", never as primary.
 */
export async function profileKinds(client: TwilioClient, profiles: { policySid: string }[]): Promise<{ kind: ProfileKind; policy: string | null }[]> {
  if (!policyNames) {
    policyNames = await client.trusthub.v1.policies
      .list({ limit: 200 })
      .then((list) => new Map(list.map((p) => [p.sid, p.friendlyName])))
      .catch(() => null)
  }
  return profiles.map((p) => {
    const policy = policyNames?.get(p.policySid) ?? null
    const kind: ProfileKind =
      p.policySid === PRIMARY_PROFILE_POLICY || (!!policy && /primary/i.test(policy) && !/secondary/i.test(policy))
        ? 'primary'
        : CLIENT_PROFILE_POLICIES.has(p.policySid) || (!!policy && /secondary|starter/i.test(policy))
          ? 'client'
          : 'other'
    return { kind, policy }
  })
}

export type TwilioOverview = {
  ok: boolean
  error: string | null
  accountName: string | null
  accountStatus: string | null
  /** Trial | Full. A trial account holds one number, texts only verified numbers and can't register A2P. */
  accountType: string | null
  /** Trust Hub business profiles: toll-free verification needs one that Twilio approved. */
  profiles: { sid: string; name: string; status: string; kind: ProfileKind; policy: string }[]
  /** Genisys's own sending number (Lead Genisys's approved one): owner alerts and forwarded texts go from it while a client's number can't text. */
  hubNumber: string | null
}

export async function twilioOverview(): Promise<TwilioOverview> {
  const hubNumber = (await genisysSender().catch(() => null))?.number ?? null
  try {
    const client = await twilioClient()
    const acct = await client.api.v2010.accounts(client.accountSid).fetch()
    const list = await allCustomerProfiles(client).catch(() => [])
    const kinds = await profileKinds(client, list)
    const profiles = list.map((p, i) => ({ sid: p.sid, name: p.friendlyName, status: p.status, kind: kinds[i].kind, policy: kinds[i].policy ?? p.policySid }))
    return { ok: true, error: null, accountName: acct.friendlyName, accountStatus: acct.status, accountType: acct.type ?? null, profiles, hubNumber }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err), accountName: null, accountStatus: null, accountType: null, profiles: [], hubNumber }
  }
}

/** TwiML-safe text. */
export const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export function twiml(body: string): Response {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`, { headers: { 'content-type': 'text/xml' } })
}
