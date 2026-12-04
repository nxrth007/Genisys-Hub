import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { parseUsAddress } from '@/lib/address-parse'
import { GEO_RESET } from '@/lib/geocode'
import { completeBusinessAddress } from '@/lib/intake-tidy'
import { einProblem, einRefused, filingNames, usableEin } from '@/lib/ein'
import { readProfile } from './accounts'
import { HlInputError } from './http'
import { renderTemplate } from './merge'
import { canWithdrawFiling, deleteStillRunning, prettyPhone } from './number-plan'
import { firstPhone, splitName } from './phone'
import { asSettings, consentsOf } from './forms'
import { fillLegalLinksFromSite, isHubUrl, resolveLegalLinks, siteFormPages } from './legal-links'
import { PRIMARY_PROFILE_POLICY, profileKinds, publicBase, twilioClient, type TwilioClient } from './twilio'

/**
 * Toll-free verification: texting for toll-free numbers with no A2P fees.
 *
 * Local (10DLC) numbers are registered for A2P instead (a2p.ts: a brand and
 * a campaign, about $19.50 once and $1.50 a month). Toll-free numbers are
 * verified differently: one form per number, filed with Twilio's API from
 * what the Hub already knows (business name, website, EIN from onboarding,
 * the opt-in form, sample messages), free, no code from the client. Twilio
 * says it reviews within about three business days; until then a toll-free
 * number can't text (owner notifications fall back to the Hub's own number
 * meanwhile).
 *
 * Each filing carries the client's own details (name, website, address and
 * contact) and no CustomerProfileSid: Twilio makes the client's profile from
 * them. Twilio refuses those details alongside a profile, and Genisys's own
 * profile would file the client as the agency (rejection 30474, "Need end
 * business"). Genisys's approved primary profile is still needed on the
 * account first.
 */

const SETTINGS_KEY = 'hl.twilio'

export type HlTwilioSettings = {
  /** Genisys's Trust Hub business profile (BU…). Blank = the first Twilio-approved one. */
  customerProfileSid?: string
  /** Where Twilio emails verification updates. */
  notificationEmail?: string
}

export async function readTwilioSettings(): Promise<HlTwilioSettings> {
  const row = await prisma.appSetting.findUnique({ where: { key: SETTINGS_KEY } })
  try {
    return row ? (JSON.parse(row.value) as HlTwilioSettings) : {}
  } catch {
    return {}
  }
}

export async function saveTwilioSettings(s: HlTwilioSettings): Promise<void> {
  const value = JSON.stringify(s)
  await prisma.appSetting.upsert({ where: { key: SETTINGS_KEY }, create: { key: SETTINGS_KEY, value }, update: { value } })
}

/**
 * Genisys's own approved primary Trust Hub profile: the account needs it
 * before any toll-free filing, and every client's A2P profile is tied to it. The
 * account also holds other approved profiles (the ones A2P makes for
 * clients, and Lead Genisys's second business profile), so a profile only
 * counts when its policy is the primary business one, and one that's tied
 * to another profile is a client's whatever its policy says.
 */
export async function primaryProfile(client?: TwilioClient): Promise<{ sid: string; name: string; individual: boolean }> {
  const s = await readTwilioSettings()
  const twilio = client ?? (await twilioClient())
  const profiles = await twilio.trusthub.v1.customerProfiles.list({ limit: 100 })
  const kinds = await profileKinds(twilio, profiles)
  const policyOf = new Map(profiles.map((p, i) => [p.sid, kinds[i].policy ?? '']))
  const individual = (sid: string) => /individual/i.test(policyOf.get(sid) ?? '')
  const result = (p: { sid: string; friendlyName: string }) => ({ sid: p.sid, name: p.friendlyName, individual: individual(p.sid) })
  const primary = profiles.filter((_, i) => kinds[i].kind === 'primary')
  const tied = async (sid: string) => (await twilio.trusthub.v1.customerProfiles(sid).customerProfilesEntityAssignments.list({ limit: 50 })).some((a) => a.objectSid.startsWith('BU'))
  const picked = primary.find((p) => p.sid === s.customerProfileSid?.trim())
  if (picked && !(primary.length > 1 && (await tied(picked.sid)))) return result(picked)
  // A business profile before an individual's; Twilio's primary business policy first of all.
  const rank = (p: { sid: string; policySid: string }) => (p.policySid === PRIMARY_PROFILE_POLICY ? 0 : individual(p.sid) ? 2 : 1)
  const candidates = primary.filter((p) => p.status === 'twilio-approved').sort((a, b) => rank(a) - rank(b))
  let approved = candidates[0]
  if (candidates.length > 1) {
    for (const p of candidates) {
      if (!(await tied(p.sid))) {
        approved = p
        break
      }
    }
  }
  if (!approved) {
    throw new HlInputError(
      'Twilio needs Genisys’s primary business profile approved: in the Twilio Console open Trust Hub → Customer Profiles, create the Primary Business Profile (choose “ISV / Reseller”), and wait for “Twilio Approved”. Then file again.',
    )
  }
  return result(approved)
}

export async function primaryProfileSid(client?: TwilioClient): Promise<string> {
  return (await primaryProfile(client)).sid
}

/** Why a client's A2P can't hang off this account's primary profile, or null when it can. */
export function individualProfileProblem(p: { name: string; individual: boolean }): string | null {
  return p.individual
    ? `Genisys’s Twilio primary profile (“${p.name}”) is for an individual. Registering a business’s A2P needs a Primary Business Profile set up as “ISV Reseller or Partner”: in the Twilio Console open Trust Hub → Customer Profiles → Create Primary Business Profile, fill it in for Lead Genisys LLC, and wait for “Twilio Approved”. Then file again.`
    : null
}

const STATUS: Record<string, string> = {
  PENDING_REVIEW: 'pending',
  IN_REVIEW: 'in_review',
  TWILIO_APPROVED: 'approved',
  TWILIO_REJECTED: 'rejected',
}

export const formUrl = (formId: string) => `${publicBase()}/hl/f/${formId}`

/** The toll-free registry's limits (Twilio answers "Invalid use case summary" past 500; Plivo, on the same registry, documents them). */
const TFV_LIMITS = { useCaseSummary: 500, productionMessageSample: 1000, optInConfirmationMessage: 500, helpMessageSample: 500, additionalInformation: 1000 } as const

/** How the business texts, within the registry's 500 characters: the first wording that fits (no links: they're in the opt-in field). */
function summaryOf(name: string, promos: boolean): string {
  const promo = promos ? 'Occasional promotions (1-2 a month) go only to people who also tick the separate, optional marketing checkbox.' : 'No marketing lists.'
  const versions = [
    [`${name} is a local contractor. It texts people who ask for an estimate on the quote form on its website.`, 'The form has an optional, unchecked checkbox to agree to texts, with links to the privacy policy and terms.', 'Texts are about their request: the estimate, appointments and project updates.', promo, 'Reply STOP to opt out.'],
    [`${name} texts people who ask for an estimate on its website's quote form.`, 'Its checkbox to agree to texts is optional and unchecked, with links to the privacy policy and terms.', 'Texts cover the estimate, appointments and project updates.', promo, 'Reply STOP to opt out.'],
  ].map((v) => v.join(' '))
  return versions.find((v) => v.length <= TFV_LIMITS.useCaseSummary) ?? versions[versions.length - 1].slice(0, TFV_LIMITS.useCaseSummary)
}

/**
 * What a client's toll-free verification says, from their sub-account's
 * business profile and their own site: the same filing whether it goes to
 * Twilio (a Genisys OS number, verificationDraft) or into GHL's own form (a
 * number in their GHL sub-account, src/lib/ghl-number/register.ts). Throws
 * with what's missing.
 */
/** The first person in an owner answer that names two ("Fadi Kahlil and Chris Cepeda" → "Fadi Kahlil"). */
function firstPerson(raw: string | null | undefined): string {
  return (raw ?? '').split(/\s+(?:and|&)\s+|\s*[,/;]\s*/i)[0]?.trim() ?? ''
}

export async function tollFreeFiling(accountId: string) {
  const account = await prisma.hlAccount.findUnique({ where: { id: accountId }, include: { forms: { where: { archivedAt: null } } } })
  if (!account) throw new HlInputError('The client’s Genisys OS sub-account is gone.')
  // A client's own privacy and terms pages (the site's repo, else the live site) fill blank links, looked for now: an
  // earlier look may have come before the site was up (Jcore, 2026-12-03; see legalLookDue).
  const clientId = account.clientId
  if (clientId) await fillLegalLinksFromSite(accountId, { fresh: true })
  const p = readProfile((await prisma.hlAccount.findUniqueOrThrow({ where: { id: accountId }, select: { profile: true } })).profile)
  // The site the filing names is the one its opt-in form and policy pages are on: the site link in
  // Clients (the site we built), else the profile's website. A website typed at onboarding can be
  // their old site (American Home Innovations: .com, while the new site is .org), and a mismatch
  // with the policy pages gets a filing rejected.
  const siteLink = (clientId ? (await prisma.client.findUnique({ where: { id: clientId }, select: { siteUrl: true } }))?.siteUrl?.trim() : '') || p.website?.trim() || ''
  const missing = [
    !p.businessName && 'business name',
    !siteLink && 'website',
    !p.notifyEmail && 'notification email',
  ].filter(Boolean)
  if (missing.length) throw new HlInputError(`Fill in the business profile first: ${missing.join(', ')} (Settings → Business Profile).`)
  // Twilio requires a contact phone: the owner's (onboarding) phone, else the business phone; an answer
  // with two numbers ("571-… and 301-…", American Home Innovations) gives the first.
  const contactPhone = firstPhone(p.notifyPhone) ?? firstPhone(p.businessPhone)
  if (!contactPhone) throw new HlInputError(`Add a phone number for ${p.businessName} in Settings → Business Profile: Twilio needs a contact phone for the business.`)
  const helpPhone = firstPhone(p.businessPhone) ?? contactPhone
  const website = /^https?:\/\//i.test(siteLink) ? siteLink : `https://${siteLink}`
  // Genisys OS's own forms (an imported GHL form isn't served from here).
  const own = account.forms.filter((f) => !f.ghlId)
  // A form with the separate promotional box means some texts are marketing, and the filing has to say so.
  const promos = own.some((f) => consentsOf(asSettings(f.settings)).some((c) => c.kind === 'marketing'))
  const legal = resolveLegalLinks(accountId, p)
  // Reviewers check the business's own site: the Hub's pages (its domain or Render's) get a registration rejected.
  if (isHubUrl(legal.privacy) || isHubUrl(legal.terms))
    throw new HlInputError(
      `Twilio needs ${p.businessName}’s own privacy policy and terms pages, on its website; the Hub’s pages won’t pass review. ${clientId ? 'Genisys OS looks for /privacy and /terms on their site (Clients → the site: its repo, else the live site), so this clears once the site is live there. If the site has them at other addresses, put the links in Settings → Business Profile.' : 'Put their links in Settings → Business Profile.'}`,
    )
  // Twilio makes the client's own profile from the filing, so the address has to be whole. A street with no
  // town or ZIP (Concrete masonry's “13982 Sheldon rd”, 2026-11-14) is looked up on the address map where
  // the business works and saved to the profile first (src/lib/intake-tidy.ts); a person is asked only when
  // nothing confirms it.
  let addr = parseUsAddress(p.address)
  if (!(addr.street && addr.city && addr.state && addr.zip) && clientId) {
    const whole = await completeBusinessAddress(clientId, p.address)
    if (whole) {
      await saveCompletedAddress(accountId, clientId, p.address ?? '', whole.address)
      console.log(`[genisys-os] completed ${p.businessName}’s address for its toll-free filing: ${whole.address} (${whole.how})`)
      addr = parseUsAddress(whole.address)
    }
  }
  if (!(addr.street && addr.city && addr.state && addr.zip))
    throw new HlInputError(
      `Add ${p.businessName}’s full business address in Settings → Business Profile: street, city, state and ZIP${p.address?.trim() ? ` (it says “${p.address.trim()}”)` : ''}. Twilio makes the client’s own profile from it.`,
    )
  // Where people opt in: the quote form on the client's own pages, never a Hub address.
  const pages = clientId ? await siteFormPages(clientId) : []
  const optInPages = pages.length ? pages : [website]
  // One person and one number, as a message would say them (owner answers can name two of each).
  const person = firstPerson(p.ownerName || p.ownerFirstName)
  // A registered business files with its EIN. With none the filing can carry (blank, "Don't know", or one that
  // can't be real, like the 09-… that All Appliance Repair typed), it goes in as a sole proprietor: under the
  // owner's own name, trading as the business without its "LLC" or "Inc." (Twilio rejects a sole proprietor whose
  // name says it's registered: 30915, Clinton Cook Services LLC, 2026-12-02). Alex's rule since 2026-12-02: no
  // chasing a client for an EIN they should have sent. An owner answer that isn't a person's name ("Sampson
  // Development Group, LLC") leaves the business's own name, as Forte's approved filing had.
  const { ein, legalName: business, trade, dba } = filingNames({ ein: p.ein, legalName: p.legalName, businessName: p.businessName!, owner: person })
  const einWrong = einProblem(p.ein)
  if (einWrong) console.log(`[genisys-os] ${p.businessName}: ${einWrong.replace(/\(\d[\d-]*\)/, '(…)')}, so its toll-free filing goes without it, as a sole proprietor`)
  const sample = renderTemplate(
    "Hey {{contact.first_name}}! Just got your quote form.\n\nI'll be in touch with you shortly. Please feel free to reach out to us directly at {{account.business_phone}}\n\n- {{account.owner_name}} at {{account.business_name}}\n\nReply STOP to opt out.",
    { contact: { firstName: 'Jennifer' }, account: { ...p, businessName: trade, businessPhone: prettyPhone(helpPhone), ownerName: person || p.ownerName } },
  )
  const owner = splitName(person)
  return {
      businessName: business,
      ...(dba ? { doingBusinessAs: dba } : {}),
      businessWebsite: website,
      businessType: (ein ? 'PRIVATE_PROFIT' : 'SOLE_PROPRIETOR') as 'PRIVATE_PROFIT' | 'SOLE_PROPRIETOR',
      ...(ein ? { businessRegistrationNumber: ein, businessRegistrationAuthority: 'EIN' as const, businessRegistrationCountry: 'US' } : {}),
      businessStreetAddress: addr.street,
      businessCity: addr.city,
      businessStateProvinceRegion: addr.state,
      businessPostalCode: addr.zip,
      businessCountry: 'US',
      ...(owner.firstName ? { businessContactFirstName: owner.firstName, businessContactLastName: owner.lastName ?? owner.firstName } : {}),
      businessContactEmail: (p.notifyEmail ?? '').split(/[,;\s]+/)[0],
      businessContactPhone: contactPhone,
      useCaseCategories: promos ? ['CUSTOMER_CARE', 'MARKETING'] : ['CUSTOMER_CARE'],
      useCaseSummary: summaryOf(trade, promos),
      productionMessageSample: sample,
      optInType: 'WEB_FORM' as const,
      optInImageUrls: optInPages,
      optInConfirmationMessage: `${trade}: thanks for reaching out! We'll text you about your request. Msg & data rates may apply. Reply STOP to opt out, HELP for help.`,
      helpMessageSample: `${trade}: for help call ${prettyPhone(helpPhone)} or visit ${website}. Reply STOP to opt out.`,
      messageVolume: '1,000',
      privacyPolicyUrl: legal.privacy,
      termsAndConditionsUrl: legal.terms,
      additionalInformation: `Filed by Genisys (marketing agency) on behalf of its client, which owns this number’s traffic. Consent is collected on the quote form on the client’s own website (${optInPages.join(' and ')}): optional, unchecked checkboxes, with links to its privacy policy and terms.`,
      externalReferenceId: accountId,
      ageGatedContent: false,
  }
}

/**
 * The whole address goes into the Business Profile (and the client record's copy, while it still reads as
 * before), unless someone changed the profile's address meanwhile.
 */
async function saveCompletedAddress(accountId: string, clientId: string, was: string, address: string): Promise<void> {
  const row = await prisma.hlAccount.findUnique({ where: { id: accountId }, select: { profile: true } })
  const profile = readProfile(row?.profile)
  if ((profile.address ?? '').trim() !== was.trim()) return
  await prisma.hlAccount.update({ where: { id: accountId }, data: { profile: { ...profile, address } as Prisma.InputJsonValue } })
  await prisma.client.updateMany({ where: { id: clientId, OR: [{ address: was }, { address: null }] }, data: { address, ...GEO_RESET } })
}

export type TollFreeFiling = Awaited<ReturnType<typeof tollFreeFiling>>

/** What would be filed for a Genisys OS number, for the review screen and the request itself. Throws with what's missing. */
export async function verificationDraft(numberId: string) {
  const number = await prisma.hlPhoneNumber.findUnique({ where: { id: numberId } })
  if (!number || number.status !== 'active') throw new HlInputError('That number isn’t active.')
  if (number.kind !== 'toll_free') throw new HlInputError('Only toll-free numbers are verified this way. Local numbers are registered for A2P instead (the Texting panel on the number).')
  if (!number.providerSid) throw new HlInputError('The number has no Twilio id; buy it through Genisys OS.')
  return { number, request: { tollfreePhoneNumberSid: number.providerSid, ...(await tollFreeFiling(number.accountId)) } }
}

/** Twilio refuses a field past the registry's limit; say which, before anything is sent. */
function checkLengths(request: Record<string, unknown>): void {
  for (const [field, max] of Object.entries(TFV_LIMITS)) {
    const v = request[field]
    if (typeof v === 'string' && v.length > max) throw new HlInputError(`The filing’s ${field} is ${v.length} characters; Twilio takes ${max}. Shorten it in Settings → Business Profile (the business name, phone or website).`)
  }
}

/**
 * File (or re-file after a rejection) the toll-free verification for a number. A re-filing edits the
 * rejected one; `editReason` is the note Twilio's reviewer reads about what changed (Twilio takes 100
 * characters at most and refuses the whole edit past that, so a longer one is cut).
 */
export async function submitVerification(numberId: string, o: { editReason?: string } = {}): Promise<{ status: string; sid: string }> {
  const { number, request } = await verificationDraft(numberId)
  if (number.verificationStatus === 'approved') throw new HlInputError('This number is already approved.')
  if ((number.verificationStatus === 'pending' || number.verificationStatus === 'in_review') && number.verificationSid) {
    throw new HlInputError('A verification is already with Twilio for this number. Use “Check status”.')
  }
  const client = await twilioClient()
  // A rejected verification is edited and resubmitted rather than filed again.
  const v = await sendFiling(client, request, { editSid: number.verificationStatus === 'rejected' ? number.verificationSid : null, editReason: o.editReason })
  const status = STATUS[v.status] ?? 'pending'
  await prisma.hlPhoneNumber.update({
    where: { id: numberId },
    data: { verificationSid: v.sid, verificationStatus: status, verificationNote: null, verificationAt: new Date() },
  })
  return { status, sid: v.sid }
}

/**
 * Withdraw a filing Twilio is still reviewing and file the profile as it is now, for a client who changed
 * their name, website or policy pages after it went in (Luxury Solutions, 2026-12-04: filed on a domain
 * dropped an hour later). Twilio edits only rejected filings; for one in review its own way is deleting it
 * and filing again, and the new one starts at the back of the queue. Everything is checked before the old
 * one goes, so a filing that can't be sent leaves it in place.
 */
export async function withdrawAndRefile(numberId: string): Promise<{ status: string; sid: string; withdrawn: string }> {
  const { number, request } = await verificationDraft(numberId)
  const can = canWithdrawFiling(number)
  if (!can.ok || !number.verificationSid) throw new HlInputError(`There’s nothing to withdraw: ${can.reason}.`)
  const withdrawn = number.verificationSid
  checkLengths(request)
  const client = await twilioClient()
  await primaryProfileSid(client)
  try {
    await client.messaging.v1.tollfreeVerifications(withdrawn).remove()
  } catch (err) {
    // Already deleted at Twilio (in its Console): nothing left to withdraw.
    if ((err as { status?: number } | null)?.status !== 404) throw err
  }
  // Until the new one is in, the number has no filing: if it fails, the page offers a plain filing.
  await prisma.hlPhoneNumber.update({
    where: { id: numberId },
    data: { verificationSid: null, verificationStatus: 'none', verificationNote: `Withdrew ${withdrawn} to file again.`, verificationAt: null },
  })
  const v = await fileAfterDelete(client, request)
  const status = STATUS[v.status] ?? 'pending'
  await prisma.hlPhoneNumber.update({
    where: { id: numberId },
    data: { verificationSid: v.sid, verificationStatus: status, verificationNote: null, verificationAt: new Date() },
  })
  return { status, sid: v.sid, withdrawn }
}

/** A new filing right after a delete: Twilio refuses it until the delete is done, so it's tried again a few times (about half a minute in all). */
async function fileAfterDelete(client: TwilioClient, request: Parameters<typeof sendFiling>[1]) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await sendFiling(client, request, {})
    } catch (err) {
      if (attempt >= 6 || !deleteStillRunning(err instanceof Error ? err.message : String(err))) throw err
      await new Promise((resolve) => setTimeout(resolve, 2000 * attempt))
    }
  }
}

/** A filing to Twilio: a new one, or an edit of the rejected one (`editSid`) with the note its reviewer reads. */
async function sendFiling(client: TwilioClient, request: Awaited<ReturnType<typeof verificationDraft>>['request'], o: { editSid?: string | null; editReason?: string }) {
  checkLengths(request)
  const notificationEmail = (await readTwilioSettings()).notificationEmail?.trim() || 'alex@leadgenisys.com'
  // The account needs Genisys's approved primary profile, but the filing goes without it (see the top of this file).
  await primaryProfileSid(client)
  const params = { ...request, notificationEmail }
  return o.editSid
    ? client.messaging.v1.tollfreeVerifications(o.editSid).update({ ...params, editReason: o.editReason?.trim().slice(0, 100) || 'Updated details after review' })
    : client.messaging.v1.tollfreeVerifications.create(params)
}

/** Ask Twilio where a verification stands. A new rejection of the EIN is filed again at once without it (refileWithoutEin). */
export async function refreshVerification(numberId: string): Promise<{ status: string; note: string | null; refiled?: string }> {
  const number = await prisma.hlPhoneNumber.findUnique({ where: { id: numberId } })
  if (!number?.verificationSid) throw new HlInputError('Nothing filed for this number yet.')
  const client = await twilioClient()
  const v = await client.messaging.v1.tollfreeVerifications(number.verificationSid).fetch()
  const status = STATUS[v.status] ?? number.verificationStatus
  const note = v.rejectionReason || (v.errorCode ? `Error ${v.errorCode}` : null)
  if (status === 'rejected' && number.verificationStatus !== 'rejected' && number.kind === 'toll_free' && einRefused(note, v.errorCode)) {
    const refiled = await refileWithoutEin({ id: number.id, accountId: number.accountId, verificationSid: number.verificationSid }, client, v)
    if (refiled) return refiled
  }
  await prisma.hlPhoneNumber.update({ where: { id: numberId }, data: { verificationStatus: status, verificationNote: note } })
  return { status, note }
}

/**
 * Twilio couldn't match the EIN on file to the business (30527: All Pro Painting's looked real, 2026-12-01).
 * Twilio's own fix is filing again without it, and Alex's rule (2026-12-02) is the same: no chasing the client.
 * So the EIN comes off the Business Profile and the rejected filing is edited into a sole proprietor's, under
 * the owner's own name (tollFreeFiling), before anyone is texted about a rejection. Only the EIN Twilio refused
 * comes off, once: a second rejection, with no EIN left, waits for a person as any other does. The EIN is still
 * in their onboarding answers, and the number request's log says what happened.
 */
async function refileWithoutEin(
  number: { id: string; accountId: string; verificationSid: string },
  client: TwilioClient,
  rejected: { businessRegistrationNumber?: string | null },
): Promise<{ status: string; note: null; refiled: string } | null> {
  const account = await prisma.hlAccount.findUnique({ where: { id: number.accountId }, select: { profile: true } })
  if (!account) return null
  const profile = readProfile(account.profile)
  const ein = usableEin(profile.ein)
  const filed = (rejected.businessRegistrationNumber ?? '').replace(/\D/g, '')
  // Nothing to take off, or an EIN typed in since the filing went in (a person's fix, theirs to file).
  if (!ein || (filed && filed !== ein)) return null
  const saveEin = (value: string) => prisma.hlAccount.update({ where: { id: number.accountId }, data: { profile: { ...profile, ein: value } as Prisma.InputJsonValue } })
  await saveEin('')
  try {
    const { request } = await verificationDraft(number.id)
    const as = `${request.businessName}${request.doingBusinessAs ? ` DBA ${request.doingBusinessAs}` : ''}`
    const v = await sendFiling(client, request, { editSid: number.verificationSid, editReason: `No EIN: filed as a sole proprietor, ${as}` })
    const status = STATUS[v.status] ?? 'pending'
    await prisma.hlPhoneNumber.update({ where: { id: number.id }, data: { verificationSid: v.sid, verificationStatus: status, verificationNote: null, verificationAt: new Date() } })
    const said = `Twilio couldn’t match the EIN on file to ${profile.businessName}, so it came off the Business Profile and texting was filed again as a sole proprietor: ${as}.`
    console.log(`[genisys-os] ${said}`)
    // number-request.ts imports this file, so it's loaded when it's needed.
    await import('./number-request').then((m) => m.noteForNumber(number.id, said)).catch(() => {})
    return { status, note: null, refiled: said }
  } catch (err) {
    // It couldn't go in again: the EIN goes back, and the rejection is handled as any other.
    await saveEin(profile.ein ?? '').catch(() => {})
    console.warn(`[genisys-os] filing ${number.id} again without its EIN failed:`, err instanceof Error ? err.message : err)
    return null
  }
}

/** Every 30 minutes: check pending verifications, so a number starts texting soon after Twilio approves it. */
let lastSweep = 0
export async function maybeRefreshVerifications(): Promise<number> {
  if (Date.now() - lastSweep < 30 * 60_000) return 0
  lastSweep = Date.now()
  const pending = await prisma.hlPhoneNumber.findMany({ where: { status: 'active', kind: 'toll_free', verificationStatus: { in: ['pending', 'in_review'] }, verificationSid: { not: null } }, select: { id: true } })
  let changed = 0
  for (const n of pending) {
    try {
      const before = await prisma.hlPhoneNumber.findUnique({ where: { id: n.id }, select: { verificationStatus: true } })
      const r = await refreshVerification(n.id)
      if (r.status !== before?.verificationStatus) changed++
    } catch (err) {
      console.warn(`[genisys-os] verification refresh ${n.id}:`, err instanceof Error ? err.message : err)
    }
  }
  return changed
}
