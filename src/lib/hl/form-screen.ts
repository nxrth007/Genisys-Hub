import Anthropic from '@anthropic-ai/sdk'
import { prisma } from '@/lib/prisma'
import type { Prisma } from '@/generated/prisma/client'
import { requireSecret } from '@/lib/seo/secrets'
import { TEAM_ALERT_PHONES } from '@/lib/team-sms'
import { readProfile } from './accounts'
import { answersOf, asFields, deliverSubmission } from './forms'
import {
  canonicalEmail,
  decide,
  factsFor,
  freeText,
  isGenisysOwn,
  isInsider,
  matchRule,
  plainPitch,
  readVerdict,
  ruleValue,
  rulesToLearn,
  SCREEN_SCHEMA,
  SCREEN_SYSTEM,
  scoreOf,
  screenMessage,
  senderOf,
  signalsFor,
  verdictWords,
  REPEAT_DAYS,
  type AiVerdict,
  type Decision,
  type RuleAction,
  type RuleKind,
  type ScreenAsk,
  type ScreenRecord,
  type Sender,
  type Signal,
} from './form-screen-plan'
import { HlInputError } from './http'
import { emailList, phoneList } from './phone'
import type { HlProfile } from './types'

/**
 * The scalper screen on Genisys OS website forms and chat widgets (the rules are in ./form-screen-plan.ts).
 * A submission is stored as "screening" and the visitor thanked; then, right after (and from the scheduler
 * for any a restart left behind), it's held or delivered. Delivered means what every submission used to
 * get: the contact, the inbox line that buzzes the owner's phone, and the automations (the owner's email
 * and text, the auto-reply). Held means nobody hears of it; the team sees it under Agency Settings → Spam
 * filter and on the form's Submissions, where one click delivers it.
 */

/** A claim older than this is a worker that died (a restart): the scheduler screens it again. */
const CLAIM_MS = 3 * 60_000
/** While Claude can't be reached, a submission waits (asked again each minute) this long before the signals decide alone. */
const RETRY_FOR_MS = 15 * 60_000
/** Still screening after this, it's delivered unscreened: a fault in the screen never loses a lead. */
const GIVE_UP_MS = 45 * 60_000
/** Genisys's own email domains: the team trying a form is never screened. */
const TEAM_DOMAINS = ['leadgenisys.com', 'trustware.io']
/** Every sub-account but Genisys's own (isGenisysOwn), as a query: the clients' forms the screen counts. */
const CLIENT_ACCOUNTS = { OR: [{ clientId: { not: null } }, { ghlLocationId: null }] } satisfies Prisma.HlAccountWhereInput

export type AskResult = { ok: true; verdict: AiVerdict } | { ok: false; retry: boolean; refused?: boolean; detail: string }

/** Tests swap Claude for a stub. */
export const screenHooks: { ask: ((ask: ScreenAsk) => Promise<AskResult>) | null } = { ask: null }

/** Claude's read of the submission: customer, pitch or spam. */
async function askClaude(ask: ScreenAsk): Promise<AskResult> {
  if (screenHooks.ask) return screenHooks.ask(ask)
  let apiKey: string
  try {
    apiKey = await requireSecret('anthropic')
  } catch (err) {
    return { ok: false, retry: false, detail: err instanceof Error ? err.message : 'No Anthropic key' }
  }
  try {
    const client = new Anthropic({
      apiKey,
      // An ANTHROPIC_AUTH_TOKEN in the environment alongside a key is a 401.
      authToken: null,
      maxRetries: 2,
      timeout: 60_000,
    })
    const res = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 2048,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: { type: 'json_schema', schema: SCREEN_SCHEMA } },
      system: SCREEN_SYSTEM,
      messages: [{ role: 'user', content: screenMessage(ask) }],
    })
    if (res.stop_reason === 'refusal') return { ok: false, retry: false, refused: true, detail: 'Claude declined to read it' }
    if (res.stop_reason === 'max_tokens') return { ok: false, retry: true, detail: 'Claude ran out of room to answer' }
    const out = res.content.find((b) => b.type === 'text')
    const verdict = out && out.type === 'text' ? readVerdict(JSON.parse(out.text)) : null
    return verdict ? { ok: true, verdict } : { ok: false, retry: true, detail: 'Claude’s answer couldn’t be read' }
  } catch (err) {
    console.error('[genisys-os] form screen: Claude failed:', err)
    return { ok: false, retry: true, detail: err instanceof Error ? err.message.slice(0, 200) : 'Claude failed' }
  }
}

/** Who is never screened on this sub-account: the team, and the business's own numbers and addresses (trying their form). */
function insidersOf(profile: HlProfile) {
  return {
    phones: [...TEAM_ALERT_PHONES.map((p) => p.phone), ...phoneList(profile.notifyPhone), ...phoneList(profile.businessPhone)],
    emails: emailList(profile.notifyEmail)
      .map((e) => canonicalEmail(e))
      .filter((e): e is string => !!e),
    domains: TEAM_DOMAINS,
  }
}

/** The sender's phone, email and (a company's) email domain, as rules keep them. */
function senderKeys(sender: Sender): { kind: RuleKind; value: string }[] {
  const keys: { kind: RuleKind; value: string }[] = []
  if (sender.emailKey) keys.push({ kind: 'email', value: sender.emailKey })
  if (sender.phone) keys.push({ kind: 'phone', value: sender.phone })
  if (sender.domain && !sender.freeMail) keys.push({ kind: 'domain', value: sender.domain })
  return keys
}

/** The block and allow rules that could match this sender. */
async function rulesFor(sender: Sender) {
  const keys = senderKeys(sender)
  if (!keys.length) return []
  const rows = await prisma.hlSenderRule.findMany({ where: { OR: keys } })
  return rows.map((r) => ({ ...r, kind: r.kind as RuleKind, action: r.action as RuleAction }))
}

/** The other clients whose forms the same phone or email used in the last REPEAT_DAYS (their business names). */
async function otherBusinesses(accountId: string, sender: Sender, at: Date): Promise<string[]> {
  const or: Prisma.HlFormSubmissionWhereInput[] = []
  if (sender.phone) or.push({ senderPhone: sender.phone })
  if (sender.emailKey) or.push({ senderEmail: sender.emailKey })
  if (!or.length) return []
  const rows = await prisma.hlFormSubmission.findMany({
    where: { accountId: { not: accountId }, createdAt: { gte: new Date(at.getTime() - REPEAT_DAYS * 86_400_000) }, OR: or },
    distinct: ['accountId'],
    take: 20,
    select: { account: { select: { name: true, profile: true } } },
  })
  return rows.map((r) => readProfile(r.account.profile).businessName || r.account.name)
}

/** Block rules, kept unless the sender is already on the list (an allow rule the team made stays). */
async function learn(rules: { kind: RuleKind; value: string }[], o: { reason: string; submissionId: string; source: 'learned' | 'team'; by?: string | null }) {
  if (!rules.length) return
  await prisma.hlSenderRule.createMany({
    data: rules.map((r) => ({ kind: r.kind, value: r.value, action: 'block', reason: o.reason, source: o.source, submissionId: o.submissionId, createdBy: o.by ?? null })),
    skipDuplicates: true,
  })
}

const json = (v: unknown) => v as Prisma.InputJsonValue

export type ScreenOutcome = 'held' | 'delivered' | 'waiting' | 'busy'

/**
 * Screen one submission: claim it, then hold it or deliver it. "waiting" when Claude couldn't be reached (the
 * scheduler asks again next minute), "busy" when another worker has it or it's already settled.
 */
export async function screenSubmission(id: string): Promise<ScreenOutcome> {
  const claimedAt = new Date()
  const got = await prisma.hlFormSubmission.updateMany({
    where: { id, status: 'screening', OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(claimedAt.getTime() - CLAIM_MS) } }] },
    data: { claimedAt },
  })
  if (!got.count) return 'busy'
  const sub = await prisma.hlFormSubmission.findUniqueOrThrow({
    where: { id },
    include: { form: { select: { name: true, kind: true, fields: true } }, account: { select: { name: true, profile: true, clientId: true, ghlLocationId: true } } },
  })
  const fields = asFields(sub.form.fields)
  const answers = answersOf(sub.data)
  const sender = senderOf(answers, fields)
  const profile = readProfile(sub.account.profile)
  const business = profile.businessName || sub.account.name
  const at = claimedAt.toISOString()
  const deliver = async (screen: ScreenRecord): Promise<ScreenOutcome> => ((await deliverSubmission(id, { claimedAt, screen: json(screen) })) ? 'delivered' : 'busy')
  const unscreened = (reason: string): ScreenRecord => ({ hold: false, by: 'skip', verdict: 'customer', sure: false, reason, score: 0, signals: [], ai: null, repeat: 0, at })

  // Genisys's own sub-account isn't screened: its leads are contractors asking about websites and leads, in a pitch's own words.
  if (isGenisysOwn(sub.account)) return deliver(unscreened('Genisys’s own sub-account: not screened.'))
  if (isInsider(sender, insidersOf(profile))) return deliver(unscreened('Sent by the Genisys team or the business itself: not screened.'))

  const [rules, others] = await Promise.all([rulesFor(sender), otherBusinesses(sub.accountId, sender, sub.createdAt)])
  const rule = matchRule(rules, sender)
  const signals = signalsFor({ text: freeText(answers, fields), service: answers.service, sender, business, repeatAccounts: others.length })
  let ai: AiVerdict | null = null
  if (!rule && !plainPitch(signals, others.length)) {
    const asked = await askClaude({
      business,
      services: profile.services,
      area: profile.serviceArea,
      website: profile.website,
      form: { name: sub.form.name, kind: sub.form.kind === 'chat' ? 'chat' : 'form' },
      answers: fields.filter((f) => answers[f.key]).map((f) => ({ label: f.label, value: answers[f.key] })),
      facts: factsFor({ sender, otherBusinesses: others }),
    })
    if (asked.ok) ai = asked.verdict
    // What Claude won't read, a person should see before the owner does.
    else if (asked.refused) ai = { verdict: 'spam', sure: false, reason: 'Claude wouldn’t read it: look it over before delivering.' }
    else if (asked.retry && Date.now() - sub.createdAt.getTime() < RETRY_FOR_MS) {
      await prisma.hlFormSubmission.updateMany({ where: { id, claimedAt }, data: { claimedAt: null } })
      return 'waiting'
    }
  }
  const d = decide({ rule, signals, repeatAccounts: others.length, ai })
  const record: ScreenRecord = { ...d, score: scoreOf(signals), signals: signals.map((s) => s.code), ai, repeat: others.length, ruleId: rule?.id ?? null, at }
  if (rule) await prisma.hlSenderRule.update({ where: { id: rule.id }, data: { hits: { increment: 1 }, lastHitAt: claimedAt } }).catch(() => undefined)
  if (!d.hold) return deliver(record)

  const learned = rulesToLearn(d, sender)
  const held = await prisma.hlFormSubmission.updateMany({ where: { id, status: 'screening', claimedAt }, data: { status: 'held', claimedAt: null, screen: json({ ...record, learned }) } })
  if (!held.count) return 'busy'
  await learn(learned, { reason: `${verdictWords(d.verdict)} on ${business}’s ${sub.form.kind === 'chat' ? 'chat widget' : 'form'}`, submissionId: id, source: 'learned' })
  return 'held'
}

/** Deliver a submission without screening it (the screen kept failing). */
async function deliverUnscreened(id: string, reason: string): Promise<boolean> {
  const claimedAt = new Date()
  const got = await prisma.hlFormSubmission.updateMany({
    where: { id, status: 'screening', OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(claimedAt.getTime() - CLAIM_MS) } }] },
    data: { claimedAt },
  })
  if (!got.count) return false
  const screen: ScreenRecord = { hold: false, by: 'skip', verdict: 'customer', sure: false, reason, score: 0, signals: [], ai: null, repeat: 0, at: claimedAt.toISOString() }
  return deliverSubmission(id, { claimedAt, screen: json(screen) })
}

let sweeping = false

/**
 * The scheduler's minute: submissions still screening a minute on (a restart dropped the first try, or Claude
 * was down). Past GIVE_UP_MS they go through unscreened. Returns how many were settled.
 */
export async function sweepScreening(): Promise<number> {
  if (sweeping) return 0
  sweeping = true
  try {
    const now = Date.now()
    const due = await prisma.hlFormSubmission.findMany({
      where: { status: 'screening', createdAt: { lt: new Date(now - 60_000) }, OR: [{ claimedAt: null }, { claimedAt: { lt: new Date(now - CLAIM_MS) } }] },
      orderBy: { createdAt: 'asc' },
      take: 10,
      select: { id: true, createdAt: true },
    })
    let settled = 0
    for (const s of due) {
      try {
        const done = now - s.createdAt.getTime() > GIVE_UP_MS ? await deliverUnscreened(s.id, 'The spam screen kept failing, so it went through unscreened.') : ['held', 'delivered'].includes(await screenSubmission(s.id))
        if (done) settled++
      } catch (err) {
        console.error(`[genisys-os] form screen ${s.id} failed:`, err)
      }
    }
    return settled
  } finally {
    sweeping = false
  }
}

// ---- The team's side (Agency Settings → Spam filter, a form's Submissions) ----

/** What marking a contact as spam changed, so delivering the submission again can put it back. */
type Silenced = { dnd: boolean; emailDnd: boolean; tag: boolean }

const when = (d: Date, timeZone: string) => {
  try {
    return d.toLocaleString('en-US', { timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  } catch {
    return d.toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  }
}

/**
 * A held submission the team says is a customer: delivered now (the contact, the inbox line, the automations,
 * with a line saying when it was sent), and its sender let through on every client's form from now on.
 */
export async function releaseSubmission(id: string, by: string): Promise<void> {
  const claimedAt = new Date()
  const got = await prisma.hlFormSubmission.updateMany({ where: { id, status: 'held' }, data: { status: 'screening', claimedAt } })
  if (!got.count) throw new HlInputError('That submission isn’t held any more.')
  const sub = await prisma.hlFormSubmission.findUniqueOrThrow({ where: { id }, include: { form: { select: { fields: true } }, account: { select: { timezone: true } } } })
  const sender = senderOf(answersOf(sub.data), asFields(sub.form.fields))
  const keys = senderKeys(sender)
  if (keys.length) await prisma.hlSenderRule.deleteMany({ where: { action: 'block', OR: keys } })
  const allow = keys.filter((k) => k.kind !== 'domain')
  if (allow.length) {
    await prisma.hlSenderRule.createMany({ data: allow.map((k) => ({ ...k, action: 'allow', source: 'team', reason: 'Delivered by the team', submissionId: id, createdBy: by })), skipDuplicates: true })
  }
  const prev = (sub.screen ?? {}) as Partial<ScreenRecord> & { silenced?: Silenced }
  // Marked as spam earlier: what that switched off on the contact goes back on.
  if (sub.contactId && prev.silenced) await unsilence(sub.contactId, prev.silenced)
  const screen = { ...prev, hold: false, by: 'team', verdict: 'customer', sure: true, silenced: undefined, releasedBy: by, releasedAt: claimedAt.toISOString() }
  const ok = await deliverSubmission(id, { claimedAt, screen: json(screen), note: `Sent ${when(sub.createdAt, sub.account.timezone)}; held for a spam check before it reached you.` })
  if (!ok) throw new Error('Couldn’t deliver it. Refresh and try again.')
}

/**
 * A submission the team says is a sales pitch or spam: held (out of the counts), its sender blocked on every
 * client's form, and, when it had already gone through, nothing more goes to them: the contact's automations
 * stop, texts and email are switched off, and it's tagged "spam".
 */
export async function markSpam(id: string, by: string): Promise<void> {
  const sub = await prisma.hlFormSubmission.findUnique({
    where: { id },
    include: { form: { select: { fields: true, kind: true } }, account: { select: { name: true, profile: true } } },
  })
  if (!sub) throw new HlInputError('Submission not found.')
  if (sub.status === 'screening') throw new HlInputError('It’s still being screened. Try again in a minute.')
  const sender = senderOf(answersOf(sub.data), asFields(sub.form.fields))
  const keys = senderKeys(sender)
  // The team's word now wins over an earlier "let through".
  if (keys.length) await prisma.hlSenderRule.deleteMany({ where: { action: 'allow', OR: keys } })
  const decision: Decision = { hold: true, by: 'team', verdict: 'pitch', sure: true, reason: `Marked as spam by ${by}.` }
  const learned = rulesToLearn(decision, sender)
  const business = readProfile(sub.account.profile).businessName || sub.account.name
  await learn(learned, { reason: `Marked as spam on ${business}’s ${sub.form.kind === 'chat' ? 'chat widget' : 'form'}`, submissionId: id, source: 'team', by })
  const now = new Date()
  const prev = (sub.screen ?? {}) as Partial<ScreenRecord>
  const silenced = sub.status === 'delivered' && sub.contactId ? await silence(sub.contactId) : undefined
  await prisma.hlFormSubmission.update({
    where: { id },
    data: {
      status: 'held',
      claimedAt: null,
      screen: json({ score: 0, signals: [], ai: null, repeat: 0, ...prev, ...decision, learned, silenced, markedBy: by, markedAt: now.toISOString(), at: prev.at ?? now.toISOString() }),
    },
  })
}

/** Stop everything going to a spammer's contact: running automations cancelled, texts and email off, tagged "spam". */
async function silence(contactId: string): Promise<Silenced | undefined> {
  await prisma.hlWorkflowRun.updateMany({ where: { contactId, status: { in: ['running', 'waiting'] } }, data: { status: 'cancelled', lockedAt: null, nextRunAt: null } })
  const c = await prisma.hlContact.findUnique({ where: { id: contactId }, select: { dnd: true, emailDnd: true, tags: true } })
  if (!c) return undefined
  const done: Silenced = { dnd: !c.dnd, emailDnd: !c.emailDnd, tag: !c.tags.includes('spam') }
  await prisma.hlContact.update({
    where: { id: contactId },
    data: { dnd: true, emailDnd: true, ...(done.emailDnd ? { emailDndReason: 'Marked as spam' } : {}), ...(done.tag ? { tags: [...c.tags, 'spam'] } : {}) },
  })
  return done
}

/** Undo what silence() changed (and only that). */
async function unsilence(contactId: string, s: Silenced) {
  const c = await prisma.hlContact.findUnique({ where: { id: contactId }, select: { tags: true } })
  if (!c) return
  await prisma.hlContact.update({
    where: { id: contactId },
    data: { ...(s.dnd ? { dnd: false } : {}), ...(s.emailDnd ? { emailDnd: false, emailDndReason: null } : {}), ...(s.tag ? { tags: c.tags.filter((t) => t !== 'spam') } : {}) },
  })
}

/** Block an email, phone number or domain on every client's form (replacing an allow rule for it). */
export async function blockSender(raw: string, by: string, reason?: string | null) {
  const v = ruleValue(raw)
  if ('error' in v) throw new HlInputError(v.error)
  const why = reason?.trim() || 'Blocked by the team'
  return prisma.hlSenderRule.upsert({
    where: { kind_value: { kind: v.kind, value: v.value } },
    create: { kind: v.kind, value: v.value, action: 'block', source: 'team', reason: why, createdBy: by },
    update: { action: 'block', source: 'team', reason: why, createdBy: by },
  })
}

export async function removeRule(id: string): Promise<void> {
  const gone = await prisma.hlSenderRule.deleteMany({ where: { id } })
  if (!gone.count) throw new HlInputError('That rule is already gone.')
}

export type ScreenTest = { decision: Decision; signals: Signal[]; score: number; ai: AiVerdict | null; aiDetail: string | null; repeat: number; rule: { kind: string; value: string; action: string } | null }

/**
 * What the screen would do with a message, without storing or sending anything (a check after a deploy, or
 * before blocking someone). On a client's sub-account when one is named, else a generic contractor.
 */
export async function testScreen(o: { message: string; service?: string | null; name?: string | null; email?: string | null; phone?: string | null; accountId?: string | null }): Promise<ScreenTest> {
  const account = o.accountId ? await prisma.hlAccount.findUnique({ where: { id: o.accountId }, select: { id: true, name: true, profile: true } }) : null
  if (o.accountId && !account) throw new HlInputError('Sub-account not found.')
  const profile = account ? readProfile(account.profile) : ({} as HlProfile)
  const business = profile.businessName || account?.name || 'A local contractor'
  const fields = [
    { key: 'full_name', label: 'Full name', type: 'text' as const },
    { key: 'phone', label: 'Phone', type: 'phone' as const },
    { key: 'email', label: 'Email', type: 'email' as const },
    { key: 'service', label: 'Service needed', type: 'text' as const },
    { key: 'message', label: 'Project details', type: 'textarea' as const },
  ]
  const answers: Record<string, string> = {}
  for (const [k, v] of [['full_name', o.name], ['phone', o.phone], ['email', o.email], ['service', o.service], ['message', o.message]] as const) if (v?.trim()) answers[k] = v.trim()
  const sender = senderOf(answers, fields)
  const [rules, others] = await Promise.all([rulesFor(sender), account ? otherBusinesses(account.id, sender, new Date()) : Promise.resolve([] as string[])])
  const rule = matchRule(rules, sender)
  const signals = signalsFor({ text: freeText(answers, fields), service: answers.service, sender, business, repeatAccounts: others.length })
  let ai: AiVerdict | null = null
  let aiDetail: string | null = null
  if (!rule && !plainPitch(signals, others.length)) {
    const asked = await askClaude({
      business,
      services: profile.services,
      area: profile.serviceArea,
      website: profile.website,
      form: { name: 'Website Quote Form', kind: 'form' },
      answers: fields.filter((f) => answers[f.key]).map((f) => ({ label: f.label, value: answers[f.key] })),
      facts: factsFor({ sender, otherBusinesses: others }),
    })
    if (asked.ok) ai = asked.verdict
    else aiDetail = asked.detail
  }
  return {
    decision: decide({ rule, signals, repeatAccounts: others.length, ai }),
    signals,
    score: scoreOf(signals),
    ai,
    aiDetail,
    repeat: others.length,
    rule: rule ? { kind: rule.kind, value: rule.value, action: rule.action } : null,
  }
}

export type HeldRow = {
  id: string
  createdAt: string
  status: string
  account: { id: string; name: string }
  form: { id: string; name: string; kind: string }
  from: { name: string | null; email: string | null; phone: string | null }
  /** The words they wrote. */
  text: string
  screen: Partial<ScreenRecord> | null
}

/** Agency Settings → Spam filter: what was held lately, the block and allow list, and how many went each way. */
export async function spamOverview(): Promise<{
  held: HeldRow[]
  rules: { id: string; kind: string; value: string; action: string; reason: string | null; source: string; createdBy: string | null; hits: number; lastHitAt: string | null; createdAt: string }[]
  last30: { held: number; delivered: number; screening: number }
}> {
  const since = new Date(Date.now() - 30 * 86_400_000)
  const [held, rules, counts] = await Promise.all([
    prisma.hlFormSubmission.findMany({
      where: { status: 'held', createdAt: { gte: new Date(Date.now() - 90 * 86_400_000) } },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, createdAt: true, status: true, data: true, screen: true, account: { select: { id: true, name: true, profile: true } }, form: { select: { id: true, name: true, kind: true, fields: true } } },
    }),
    prisma.hlSenderRule.findMany({ orderBy: { createdAt: 'desc' }, take: 500 }),
    prisma.hlFormSubmission.groupBy({ by: ['status'], where: { createdAt: { gte: since }, account: CLIENT_ACCOUNTS }, _count: { _all: true } }),
  ])
  const count = (s: string) => counts.find((c) => c.status === s)?._count._all ?? 0
  return {
    held: held.map((h) => {
      const fields = asFields(h.form.fields)
      const answers = answersOf(h.data)
      const sender = senderOf(answers, fields)
      return {
        id: h.id,
        createdAt: h.createdAt.toISOString(),
        status: h.status,
        account: { id: h.account.id, name: readProfile(h.account.profile).businessName || h.account.name },
        form: { id: h.form.id, name: h.form.name, kind: h.form.kind },
        from: { name: sender.name, email: sender.email, phone: sender.phone },
        text: [answers.service ? `Service: ${answers.service}` : '', freeText(answers, fields)].filter(Boolean).join('\n'),
        screen: (h.screen ?? null) as Partial<ScreenRecord> | null,
      }
    }),
    rules: rules.map((r) => ({
      id: r.id,
      kind: r.kind,
      value: r.value,
      action: r.action,
      reason: r.reason,
      source: r.source,
      createdBy: r.createdBy,
      hits: r.hits,
      lastHitAt: r.lastHitAt?.toISOString() ?? null,
      createdAt: r.createdAt.toISOString(),
    })),
    last30: { held: count('held'), delivered: count('delivered'), screening: count('screening') },
  }
}
