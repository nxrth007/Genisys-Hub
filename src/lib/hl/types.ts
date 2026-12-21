/**
 * Genisys OS shapes shared by the server and the pages: the business
 * profile (the sub-account's custom values), workflow triggers and steps,
 * form fields and pipeline stages. No server imports here.
 */

/** The sub-account's business profile. Automations read it as {{account.*}}. */
export type HlProfile = {
  businessName?: string
  ownerFirstName?: string
  ownerName?: string
  /** The number leads are told to call (often the owner's cell). */
  businessPhone?: string
  website?: string
  /** Owner notifications: texts go here (comma-separate several). */
  notifyPhone?: string
  /** Owner notifications: emails go here (comma-separate several). */
  notifyEmail?: string
  /** Google review link for review requests. */
  reviewLink?: string
  /** Their Google Business Profile: the Share link on the profile, or its Google Maps page. Their Google Profiles board keeps the same one. */
  googleProfileUrl?: string
  address?: string
  /**
   * Where they work: the towns, cities or counties ("Tampa, Clearwater and St.
   * Petersburg, FL"). Their website is built from it. Blank = the onboarding
   * form's "cities or areas served" answer.
   */
  serviceArea?: string
  /**
   * What they do, main services first ("Roof repair, roof replacement,
   * gutters"). Their website is built from it. Blank = the onboarding form's
   * "main services" answer.
   */
  services?: string
  /**
   * A few sentences on the business: what they do, who for, how long. Their
   * website is built from it. Blank = the onboarding form's "About the
   * business" answer.
   */
  about?: string
  /** EIN, for texting verification. Blank = verify as a sole proprietor. */
  ein?: string
  /** LLC, Inc… as registered, for texting verification. */
  legalName?: string
  /** The client's own privacy policy and terms pages (their website's /privacy and /terms when it has them). Blank = the pages the Hub hosts. */
  privacyUrl?: string
  termsUrl?: string
  /** The business's logo (an image link): forms show it at the top. A client's is found on their website and kept as the Hub's own copy (./logo.ts). */
  logoUrl?: string
  /** The business's colour (#hex): forms and the chat widget use it unless a form picks its own. Found on their website. */
  brandColor?: string
}

export const PROFILE_FIELDS: { key: keyof HlProfile; label: string; merge: string; hint?: string; multiline?: boolean }[] = [
  { key: 'businessName', label: 'Business name', merge: 'account.business_name' },
  { key: 'ownerFirstName', label: 'Owner first name', merge: 'account.owner_first_name' },
  { key: 'ownerName', label: 'Owner full name', merge: 'account.owner_name' },
  { key: 'businessPhone', label: 'Business phone', merge: 'account.business_phone', hint: 'The number leads are told to call' },
  { key: 'website', label: 'Website', merge: 'account.website' },
  { key: 'notifyPhone', label: 'Notification phone', merge: 'account.notify_phone', hint: 'Owner texts go here. Separate several with commas' },
  { key: 'notifyEmail', label: 'Notification email', merge: 'account.notify_email', hint: 'Owner emails go here. Separate several with commas' },
  { key: 'reviewLink', label: 'Google review link', merge: 'account.review_link' },
  { key: 'googleProfileUrl', label: 'Google Business Profile link', merge: 'account.google_profile_url', hint: 'Their profile on Google: press Share on it and paste the link. Their Google Profiles board keeps the same one' },
  { key: 'address', label: 'Business address', merge: 'account.address' },
  { key: 'serviceArea', label: 'Service area', merge: 'account.service_area', hint: 'Towns, cities or counties they work in. Their website is built from it. Blank: their onboarding answer' },
  { key: 'services', label: 'Services', merge: 'account.services', hint: 'What they do, main ones first. Their website is built from it. Blank: their onboarding answer', multiline: true },
  { key: 'about', label: 'About the business', merge: 'account.about', hint: 'A few sentences: what they do, who for, how long. Their website is built from it. Blank: their onboarding answer', multiline: true },
  { key: 'legalName', label: 'Legal business name', merge: 'account.legal_name', hint: 'As registered, for texting verification' },
  { key: 'ein', label: 'EIN', merge: 'account.ein', hint: 'For texting verification. Leave blank for a sole proprietor' },
  { key: 'privacyUrl', label: 'Privacy policy link', merge: 'account.privacy_url', hint: 'Forms and texting registration link here. Blank: forms link their website’s own page (or nothing); registration uses the page the Hub hosts' },
  { key: 'termsUrl', label: 'Terms link', merge: 'account.terms_url', hint: 'Forms and texting registration link here. Blank: forms link their website’s own page (or nothing); registration uses the page the Hub hosts' },
  { key: 'logoUrl', label: 'Logo', merge: 'account.logo_url', hint: 'An image link. Forms show it at the top' },
  { key: 'brandColor', label: 'Brand colour', merge: 'account.brand_color', hint: 'Forms and the chat widget use it' },
]

// ---------------------------------------------------------------------------
// Workflows
// ---------------------------------------------------------------------------

export type HlTriggerType =
  | 'form_submitted'
  | 'chat_submitted'
  | 'missed_call'
  | 'inbound_sms'
  /** A contact emailed the sub-account (a reply to its email, src/lib/hl/email.ts). */
  | 'inbound_email'
  | 'contact_created'
  | 'tag_added'
  | 'opportunity_stage'
  | 'opportunity_created'
  | 'appointment_booked'
  | 'appointment_status'
  | 'sms_error'
  | 'manual'
  /** A contact opened a tracked link from a text ({{trigger_link.review}}): GHL's "Trigger link clicked". */
  | 'link_clicked'
  /** Another app posted to the trigger's own URL (src/lib/hl/webhooks.ts): GHL's "Inbound webhook". */
  | 'inbound_webhook'
  /** A GoHighLevel trigger Genisys OS doesn't have (Facebook lead form…): shown, never fires. */
  | 'ghl'

/**
 * Where an inbound webhook's request keeps the contact's details: paths like
 * "email" or "contact.phone". Blank = looked for under their usual names
 * (consent never is: only a field picked here records it).
 */
export type HlWebhookMapping = {
  email?: string
  phone?: string
  firstName?: string
  lastName?: string
  fullName?: string
  /** A field that says they agreed to texts (true, yes, on, checked…). */
  consent?: string
  /** A field that says they agreed to promotional texts. */
  marketingConsent?: string
}

export const WEBHOOK_MAPPING: { key: keyof HlWebhookMapping; label: string }[] = [
  { key: 'email', label: 'Email' },
  { key: 'phone', label: 'Phone' },
  { key: 'firstName', label: 'First name' },
  { key: 'lastName', label: 'Last name' },
  { key: 'fullName', label: 'Full name' },
  { key: 'consent', label: 'Agreed to texts' },
  { key: 'marketingConsent', label: 'Agreed to promotional texts' },
]

/** An inbound webhook's URL key: random, URL-safe. */
export const HOOK_ID_PATTERN = /^[A-Za-z0-9_-]{24,64}$/

export type HlTrigger = {
  type: HlTriggerType
  /** Imported triggers keep GHL's id: "which trigger started this run" conditions use it. */
  id?: string
  /** GHL's name for it, shown on the card. */
  name?: string
  /** GHL switches each trigger on or off on its own. Absent = on. */
  active?: boolean
  /** form_submitted / chat_submitted: only this form (blank = any). */
  formId?: string
  /** form_submitted: any of these forms (GHL's "Form is"). */
  formIds?: string[]
  /** inbound_sms: only messages containing this word (blank = any). */
  keyword?: string
  /** inbound_sms: any of these phrases (GHL's "matches any of" / "contains any of"); used instead of keyword. */
  keywords?: string[]
  /** inbound_sms: "exact" = the whole reply is the keyword (GHL's exact match phrase). */
  match?: 'contains' | 'exact'
  /** tag_added: only this tag. */
  tag?: string
  /** opportunity_stage / opportunity_created: only in this pipeline. */
  pipelineId?: string
  /** opportunity_stage: only moves into this stage id. */
  stageId?: string
  /** appointment_booked / appointment_status: only this calendar (blank = any). */
  calendarId?: string
  /** appointment_status: only this status (blank = any change). */
  status?: string
  /** link_clicked: which tracked link ("review"). Blank = any. */
  link?: string
  /** inbound_webhook: the secret part of its URL, /api/hl/public/hooks/<hookId>. A new trigger gets a new one, as in GHL. */
  hookId?: string
  /** inbound_webhook: where the contact's details are in a request. */
  mapping?: HlWebhookMapping
  /** inbound_webhook: GHL's "mapping reference", a request whose fields the builder offers as {{inboundWebhookRequest.*}}. */
  reference?: { at: string; payload: unknown }
  /** GHL's own trigger as it was: the card shows it, and its filters are kept. */
  ghl?: { type: string; conditions?: unknown[] }
}

/** What "Appointment status" can listen for (GHL's statuses, plus a reschedule). */
export const APPOINTMENT_STATUSES = ['confirmed', 'cancelled', 'showed', 'noshow', 'rescheduled'] as const

/** `needs: 'email'`: offered only once the sub-account can send email (Settings → Email Services). */
export const TRIGGERS: { type: HlTriggerType; label: string; hint: string; pick?: false; needs?: 'email' }[] = [
  { type: 'form_submitted', label: 'Form submitted', hint: 'Someone sends a form on the website' },
  { type: 'chat_submitted', label: 'Chat widget submitted', hint: 'Someone sends a message through the chat bubble' },
  { type: 'missed_call', label: 'Missed call', hint: 'A call to the sub-account’s number isn’t answered' },
  { type: 'inbound_sms', label: 'Customer replied', hint: 'A contact texts the sub-account’s number' },
  { type: 'inbound_email', label: 'Customer replied by email', hint: 'A contact emails the sub-account, usually answering its email', needs: 'email' },
  { type: 'contact_created', label: 'Contact created', hint: 'A new contact is added, any way' },
  { type: 'tag_added', label: 'Contact tag', hint: 'A tag is put on a contact' },
  { type: 'opportunity_stage', label: 'Pipeline stage changed', hint: 'An opportunity moves into a stage' },
  { type: 'opportunity_created', label: 'Opportunity created', hint: 'A new opportunity is added to a pipeline' },
  { type: 'appointment_booked', label: 'Customer booked appointment', hint: 'Someone books on a calendar’s booking page' },
  { type: 'appointment_status', label: 'Appointment status', hint: 'An appointment is confirmed, cancelled, rescheduled, or marked showed / no-show' },
  { type: 'sms_error', label: 'Text failed: invalid number', hint: 'A text bounces because the number can’t get texts' },
  { type: 'manual', label: 'Contact added by hand', hint: 'Someone adds a contact by hand (Contacts → Add contact). To put one contact in a workflow, use Add to workflow on their contact card.' },
  { type: 'link_clicked', label: 'Trigger link clicked', hint: 'A contact opens a tracked link from a text, like the review link' },
  { type: 'inbound_webhook', label: 'Inbound webhook', hint: 'Another app sends data to this trigger’s own URL: Zapier, a website’s form, a CRM' },
  { type: 'ghl', label: 'GoHighLevel trigger', hint: 'A GoHighLevel trigger Genisys OS doesn’t have yet; it never fires here', pick: false },
]

export type HlStepType =
  | 'send_sms'
  | 'send_email'
  | 'internal_sms'
  | 'internal_email'
  | 'wait'
  | 'wait_appointment'
  | 'wait_reply'
  | 'add_tag'
  | 'remove_tag'
  | 'create_opportunity'
  | 'move_opportunity'
  | 'remove_opportunity'
  | 'if_tag'
  | 'if_else'
  | 'goto'
  | 'split'
  | 'dnd'
  | 'update_field'
  | 'update_contact'
  | 'add_note'
  | 'add_to_workflow'
  | 'remove_from_workflow'
  | 'drip'
  /** A request to another app (src/lib/hl/outbound-webhook.ts): GHL's Webhook and Custom Webhook. */
  | 'webhook'
  /** A GoHighLevel action Genisys OS can't run yet: shown as it was; a run stops there. */
  | 'ghl'

/** How a Webhook action proves who it is to the other app (GHL's Authorization options). */
export type HlWebhookAuth = {
  type: 'none' | 'basic' | 'bearer' | 'api_key'
  username?: string
  password?: string
  token?: string
  /** api_key: the header or query parameter's name, and its value. */
  key?: string
  value?: string
  in?: 'header' | 'query'
}

export const WEBHOOK_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const

/** One test in an if/else branch, in GHL's terms (contact_reply, contact_detail, trigger…). */
export type HlCondition = { type: string; subType?: string; operator: string; value?: unknown }

export type HlBranch = {
  id: string
  name: string
  /** How the segments combine (GHL's AND/OR between segments). */
  operator?: 'and' | 'or'
  segments: { operator?: 'and' | 'or'; conditions: HlCondition[] }[]
  /** The first step on this branch; null = it ends there. */
  next: string | null
}

export type HlStep = {
  id: string
  type: HlStepType
  /** Shown on the builder card, like GHL's action names. */
  name?: string
  config: {
    body?: string
    subject?: string
    /** send_sms: a promotion (an offer or discount): only to contacts who ticked the promotions box. */
    marketing?: boolean
    /** internal_sms / internal_email: override the profile's notification phone/email. */
    to?: string
    amount?: number
    unit?: 'minutes' | 'hours' | 'days'
    /** wait_appointment: that long before or after the appointment's start. */
    when?: 'before' | 'after'
    tag?: string
    /** add_tag / remove_tag: several at once (GHL's tag lists). */
    tags?: string[]
    pipelineId?: string
    stageId?: string
    /** if_tag: skip to the end when the contact does (or doesn't) have the tag. */
    has?: boolean
    /** goto: the step to jump to. */
    target?: string
    /** dnd: texting off (true) or back on (false). */
    dnd?: boolean
    /** update_field / update_contact: what to set. Values take merge fields; "{{today}}" is today's date. */
    fields?: { key: string; label?: string; value: string }[]
    /** add_to_workflow / remove_from_workflow (blank on remove = this workflow). */
    workflowIds?: string[]
    /** remove_from_workflow: every workflow the contact is in, this one too (GHL's "Remove from all workflows"). */
    all?: boolean
    /** create_opportunity: the opportunity's name (merge fields; blank = the contact's name) and lead source. */
    oppName?: string
    source?: string
    /** split: weighted random paths. */
    paths?: { id: string; name: string; percent: number; next: string | null }[]
    /** wait: only carry on inside this window (GHL's "wait for business hours"): days 0 = Sunday, times HH:MM in the sub-account's timezone. */
    window?: { days: number[]; start: string; end: string }
    /** send_email: who it's from (merge fields allowed). */
    fromName?: string
    /** webhook: the request. The URL, headers, parameters and body take merge fields. */
    method?: (typeof WEBHOOK_METHODS)[number]
    url?: string
    /** webhook: what it carries: the contact's details (GHL's Webhook), a body written here, form fields, or nothing. */
    bodyType?: 'contact' | 'raw' | 'form' | 'none'
    rawBody?: string
    /** webhook, raw body: its content type (blank = JSON). */
    contentType?: string
    /** webhook: form fields, or with the contact's details GHL's "custom data" pairs. */
    data?: { key: string; value: string }[]
    headers?: { key: string; value: string }[]
    params?: { key: string; value: string }[]
    auth?: HlWebhookAuth
    /** webhook: keep the response for later steps, {{custom_webhook.<step>.response.*}}. */
    saveResponse?: boolean
    /** webhook: a test response; the builder offers its fields to later steps. */
    sampleResponse?: unknown
    /** webhook: GHL's number for this step, which imported steps use to read its response. */
    ref?: string
  }
  /** Linked (imported) workflows: the step after this one; null = the end. Absent = the next in the list. */
  next?: string | null
  /** if_else: tried in order; the first whose conditions hold is followed, else elseNext. */
  branches?: HlBranch[]
  elseNext?: string | null
  elseName?: string
  /** The GHL action as it was imported (what a "ghl" step shows, and the record of the rest). */
  ghl?: { type: string; attributes?: unknown }
}

export type StepGroup = 'Communication' | 'Timing' | 'Contact' | 'Pipeline' | 'Logic' | 'Workflow' | 'Send data'

/** `needs: 'email'`: offered only once the sub-account can send email (Settings → Email Services). */
export const STEPS: { type: HlStepType; label: string; group: StepGroup; pick?: false; needs?: 'email' }[] = [
  { type: 'send_sms', label: 'Send SMS', group: 'Communication' },
  { type: 'send_email', label: 'Send email', group: 'Communication', needs: 'email' },
  { type: 'internal_sms', label: 'Internal notification (SMS)', group: 'Communication' },
  { type: 'internal_email', label: 'Internal notification (email)', group: 'Communication' },
  { type: 'wait', label: 'Wait', group: 'Timing' },
  { type: 'wait_appointment', label: 'Wait: before / after the appointment', group: 'Timing' },
  { type: 'wait_reply', label: 'Wait: for a reply', group: 'Timing' },
  { type: 'drip', label: 'Drip', group: 'Timing', pick: false },
  { type: 'add_tag', label: 'Add tag', group: 'Contact' },
  { type: 'remove_tag', label: 'Remove tag', group: 'Contact' },
  { type: 'dnd', label: 'DND: texting off / on', group: 'Contact' },
  { type: 'update_field', label: 'Update custom field', group: 'Contact' },
  { type: 'update_contact', label: 'Update contact', group: 'Contact' },
  { type: 'add_note', label: 'Add note', group: 'Contact' },
  { type: 'create_opportunity', label: 'Create opportunity', group: 'Pipeline' },
  { type: 'move_opportunity', label: 'Move opportunity', group: 'Pipeline' },
  { type: 'remove_opportunity', label: 'Remove opportunity', group: 'Pipeline' },
  { type: 'if_tag', label: 'If / else: tag', group: 'Logic' },
  { type: 'if_else', label: 'If / else', group: 'Logic', pick: false },
  { type: 'goto', label: 'Go to', group: 'Logic', pick: false },
  { type: 'split', label: 'Split', group: 'Logic', pick: false },
  { type: 'add_to_workflow', label: 'Add to workflow', group: 'Workflow' },
  { type: 'remove_from_workflow', label: 'Remove from workflow', group: 'Workflow' },
  { type: 'webhook', label: 'Webhook', group: 'Send data' },
  { type: 'ghl', label: 'GoHighLevel action', group: 'Workflow', pick: false },
]

export const stepLabel = (t: HlStepType) => STEPS.find((s) => s.type === t)?.label ?? t
export const triggerLabel = (t: HlTriggerType) => TRIGGERS.find((s) => s.type === t)?.label ?? t
/** What a trigger card says: its own name (GHL names each one), else its kind. */
export const triggerTitle = (t: HlTrigger) => t.name || (t.type === 'ghl' ? `GHL: ${t.ghl?.type ?? 'trigger'}` : triggerLabel(t.type))

// The merge fields the builder offers, and what each one fills with: src/lib/hl/merge-fields.ts.

// ---------------------------------------------------------------------------
// Forms and pipelines
// ---------------------------------------------------------------------------

export type HlFieldType = 'text' | 'phone' | 'email' | 'textarea' | 'select'

export type HlField = {
  key: string
  label: string
  type: HlFieldType
  required?: boolean
  placeholder?: string
  options?: string[]
}

/**
 * A consent checkbox under the form. `kind` says what ticking it records:
 * sms = texts about their request (contact.smsConsent), marketing =
 * promotional texts (contact.marketingConsent). {{business}} in the text
 * becomes the sub-account's business name; "Privacy Policy" and "Terms"
 * become links.
 */
export type HlConsentBox = {
  kind: 'sms' | 'marketing'
  text: string
  required?: boolean
}

export type HlFormSettings = {
  heading?: string
  submitLabel?: string
  thankYou?: string
  /** Before the two-box consent: one texting box with this wording. Read only when `consents` is missing. */
  consentText?: string
  consents?: HlConsentBox[]
  /** Button and accent colour, #rrggbb. */
  color?: string
  buttonText?: string
  /** The form's page: a colour, or 'transparent' to take the website's behind it. */
  background?: string
  /** Heading, labels and consent wording. */
  textColor?: string
  inputBackground?: string
  inputText?: string
  inputBorder?: string
  /** The Privacy Policy / Texting terms links under the form (default on). */
  showLegalLinks?: boolean
  /** The business logo (Business Profile) at the top of the form (default on). */
  showLogo?: boolean
  /** Chat widget: the message that pops up beside the button, as GHL's does ('' = none; unset = the heading). */
  greeting?: string
  /** Let visitors add photos to what they send (default off; ./form-photos.ts). */
  photoUpload?: boolean
  /** The words over the photo picker; unset = DEFAULT_PHOTO_LABEL. */
  photoLabel?: string
  /** Review survey: ratings at or above this (out of 5) go to the Google review link; lower ones leave feedback. */
  reviewThreshold?: number
  /** Where those links go for this form. Blank = the sub-account's (Business Profile), else the Hub's hosted pages. */
  privacyUrl?: string
  termsUrl?: string
}

export type HlStage = { id: string; name: string }

/** Contact keys a form field can fill directly. */
export const CONTACT_FIELD_KEYS = ['first_name', 'last_name', 'full_name', 'phone', 'email'] as const

export const OPPORTUNITY_STATUSES = ['open', 'won', 'lost', 'abandoned'] as const
