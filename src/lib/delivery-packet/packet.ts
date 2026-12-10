/**
 * The Delivery Packet's server side (./plan.ts says what it is). Gathers a client's facts from the
 * Hub and from their live site, draws the PDF (./render.ts), keeps each one that goes out in a text
 * (DeliveryPacket: the newest PACKETS_KEPT per client) and serves it at /packet/<token>.
 *
 * The live site is read the way a visitor's browser would: its llms.txt, its sitemap and one town
 * page, each with a short timeout and a size cap. Whatever can't be read is left out of the packet.
 */
import { randomBytes } from 'node:crypto'
import { prisma } from '@/lib/prisma'
import { siteHref } from '@/lib/site-status'
import { clientSubscriptionsView } from '@/lib/stripe-billing'
import { TEAM_ALERT_PHONES } from '@/lib/team-sms'
import { readProfile } from '@/lib/hl/accounts'
import { ownDomain, ownerContact } from '@/lib/hl/site-update-plan'
import { publicBase } from '@/lib/hl/twilio'
import { PACKET_TOKEN, PACKETS_KEPT, pageTitle, siteMapFrom, type PacketFacts, type TextingState } from './plan'
import { renderPacket, shortName } from './render'

const FETCH_MS = 8_000
const MAX_BYTES = 2_000_000
const STRIPE_MS = 6_000
const UA = { 'user-agent': 'Mozilla/5.0 (compatible; GenisysHub/1.0; delivery packet)' }

/** A page of their site as text: null when it doesn't answer in time or isn't there. Read up to MAX_BYTES. */
async function fetchText(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: UA, redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(FETCH_MS) })
    if (!res.ok || !res.body) {
      await res.body?.cancel().catch(() => undefined)
      return null
    }
    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (total < MAX_BYTES) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      total += value.byteLength
    }
    await reader.cancel().catch(() => undefined)
    return Buffer.concat(chunks).subarray(0, MAX_BYTES).toString('utf8')
  } catch {
    return null
  }
}

/** What their live site lists about itself, and one town page's title for the example search. */
async function readSite(siteUrl: string | null): Promise<Pick<PacketFacts, 'site' | 'map' | 'sample'>> {
  const host = ownDomain(siteUrl)
  if (!host || !siteUrl) return { site: null, map: null, sample: null }
  const url = siteHref(siteUrl.trim())
  let origin: string
  try {
    origin = new URL(url).origin
  } catch {
    return { site: null, map: null, sample: null }
  }
  const [llms, sitemap] = await Promise.all([fetchText(`${origin}/llms.txt`), fetchText(`${origin}/sitemap.xml`)])
  const map = siteMapFrom({ llms, sitemap, host })
  let sample: PacketFacts['sample'] = null
  const town = map?.towns[0]
  // Only a page on their own site: a sitemap can list anything.
  if (town && ownDomain(town.url) === host) {
    const html = await fetchText(town.url)
    const title = html ? pageTitle(html) : null
    if (title) sample = { title, url: town.url }
  }
  return { site: { url, host }, map, sample }
}

/** Their plan as Stripe bills it, when Stripe answers in time and the subscription is running. */
async function planFor(clientId: string): Promise<PacketFacts['plan']> {
  let timer: NodeJS.Timeout | undefined
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), STRIPE_MS)
  })
  const view = await Promise.race([clientSubscriptionsView().catch(() => null), late])
  clearTimeout(timer)
  const s = view?.byClient[clientId]?.subscription
  if (!s || !['trialing', 'active', 'past_due'].includes(s.status) || !(s.plan || s.price)) return null
  return { name: s.plan, price: s.price }
}

const texting = (v: string | null | undefined): TextingState =>
  v === 'approved' ? 'approved' : v === 'pending' || v === 'in_review' ? 'pending' : v === 'rejected' ? 'rejected' : 'none'

async function gather(clientId: string) {
  return prisma.client.findUnique({
    where: { id: clientId },
    select: {
      id: true,
      name: true,
      contactName: true,
      contactPhone: true,
      contactEmail: true,
      siteUrl: true,
      intakes: { orderBy: { receivedAt: 'desc' }, take: 1, select: { fullName: true, customerPhone: true, leadEmail: true } },
      seoSite: { select: { gscProperty: true } },
      hlAccount: {
        select: {
          profile: true,
          archivedAt: true,
          numbers: { where: { status: 'active' }, orderBy: { createdAt: 'asc' }, select: { number: true, kind: true, verificationStatus: true, forwardTo: true } },
          workflows: { select: { template: true, status: true } },
          members: { select: { id: true } },
        },
      },
    },
  })
}

/**
 * Everything the packet says about this client, as of now. `loginSending`: the text it goes with
 * carries their Genisys OS login link. Null when the client is gone.
 */
export async function packetFacts(clientId: string, o: { loginSending: boolean }, at = new Date()): Promise<PacketFacts | null> {
  const c = await gather(clientId)
  if (!c) return null
  const a = c.hlAccount && !c.hlAccount.archivedAt ? c.hlAccount : null
  const p = readProfile(a?.profile)
  const owner = ownerContact({
    profile: p,
    contactName: c.contactName,
    contactPhone: c.contactPhone,
    contactEmail: c.contactEmail,
    intake: c.intakes[0] ?? null,
    notOwner: [...TEAM_ALERT_PHONES.map((t) => t.phone), ...(a?.numbers.map((n) => n.number) ?? [])],
  })
  const [site, plan] = await Promise.all([readSite(c.siteUrl), planFor(c.id)])
  const line = a?.numbers.find((n) => n.kind === 'toll_free') ?? null
  const live = (t: string) => !!a?.workflows.some((w) => w.template === t && w.status === 'published')
  const review = (p.reviewLink ?? '').trim()
  return {
    business: (p.businessName || c.name).replace(/\s+/g, ' ').trim(),
    firstName: owner.firstName,
    at,
    ...site,
    plan,
    line: line ? { number: line.number, texting: texting(line.verificationStatus), ringsOwner: !!line.forwardTo } : null,
    automations: a ? { quoteForm: live('quote_form'), chat: live('chat_widget'), missedCall: live('missed_call'), reviews: live('review_request') } : null,
    reviewLink: /^https:\/\/\S+$/i.test(review) ? review : null,
    searchConsole: !!c.seoSite?.gscProperty?.trim(),
    login: !a ? 'not_on_os' : o.loginSending ? 'sending' : a.members.length ? 'has' : 'none',
    appUrl: a ? `${publicBase()}/login` : null,
  }
}

/** The packet as it would go now, not kept: the dialog's Preview. Null when the client is gone. */
export async function previewPacket(clientId: string, o: { loginSending: boolean }): Promise<{ pdf: Uint8Array; business: string } | null> {
  const f = await packetFacts(clientId, o)
  return f ? { pdf: renderPacket(f), business: f.business } : null
}

/**
 * Make the packet for a text that's about to go, and keep it: its link goes in the text. Older ones
 * past the newest PACKETS_KEPT are deleted. Throws when the client is gone or it can't be kept.
 */
export async function makePacket(clientId: string, o: { by: string; loginSending: boolean }): Promise<{ token: string; url: string; bytes: number }> {
  const f = await packetFacts(clientId, { loginSending: o.loginSending })
  if (!f) throw new Error('The client is gone.')
  const pdf = renderPacket(f)
  const token = randomBytes(16).toString('base64url')
  await prisma.deliveryPacket.create({ data: { token, clientId, business: f.business, pdf: new Uint8Array(pdf), bytes: pdf.byteLength, createdBy: o.by } })
  const older = await prisma.deliveryPacket.findMany({ where: { clientId }, orderBy: { createdAt: 'desc' }, skip: PACKETS_KEPT, select: { id: true } })
  if (older.length) await prisma.deliveryPacket.deleteMany({ where: { id: { in: older.map((r) => r.id) } } }).catch(() => undefined)
  console.log(`[delivery-packet] ${o.by} made ${shortName(f.business)}'s packet (${pdf.byteLength.toLocaleString('en-US')} bytes)`)
  return { token, url: `${publicBase()}/packet/${token}`, bytes: pdf.byteLength }
}

/** A kept packet by its link's token: null for a token that isn't one, or a packet no longer kept. */
export async function packetByToken(token: string): Promise<{ pdf: Uint8Array; business: string; bytes: number } | null> {
  if (!PACKET_TOKEN.test(token)) return null
  const row = await prisma.deliveryPacket.findUnique({ where: { token }, select: { pdf: true, business: true, bytes: true } })
  return row ? { pdf: new Uint8Array(row.pdf), business: row.business, bytes: row.bytes } : null
}
