import { prisma } from '@/lib/prisma'
import { looksLikePhoneNumber, promoteIntakeToClient } from '@/lib/client-from-intake'
import { ensureClientGeo } from '@/lib/geocode'
import { provisionGhlSubAccountForNewClient } from '@/lib/ghl-subaccount-provisioning'
import { AUTO_CREATE_FOR_NEW_CLIENTS, NO_AUTO_CREATE_REASON, workerEnabled } from '@/lib/ghl-subaccount-worker/config'
import { enqueueGhlSubaccountForNewClient } from '@/lib/ghl-subaccount-worker/queue'
import { hubAlert, hubLink } from '@/lib/hub-alerts'
import { syncClientFacts } from '@/lib/seo/client-facts'
import { ensureSeoSiteForClient } from '@/lib/seo/link-client'
import { startGbpForNewIntake } from '@/lib/gbp-setup'
import { answersToCheckText, onboardingNoClientText, onboardingText, textTeam } from '@/lib/team-sms'
import { notABusinessName } from '@/lib/automation-copy'
import { markTrackerStep } from '@/lib/onboarding-tracker'
import { advanceJourneyStage, getJourney, recordJourney, setJourneyStage } from '@/lib/client-journey'
import { createAccountForClient } from '@/lib/hl/accounts'
import { fillBrandFromSite } from '@/lib/hl/logo'
import { finishFirstLogin, startFirstLogin } from '@/lib/hl/first-login'
import { askForClientNumber } from '@/lib/hl/number-request'
import { askForClientDomain } from '@/lib/hl/domain-request'
import { askForClientSite } from '@/lib/hl/site-request'
import { tidyNewIntake } from '@/lib/intake-tidy'

/**
 * Storing an onboarding submission, however it reached the Hub.
 *
 * There are two ways in: the form's webhook (instant, but it depends on a
 * setting in the form that can be missing or wrong) and the Hub reading
 * the form's Google Sheet itself (a few minutes behind, but the sheet is
 * where the form always writes first). Both end here, so a submission is
 * parsed, stored, turned into a Client and announced the same way
 * whichever door it came through — and never twice.
 */

export const INTAKE_FIELDS = [
  'ein', 'fullName', 'businessName', 'businessContact', 'businessAddress',
  'customerPhone', 'areaCode', 'timeZone', 'leadEmail', 'cities', 'website',
  'aboutBusiness', 'mainServices', 'promotions', 'socialLinks', 'whyChooseYou',
  'brandColors', 'faqs', 'bringingOwnDomain', 'domainName',
  'hasGoogleProfile', 'googleProfileLink', 'yearStarted', 'licenseInfo', 'reviewLinks',
  'dbaName',
] as const

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export const str = (v: unknown): string | null => {
  if (typeof v !== 'string') return null
  const t = v.trim()
  // The form sends "N/A" for skipped optional questions; storing that as
  // if it were an answer makes every empty field look filled in.
  if (!t || /^(n\/?a|none|n\.a\.)$/i.test(t)) return null
  return t
}

function parseDate(value: unknown): Date | null {
  if (typeof value !== 'string' || !value.trim()) return null
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? null : d
}

/** Does this body carry any onboarding answers (enveloped or flat)? */
export function looksLikeIntake(body: Record<string, unknown> | null): boolean {
  if (!body) return false
  const answers = isRecord(body.answers) ? body.answers : body
  return INTAKE_FIELDS.some((key) => str(answers[key]) !== null)
}

/** The ClientIntake row for a submission body ({ event, submittedAt, source, answers, labels, files } or flat). */
export function intakeDataFromBody(body: Record<string, unknown>) {
  // The funnel wraps answers in an envelope; imports and the earlier form
  // send them flat. Reading whichever is present keeps both working.
  const answers = isRecord(body.answers) ? body.answers : body
  // The original submission time sets receivedAt rather than being
  // stored as an answer, so imports and replays keep their real dates.
  const receivedAt = parseDate(body.submittedAt)
  const ownDomain = /^y(es)?$/i.test(str(answers.bringingOwnDomain) ?? '')
  const files = Array.isArray(body.files)
    ? body.files.filter((f): f is string => typeof f === 'string' && f.trim() !== '')
    : []
  return {
    ...(receivedAt ? { receivedAt } : {}),
    ein: str(answers.ein),
    fullName: str(answers.fullName),
    businessName: str(answers.businessName),
    // The name customers see (the form's DBA question, since 2026-12-17); the legal name stays businessName.
    dbaName: str(answers.dbaName),
    businessContact: str(answers.businessContact),
    businessAddress: str(answers.businessAddress),
    customerPhone: str(answers.customerPhone),
    areaCode: str(answers.areaCode),
    timeZone: str(answers.timeZone),
    leadEmail: str(answers.leadEmail),
    cities: str(answers.cities),
    website: str(answers.website),
    aboutBusiness: str(answers.aboutBusiness),
    mainServices: str(answers.mainServices),
    promotions: str(answers.promotions),
    socialLinks: str(answers.socialLinks),
    whyChooseYou: str(answers.whyChooseYou),
    brandColors: str(answers.brandColors),
    faqs: str(answers.faqs),
    bringingOwnDomain: str(answers.bringingOwnDomain),
    // The form leaves domainName empty on "No", but a stale value from
    // a toggled answer shouldn't be stored as if it were theirs.
    domainName: ownDomain ? str(answers.domainName) : null,
    hasGoogleProfile: str(answers.hasGoogleProfile),
    // Same as the domain: a link left behind after switching to "No" isn't theirs.
    googleProfileLink: /^no$/i.test(str(answers.hasGoogleProfile) ?? '') ? null : str(answers.googleProfileLink),
    yearStarted: str(answers.yearStarted),
    licenseInfo: str(answers.licenseInfo),
    reviewLinks: str(answers.reviewLinks),
    files,
    raw: body as object,
  }
}

/**
 * Who a stored submission was from, as it came in: its raw answers, since the tidy (src/lib/intake-tidy.ts)
 * rewrites the columns afterwards ("13982 Sheldon rd" in the name box becomes the business's name). The
 * same submission arriving again (the webhook, then the sheet) still reads as the same.
 */
export function submittedAs(row: { raw: unknown; businessName: string | null; leadEmail: string | null; fullName: string | null }): {
  businessNames: string[]
  leadEmails: string[]
  fullNames: string[]
} {
  const body = isRecord(row.raw) ? row.raw : null
  const a = body ? (isRecord(body.answers) ? body.answers : body) : null
  const both = (raw: string | null, now: string | null) => [raw, now].filter((v): v is string => !!v?.trim())
  return {
    businessNames: both(a ? str(a.businessName) : null, row.businessName),
    leadEmails: both(a ? str(a.leadEmail) : null, row.leadEmail),
    fullNames: both(a ? str(a.fullName) : null, row.fullName),
  }
}

const same = (list: string[], v: string) => list.some((x) => x.trim().toLowerCase() === v.trim().toLowerCase())

/** The same submitter: by business name; else (no name) by email; else (neither) by full name; else time alone. */
function sameSubmitter(
  data: { businessName: string | null; leadEmail: string | null; fullName: string | null },
  row: { raw: unknown; businessName: string | null; leadEmail: string | null; fullName: string | null },
): boolean {
  const was = submittedAs(row)
  if (data.businessName) return same(was.businessNames, data.businessName)
  if (data.leadEmail) return !was.businessNames.length && same(was.leadEmails, data.leadEmail)
  if (data.fullName) return !was.businessNames.length && !was.leadEmails.length && same(was.fullNames, data.fullName)
  return true
}

export type IngestResult = {
  id: string
  clientId: string | null
  created: boolean
  /** True when this exact submission was already stored (same time, same business). */
  duplicate: boolean
  /** A new client's link to their Genisys OS login, for the form's last page; null when they get none (src/lib/hl/first-login.ts). */
  firstLoginUrl: string | null
}

/**
 * Store a submission, make (or link) its Client, and tell the team.
 *
 * Idempotent on (submittedAt, businessName): the webhook and the sheet
 * reader can both see the same submission, and whichever arrives second
 * finds the first one's row instead of writing another.
 */
export async function ingestIntake(body: Record<string, unknown>, source: 'webhook' | 'sheet'): Promise<IngestResult> {
  const data = intakeDataFromBody(body)

  if (data.receivedAt) {
    // Who it's from, as well as when: two clients can submit in the same second.
    const near = await prisma.clientIntake.findMany({
      where: { receivedAt: { gte: new Date(data.receivedAt.getTime() - 2000), lte: new Date(data.receivedAt.getTime() + 2000) } },
      select: { id: true, clientId: true, businessName: true, leadEmail: true, fullName: true, raw: true },
      take: 20,
    })
    const dup = near.find((n) => sameSubmitter(data, n))
    if (dup) return { id: dup.id, clientId: dup.clientId, created: false, duplicate: true, firstLoginUrl: null }
  }

  const intake = await prisma.clientIntake.create({
    data,
    select: { id: true, businessName: true, receivedAt: true },
  })
  console.log(`[client-onboarding] stored intake ${intake.id} for "${intake.businessName ?? 'unnamed'}" via ${source}`)

  // Every submission becomes a Client (or links to the one already on
  // file for this business, see client-dedupe.ts). Best-effort: a failure here must not
  // lose the stored intake.
  let clientId: string | null = null
  let created = false
  let matched: { name: string; why: string } | undefined
  let firstLoginUrl: string | null = null
  try {
    const promoted = await promoteIntakeToClient(intake.id)
    clientId = promoted?.clientId ?? null
    created = promoted?.created ?? false
    matched = promoted?.matched
  } catch (err) {
    console.error(`[client-onboarding] client promotion failed for ${intake.id}:`, err)
  }

  void import('@/lib/disputes/receipts')
    .then((m) => m.afterIntake({ intakeId: intake.id, clientId, email: data.leadEmail, name: intake.businessName ?? 'there', raw: body, receivedAt: intake.receivedAt }))
    .catch((err) => console.error('[client-onboarding] acceptance capture failed:', err instanceof Error ? err.message : err))

  // Every submission gets announced, so a missing one is noticed.
  const who = intake.businessName ?? 'an unnamed business'
  const city = data.cities?.split(/[,\n;]/)[0]?.trim()
  const via = source === 'sheet' ? ' _(recovered from the onboarding sheet — the form’s webhook didn’t deliver it)_' : ''
  if (clientId) {
    await hubAlert(
      `:tada: *New client onboarded* — *${who}*${city ? ` (${city})` : ''}${created ? '' : matched ? ` — linked to *${matched.name}* already on file (${matched.why}). If they're really two businesses, say so and we'll split them` : ' — linked to the client already on file'}${via}. <${hubLink(`/clients?focus=${clientId}`)}|Open in Hub>`,
    )
    // Claude tidies the answers first (src/lib/intake-tidy.ts): swapped name and address boxes, a street
    // with no town or ZIP, phones, the EIN. What reads the answers below (SEO, the map, the Genisys OS
    // sub-account and its profile, GHL) waits for it, up to two minutes. Never rejects.
    const tidied = tidyNewIntake(intake.id, { clientId, created, name: who })
    // Text Alex and Ethan (src/lib/team-sms.ts). Fire-and-forget: a failed text must not hold up the rest.
    void textTeam(
      onboardingText({ business: who, owner: data.fullName?.trim() || null, city: city || null, created, link: hubLink(`/clients?focus=${clientId}`) }),
      'Onboarding form',
    ).catch((err) => console.warn(`[client-onboarding] team text failed for ${clientId}:`, err))
    // Journey (src/lib/client-journey.ts): an intake means sign-up is past and intake is done.
    const journeyFor = clientId
    void recordJourney(`intake ${journeyFor}`, async () => {
      const j = await getJourney(journeyFor)
      if (j.stages[0].status !== 'done') await setJourneyStage(journeyFor, 'signup', 'done', { note: 'Implied by intake form', actor: 'system' })
      await advanceJourneyStage(journeyFor, 'intake', { note: `Intake ${intake.id} (${source})`, actor: 'system' })
    })
    // Ethan's onboarding tracker: tick "Intake Form Completed" (adds the client's row if there isn't one yet).
    void markTrackerStep('intake', { emails: [data.leadEmail], business: who, name: data.fullName ?? null }, { addIfMissing: true })
      .then((r) => {
        if (!r.ok) console.warn(`[client-onboarding] tracker for ${clientId}: ${r.detail}`)
      })
      .catch((err) => console.warn(`[client-onboarding] tracker for ${clientId}:`, err))
    // Give them a seat in SEO now (audit mode; it waits for a live URL).
    // An existing site's business facts pick up what the client just told us.
    const gbpFor = clientId
    void tidied
      .then(() => ensureSeoSiteForClient(gbpFor))
      .then((siteId) => (siteId ? syncClientFacts(siteId, { announce: !created }) : null))
      .catch((err) => console.warn(`[client-onboarding] seo site for ${clientId}:`, err))
      // "No Google Business Profile" on the form: look for a listing Google made on its own and post the setup kit (src/lib/gbp-setup.ts).
      .then(() => startGbpForNewIntake(gbpFor))
      .catch((err) => console.warn(`[client-onboarding] google profile for ${gbpFor}:`, err))
    // Put the new client on the Home globe now rather than on the next
    // page load. A new submission may carry the address an earlier one
    // lacked, so an unplaced client's backoff is lifted first.
    const id = clientId
    void tidied
      .then(() => prisma.client.updateMany({ where: { id, geoLat: null }, data: { geoRetryAt: null } }))
      .then(() => ensureClientGeo(id))
      .catch((err) => console.warn(`[client-onboarding] geocode failed for ${id}:`, err))
    // Genisys OS sub-account (src/lib/hl): free (Hub rows, not a GHL plan feature),
    // so every new client gets one with the starter pipeline, forms and automations.
    // Nothing texts until someone buys the client a number. Its business profile is filled from the tidied answers.
    const accountStep = tidied.then(() => createAccountForClient(id))
    // Their login to it: the link now, for the form's last page; the login, a text and an email once the account
    // is there. Only a client this form created: one linked to a client already on file mustn't open their account.
    if (created) {
      firstLoginUrl = await startFirstLogin(id, intake.receivedAt)
      void accountStep.then(() => finishFirstLogin(id)).catch((err) => console.warn(`[client-onboarding] first login for ${id}:`, err))
    }
    // Forge asks whether to build their website in Lovable (src/lib/hl/site-request.ts); nothing runs before a Yes.
    // It doesn't ask while the site lacks what only the client can give (their business name, what they do):
    // then this is what's missing, for the team's text below.
    const siteMissing = accountStep
      .then((a) => (a.created ? askForClientSite(id, 'onboarding') : null))
      .then((r) => (r && !r.ok && r.missing ? r.missing : []))
      .catch((err) => {
        console.warn(`[client-onboarding] website question for ${id}:`, err)
        return [] as string[]
      })
    void accountStep
      .then(async (a) => {
        // Echo asks in the Office whether to buy them a Genisys OS toll-free number (src/lib/hl/number-request.ts).
        if (a.created) void askForClientNumber(id, 'onboarding').catch((err) => console.warn(`[client-onboarding] toll-free number question for ${id}:`, err))
        // Forge suggests three domains to buy on Porkbun, unless they're bringing their own (src/lib/hl/domain-request.ts).
        if (a.created) void askForClientDomain(id, 'onboarding').catch((err) => console.warn(`[client-onboarding] domain question for ${id}:`, err))
        // A client who already has a website gets its logo and colour straight away; others when their site goes live.
        await fillBrandFromSite(a.id)
      })
      .catch((err) => console.warn(`[client-onboarding] genisys-os sub-account for ${id}:`, err))
    // A second text only when a person has something to do: what the answer check says to ask the client,
    // and what their website can't be built without. Both show in their Sites folder too.
    const owner = data.fullName?.trim() || null
    const named = notABusinessName(intake.businessName) ? null : (intake.businessName?.trim() ?? null)
    void Promise.all([tidied, siteMissing])
      .then(([t, missing]) => {
        const text = answersToCheckText({ business: named, owner, doubts: t?.doubts ?? [], siteMissing: missing, link: hubLink(`/sites/${id}`) })
        return text ? textTeam(text, 'Onboarding answers') : null
      })
      .catch((err) => console.warn(`[client-onboarding] answers-to-check text for ${id}:`, err))
    // Only a client this submission created gets a sub-account; one that
    // linked to a client on file already has (or deliberately lacks) one.
    if (created && !AUTO_CREATE_FOR_NEW_CLIENTS) {
      console.log(`[client-onboarding] no GHL sub-account for ${id}: ${NO_AUTO_CREATE_REASON}`)
    } else if (created) {
      const timeKnown = !!data.receivedAt || source === 'webhook'
      // The browser worker replaces the API create, which Agency Unlimited refuses.
      if (workerEnabled()) {
        void tidied.then(() => enqueueGhlSubaccountForNewClient(id, intake.receivedAt, { timeKnown })).then((r) => {
          if (!r.ok) console.log(`[client-onboarding] GHL browser job for ${id} skipped: ${r.reason}`)
          else console.log(`[client-onboarding] GHL browser job for ${id} ${r.status} as "${r.name}"`)
        })
      } else {
        void tidied.then(() => provisionGhlSubAccountForNewClient(id, intake.receivedAt, { timeKnown })).then((r) => {
          if (!r.ok) console.log(`[client-onboarding] GHL sub-account for ${id} ${r.status}: ${r.reason}`)
          else console.log(`[client-onboarding] GHL sub-account for ${id} ${r.status}`)
        })
      }
    } else if (workerEnabled()) {
      const why = matched ? `${matched.name} (${matched.why})` : 'a client already on file'
      console.log(`[client-onboarding] GHL browser job skipped for intake ${intake.id}: linked to ${why}, not a new client`)
    }
  } else {
    const why =
      intake.businessName && looksLikePhoneNumber(intake.businessName.trim())
        ? `The business name was a phone number (${intake.businessName.trim()}), so add the client by hand under the real name`
        : 'Usually the business name was blank'
    await hubAlert(
      `:warning: *Onboarding submission stored but no client was created* — ${who}${via}. ${why}. Review it under Clients → Onboarding answers: <${hubLink('/clients/onboarding')}|open>`,
    )
    // Text Alex and Ethan as well (src/lib/team-sms.ts): nobody reads the Slack post, and a client whose
    // form nobody heard about is a client waiting on us. Fire-and-forget, like the text for a made client.
    void textTeam(onboardingNoClientText({ business: who, why, link: hubLink('/clients/onboarding') }), 'Onboarding form')
      .catch((err) => console.warn(`[client-onboarding] team text failed for intake ${intake.id}:`, err))
  }

  return { id: intake.id, clientId, created, duplicate: false, firstLoginUrl }
}
