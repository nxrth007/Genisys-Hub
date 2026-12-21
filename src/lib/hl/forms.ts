import { prisma } from '@/lib/prisma'
import type { Prisma } from '@/generated/prisma/client'
import { readProfile } from './accounts'
import { fireTrigger } from './automation'
import { logActivity, upsertContact } from './contacts'
import { keepableFormPhotos } from './form-photos'
import { senderOf } from './form-screen-plan'
import { ownLegalLinks, type OwnLegalLinks } from './legal-links'
import { toE164 } from './phone'
import { CONSENT_TEXT } from './templates'
import type { HlConsentBox, HlField, HlFormSettings } from './types'

/**
 * Website forms and the chat widget, as the public sees them: the Hub serves
 * the form (embedded on the client's Lovable site in an iframe or the chat
 * bubble), and a submission, once the spam screen lets it through
 * (./form-screen.ts), becomes a contact, a conversation entry and the
 * matching automation.
 */

export const asFields = (v: unknown) => (Array.isArray(v) ? (v as HlField[]) : [])
export const asSettings = (v: unknown) => (v && typeof v === 'object' ? (v as HlFormSettings) : {})

/** The form's consent boxes; a form from before the two-box consent has its one texting box. */
export function consentsOf(s: HlFormSettings): HlConsentBox[] {
  if (Array.isArray(s.consents)) return s.consents.filter((c) => (c.kind === 'sms' || c.kind === 'marketing') && typeof c.text === 'string' && c.text.trim())
  return [{ kind: 'sms', text: s.consentText || CONSENT_TEXT, required: false }]
}

/** The form field each box posts as. */
export const consentField = (kind: HlConsentBox['kind']) => (kind === 'marketing' ? 'marketing_consent' : 'sms_consent')

export type PublicForm = {
  id: string
  kind: 'form' | 'chat'
  name: string
  business: string
  fields: HlField[]
  /** consents as shown: the business name filled in. */
  settings: HlFormSettings & { consents: HlConsentBox[] }
  /** The client's own policy pages; null where there's none (never the Hub's). */
  legal: OwnLegalLinks
  accountId: string
  /** The business logo at the top, unless the form turns it off. */
  logo: string | null
}

/** The kit's stock blue: a form still on it takes the business's brand colour instead. */
export const STOCK_FORM_COLOR = '#155EEF'

/** A form's colour: its own, else the business's brand colour (Business Profile), else the stock blue. */
export function formColor(s: HlFormSettings, brandColor: string | undefined): string {
  const own = s.color && /^#[0-9a-f]{6}$/i.test(s.color) && s.color.toUpperCase() !== STOCK_FORM_COLOR ? s.color : null
  const brand = brandColor && /^#[0-9a-f]{6}$/i.test(brandColor) ? brandColor : null
  return own ?? brand ?? s.color ?? STOCK_FORM_COLOR
}

/** The chat widget's pop-up message: its own, else the heading; none when it's been blanked. */
export function greetingOf(s: HlFormSettings): string | null {
  if (s.greeting !== undefined) return s.greeting.trim() || null
  return s.heading?.trim() || 'Hi there! Have a question? Text us here.'
}

/**
 * A form as the public sees it. `shownOn` is the page it's embedded on (the
 * frame's Referer): on the site Forge built for the client, its privacy and
 * terms links open that site's own pages. They never open the Hub's.
 */
export async function publicForm(formId: string, shownOn?: string | null): Promise<PublicForm | null> {
  const form = await prisma.hlForm.findUnique({ where: { id: formId }, include: { account: { select: { id: true, name: true, profile: true, archivedAt: true } } } })
  if (!form || form.archivedAt || form.account.archivedAt) return null
  const profile = readProfile(form.account.profile)
  const business = profile.businessName || form.account.name
  const settings = asSettings(form.settings)
  const consents = consentsOf(settings).map((c) => ({ ...c, text: c.text.replace(/\{\{\s*business\s*\}\}/g, business) }))
  return {
    id: form.id,
    kind: form.kind === 'chat' ? 'chat' : 'form',
    name: form.name,
    business,
    fields: asFields(form.fields),
    settings: { ...settings, color: formColor(settings, profile.brandColor), consentText: undefined, consents },
    legal: await ownLegalLinks(form.account.id, profile, settings, shownOn),
    accountId: form.account.id,
    logo: settings.showLogo !== false && /^https?:\/\//i.test(profile.logoUrl ?? '') ? profile.logoUrl! : null,
  }
}

export type SubmitOutcome = { ok: true; thankYou: string; submissionId: string; /** Photos sent that couldn't be kept. */ photosFailed: number } | { ok: false; error: string; field?: string }

/**
 * Check and store a submission. It waits as "screening" until the spam screen (./form-screen.ts, run right
 * after the visitor is thanked) holds it as a sales pitch or delivers it (deliverSubmission): only then does
 * it become a contact, an inbox line and the automations. The visitor is thanked the same either way.
 * `files` are kept only on a form with photos switched on, and one that can't be read never costs the lead.
 */
export async function submitForm(formId: string, raw: Record<string, unknown>, meta: { ip: string | null; pageUrl: string | null }, files: Blob[] = []): Promise<SubmitOutcome> {
  const form = await publicForm(formId)
  if (!form) return { ok: false, error: 'This form is no longer available.' }
  const answers: Record<string, string> = {}
  for (const f of form.fields) {
    const v = typeof raw[f.key] === 'string' ? (raw[f.key] as string).trim().slice(0, 4000) : ''
    if (f.required && !v) return { ok: false, error: `Please fill in “${f.label}”.`, field: f.key }
    if (v && f.type === 'phone' && !toE164(v)) return { ok: false, error: 'Please enter a valid US phone number.', field: f.key }
    if (v && f.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { ok: false, error: 'Please enter a valid email address.', field: f.key }
    if (v) answers[f.key] = v
  }
  const ticked = (kind: HlConsentBox['kind']) => {
    const v = raw[consentField(kind)]
    return form.settings.consents.some((c) => c.kind === kind) && (v === true || v === 'true' || v === 'on' || v === '1')
  }
  const missing = form.settings.consents.find((c) => c.required && !ticked(c.kind))
  if (missing) return { ok: false, error: 'Please check the box to agree before sending.', field: consentField(missing.kind) }
  const consent = ticked('sms')
  const marketingConsent = ticked('marketing')
  const phoneKey = form.fields.find((f) => f.type === 'phone')?.key
  const emailKey = form.fields.find((f) => f.type === 'email')?.key
  if (!(phoneKey && answers[phoneKey]) && !(emailKey && answers[emailKey])) return { ok: false, error: 'Please leave a phone number or email so we can reach you.' }

  const consentData = {
    sms_consent: consent,
    ...(form.settings.consents.some((c) => c.kind === 'marketing') ? { marketing_consent: marketingConsent } : {}),
  }
  // Who sent it, kept apart so the same sender on other clients' forms can be found.
  const sender = senderOf(answers, form.fields)
  const { photos, failed } = form.settings.photoUpload === true ? await keepableFormPhotos(files) : { photos: [], failed: 0 }
  const sub = await prisma.hlFormSubmission.create({
    data: {
      formId: form.id,
      accountId: form.accountId,
      data: { ...answers, ...consentData } as Prisma.InputJsonValue,
      pageUrl: meta.pageUrl,
      ip: meta.ip,
      status: 'screening',
      senderPhone: sender.phone,
      senderEmail: sender.emailKey,
      ...(photos.length ? { photos: { create: photos } } : {}),
    },
    select: { id: true },
  })
  return { ok: true, thankYou: form.settings.thankYou || 'Thanks! We’ll be in touch shortly.', submissionId: sub.id, photosFailed: failed }
}

/** A submission's answers by field key, without its consent ticks. */
export function answersOf(data: unknown): Record<string, string> {
  const d = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
  return Object.fromEntries(Object.entries(d).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1].trim()))
}

/**
 * Make a screened submission a lead, as every submission was before the screen: the contact, the inbox line
 * (which buzzes the owner's phone) and the automations. Only the worker holding the claim delivers, once;
 * false when another got there first. `note` adds a line under the answers (one the team let through late).
 */
export async function deliverSubmission(id: string, o: { claimedAt: Date; screen: Prisma.InputJsonValue; note?: string }): Promise<boolean> {
  const sub = await prisma.hlFormSubmission.findUnique({ where: { id }, include: { form: { select: { name: true, kind: true, fields: true } }, photos: { select: { id: true }, orderBy: { position: 'asc' } } } })
  if (!sub || sub.status !== 'screening' || sub.claimedAt?.getTime() !== o.claimedAt.getTime()) return false
  const fields = asFields(sub.form.fields)
  const answers = answersOf(sub.data)
  const data = (sub.data ?? {}) as Record<string, unknown>
  const consent = data.sms_consent === true
  const marketingConsent = data.marketing_consent === true
  const formKind = sub.form.kind === 'chat' ? 'chat' : 'form'
  const phoneKey = fields.find((f) => f.type === 'phone')?.key
  const emailKey = fields.find((f) => f.type === 'email')?.key
  const known = new Set(['full_name', 'first_name', 'last_name', phoneKey, emailKey])
  const extra = Object.fromEntries(Object.entries(answers).filter(([k]) => !known.has(k)))
  const { contact, created } = await upsertContact(sub.accountId, {
    fullName: answers.full_name ?? null,
    firstName: answers.first_name ?? null,
    lastName: answers.last_name ?? null,
    phone: phoneKey ? answers[phoneKey] : null,
    email: emailKey ? answers[emailKey] : null,
    source: formKind,
    consent,
    marketingConsent,
    fields: extra,
    update: true,
  })
  const won = await prisma.hlFormSubmission.updateMany({
    where: { id, status: 'screening', claimedAt: o.claimedAt },
    data: { status: 'delivered', contactId: contact.id, screen: o.screen, claimedAt: null },
  })
  if (!won.count) return false
  const photos = sub.photos.map((p) => p.id)
  const summary = [...fields.filter((f) => answers[f.key]).map((f) => `${f.label}: ${answers[f.key]}`), ...(photos.length ? [`Photos: ${photos.length}`] : [])].join('\n')
  await logActivity(sub.accountId, contact.id, `${formKind === 'chat' ? 'Chat widget' : sub.form.name}\n${summary}${o.note ? `\n\n${o.note}` : ''}`, {
    formId: sub.formId,
    consent,
    marketingConsent,
    pageUrl: sub.pageUrl,
    // Conversations shows them under the answers (request-photos.tsx).
    ...(photos.length ? { photos } : {}),
  })
  await fireFormTriggers(sub.formId, { accountId: sub.accountId, contactId: contact.id, created, formKind, answers })
  return true
}

export async function fireFormTriggers(formId: string, o: { accountId: string; contactId: string; created: boolean; formKind: 'form' | 'chat'; answers: Record<string, string> }): Promise<void> {
  if (o.created) await fireTrigger(o.accountId, o.contactId, { type: 'contact_created', context: { form: o.answers } })
  await fireTrigger(o.accountId, o.contactId, { type: o.formKind === 'chat' ? 'chat_submitted' : 'form_submitted', formId, context: { form: o.answers, formId } })
}
