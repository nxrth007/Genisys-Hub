import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { setClientLifecycle } from './client-lifecycle'
import { applySiteRedirect, siteRepoFor } from './churn-site'
import { dnsProvider, providerFor } from './hl/dns-lookup'
import { HlInputError } from './hl/http'
import * as porkbun from './hl/porkbun'
import {
  churnTouchedDns,
  churnUsedSite,
  newChurnLog,
  newUnchurnLog,
  nsWarning,
  onPorkbunNameservers,
  pickChurnDomain,
  planChurn,
  planFingerprint,
  planUnchurn,
  runChurn,
  runUnchurn,
  runView,
  CUT_OFF,
  TRY_AGAIN,
  type ChurnForward,
  type ChurnLog,
  type ChurnPreview,
  type ChurnRecord,
  type ChurnRunView,
  type NsCheck,
  type RunDeps,
  type RunStatus,
  type UnchurnLog,
  type UnchurnPreview,
} from './churn-plan'

export type { ChurnPreview, UnchurnPreview }

/**
 * Churn and Un-churn on the Clients page, run right here in the Hub (no
 * worker, no Claude): the rules and the steps are in churn-plan.ts, this
 * wires in the database and Porkbun (the Vault's keys, src/lib/hl/porkbun.ts).
 *
 * Each press is a ClientChurnLog row: who, when, the domain, the nameserver
 * check, every DNS record removed (in full), the redirects added with their
 * Porkbun ids, Porkbun's warnings word for word, and the status before and
 * after. The log is saved after every step, so a run that stops partway
 * (Porkbun refuses, the Hub restarts) still says exactly what it did, and
 * Un-churn can put back whatever it did. One run per client at a time (the
 * row's lock), and the same press sent twice is the same run (attemptId).
 */

/** How long a run holds its client between saves; a run past it was cut off. */
const LEASE_MS = 10 * 60_000
const lease = () => new Date(Date.now() + LEASE_MS)
const message = (err: unknown) => (err instanceof Error ? err.message : String(err))
const json = (v: unknown) => v as Prisma.InputJsonValue
const isUnique = (err: unknown) => !!err && typeof err === 'object' && (err as { code?: string }).code === 'P2002'
const BUSY = 'A churn or un-churn is already running for this client. Wait for it to finish, then look again.'

const ROW = {
  id: true,
  clientId: true,
  kind: true,
  status: true,
  by: true,
  domain: true,
  undoesId: true,
  fromLifecycle: true,
  toLifecycle: true,
  error: true,
  startedAt: true,
  finishedAt: true,
  leaseUntil: true,
  log: true,
} as const

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

async function loadClient(clientId: string) {
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: {
      id: true,
      name: true,
      lifecycle: true,
      siteUrl: true,
      archivedAt: true,
      hlSiteRequest: { select: { domain: true } },
      hlAccount: { select: { domains: { select: { name: true, origin: true, status: true } } } },
    },
  })
  if (!c) throw new HlInputError('Client not found.')
  return c
}

type LoadedClient = Awaited<ReturnType<typeof loadClient>>

const pickFor = (c: LoadedClient) =>
  pickChurnDomain({ siteUrl: c.siteUrl, forgeDomain: c.hlSiteRequest?.domain ?? null, heldDomains: c.hlAccount?.domains ?? [] })

const publicNs = (domain: string) => dnsProvider(domain).catch(() => ({ provider: null, nameservers: [] as string[] }))

/**
 * Step 1: whose nameservers the domain uses, as the registry has it (Porkbun's getNs). A domain
 * that isn't in Genisys's Porkbun account is named by what public DNS shows. Throws when nothing
 * can be told (Porkbun didn't answer, the keys aren't in the Vault, or Porkbun refuses a domain it
 * holds): then nothing is changed at all, not even the status.
 */
export async function checkNameservers(domain: string, now = new Date()): Promise<NsCheck> {
  const at = now.toISOString()
  try {
    const ns = await porkbun.getNameservers(domain)
    if (ns.length) return { ok: onPorkbunNameservers(ns), nameservers: ns, provider: providerFor(ns), inAccount: true, from: 'porkbun', at }
  } catch (err) {
    if (!(err instanceof porkbun.PorkbunError) || err.code === 'NETWORK') throw err
    // Porkbun refused: is the domain in the account at all?
    const held = await porkbun.listRegistrarDomains()
    if (held.some((d) => d.name === domain)) throw new HlInputError(`Porkbun wouldn’t show ${domain}’s nameservers: ${err.message}`)
    const pub = await publicNs(domain)
    return { ok: false, nameservers: pub.nameservers, provider: pub.provider, inAccount: false, from: pub.nameservers.length ? 'public-dns' : 'none', at }
  }
  // Porkbun holds it but lists no nameservers: go by public DNS.
  const pub = await publicNs(domain)
  return { ok: onPorkbunNameservers(pub.nameservers), nameservers: pub.nameservers, provider: pub.provider, inAccount: true, from: pub.nameservers.length ? 'public-dns' : 'none', at }
}

type Look = { ns: NsCheck; records: ChurnRecord[] | null; forwards: ChurnForward[] | null; warnings: string[] }

/** The nameserver check, then (only on Porkbun's nameservers) every record and redirect. */
async function inspect(domain: string, now: Date): Promise<Look> {
  try {
    const ns = await checkNameservers(domain, now)
    if (!ns.ok) return { ns, records: null, forwards: null, warnings: [] }
    const [records, fwd] = await Promise.all([porkbun.dnsRecords(domain), porkbun.urlForwardsWithWarnings(domain)])
    return { ns, records, forwards: fwd.forwards, warnings: fwd.warnings }
  } catch (err) {
    throw new HlInputError(`Couldn’t read ${domain} at Porkbun, so nothing was changed: ${message(err)}`)
  }
}

/** Stops a run cut off by a restart from holding the client: it shows as stopped partway. */
async function clearStale(clientId: string): Promise<void> {
  const now = new Date()
  await prisma.clientChurnLog.updateMany({
    where: { clientId, status: 'running', OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }] },
    data: { status: 'failed', lock: null, leaseUntil: null, error: CUT_OFF, finishedAt: now },
  })
}

async function runsOf(clientId: string, now = new Date()): Promise<ChurnRunView[]> {
  const rows = await prisma.clientChurnLog.findMany({ where: { clientId }, orderBy: { startedAt: 'desc' }, take: 30, select: ROW })
  return rows.map((r) => runView(r, now))
}

/** Their newest churn, unless an Un-churn undid it. */
const openChurn = (runs: ChurnRunView[]): ChurnRunView | null => {
  const churn = runs.find((r) => r.kind === 'churn')
  return churn && churn.status !== 'undone' ? churn : null
}

const viewOf = async (id: string) => runView(await prisma.clientChurnLog.findUniqueOrThrow({ where: { id }, select: ROW }), new Date())

// ---------------------------------------------------------------------------
// What the dialog shows
// ---------------------------------------------------------------------------

async function unchurnPreview(churn: ChurnRunView, lifecycleNow: string): Promise<UnchurnPreview> {
  const log = churn.log as ChurnLog
  try {
    const live =
      log.domain && churnTouchedDns(log)
        ? { records: await porkbun.dnsRecords(log.domain), forwards: (await porkbun.urlForwardsWithWarnings(log.domain)).forwards }
        : null
    return { churnId: churn.id, plan: planUnchurn(log, live, lifecycleNow), error: null }
  } catch (err) {
    return { churnId: churn.id, plan: null, error: `Couldn’t read ${log.domain} at Porkbun: ${message(err)}` }
  }
}

export async function churnPreview(clientId: string): Promise<ChurnPreview> {
  await clearStale(clientId)
  const c = await loadClient(clientId)
  const now = new Date()
  const runs = await runsOf(clientId, now)
  const open = openChurn(runs)
  const pick = pickFor(c)
  const base: ChurnPreview = {
    client: { id: c.id, name: c.name, lifecycle: c.lifecycle, archived: !!c.archivedAt },
    domain: pick.domain?.name ?? null,
    domainSource: pick.domain?.source ?? null,
    domainNote: pick.note,
    others: pick.others,
    nameservers: null,
    nsWarning: null,
    siteRepo: null,
    plan: null,
    warnings: [],
    expect: planFingerprint(null, null, null),
    error: null,
    runs,
    open,
    unchurn: null,
  }
  if (open) {
    // A churn that left the DNS alone and never got the site redirect (churned before 2026-12-18): it can still be added.
    const siteRepo = open.status === 'dns_skipped' && open.domain && !churnUsedSite(open.log as ChurnLog) ? await siteRepoFor(clientId, open.domain) : null
    return { ...base, siteRepo, unchurn: open.status === 'running' ? null : await unchurnPreview(open, c.lifecycle) }
  }
  if (!pick.domain) return base
  try {
    const look = await inspect(pick.domain.name, now)
    const plan = look.records && look.forwards ? planChurn(look.records, look.forwards) : null
    const siteRepo = look.ns.ok ? null : await siteRepoFor(clientId, pick.domain.name)
    return {
      ...base,
      nameservers: look.ns,
      nsWarning: nsWarning(pick.domain.name, look.ns, siteRepo),
      siteRepo,
      plan,
      warnings: look.warnings,
      expect: planFingerprint(pick.domain.name, look.ns, plan),
    }
  } catch (err) {
    return { ...base, expect: '', error: message(err) }
  }
}

// ---------------------------------------------------------------------------
// Running
// ---------------------------------------------------------------------------

function depsFor(id: string, clientId: string, log: object, by: string, siteRepo: string | null = null): RunDeps {
  const key = (idempotencyKey: string) => ({ idempotencyKey })
  return {
    // The site's code, when the DNS isn't Porkbun's (Un-churn uses the repo the churn changed).
    siteRedirect: (action, domain) => applySiteRedirect({ clientId, action, domain, repo: siteRepo, by }),
    dnsRecords: (d) => porkbun.dnsRecords(d),
    urlForwards: (d) => porkbun.urlForwardsWithWarnings(d),
    deleteRecord: (d, recordId, k) => porkbun.deleteRecord(d, recordId, key(k)),
    addRecord: (d, r, k) => porkbun.addRecord(d, r, key(k)),
    addUrlForward: (d, f, k) => porkbun.addUrlForward(d, f, key(k)),
    deleteUrlForward: (d, forwardId, k) => porkbun.deleteUrlForward(d, forwardId, key(k)),
    // A refusal did nothing, so the next try may use a fresh key. No answer, or "still working on
    // that key", may have done it: the same key again gets Porkbun's first answer.
    answered: (err) => err instanceof porkbun.PorkbunError && err.code !== 'NETWORK' && err.code !== 'IDEMPOTENCY_KEY_IN_USE',
    setLifecycle: (to) => setClientLifecycle(clientId, to),
    lifecycle: async () => (await prisma.client.findUniqueOrThrow({ where: { id: clientId }, select: { lifecycle: true } })).lifecycle,
    save: async () => {
      await prisma.clientChurnLog.update({ where: { id }, data: { log: json(log), leaseUntil: lease() } })
    },
    now: () => new Date(),
  }
}

async function finish(id: string, status: RunStatus, log: object, error: string | null, extra: { toLifecycle?: string | null } = {}) {
  await prisma.clientChurnLog.update({
    where: { id },
    data: { status, lock: null, leaseUntil: null, finishedAt: new Date(), error, log: json(log), ...extra },
  })
}

function stopped(log: { steps: { at: string; ok: boolean; what: string }[] }, err: unknown): string {
  const text = message(err)
  log.steps.push({ at: new Date().toISOString(), ok: false, what: `Stopped: ${text}` })
  return text
}

async function executeChurn(id: string, clientId: string, log: ChurnLog, by: string): Promise<ChurnRunView> {
  try {
    await runChurn(id, log, depsFor(id, clientId, log, by))
    await finish(id, churnTouchedDns(log) || churnUsedSite(log) ? 'done' : 'dns_skipped', log, null)
  } catch (err) {
    const text = stopped(log, err)
    console.warn(`[churn] churn ${id} stopped:`, text)
    await finish(id, 'failed', log, text)
  }
  return viewOf(id)
}

async function executeUnchurn(id: string, clientId: string, log: UnchurnLog, churn: { id: string; log: ChurnLog }, by: string): Promise<ChurnRunView> {
  try {
    await runUnchurn(id, log, churn.log, depsFor(id, clientId, log, by, churn.log.site?.repo ?? null))
    await prisma.$transaction([
      prisma.clientChurnLog.update({
        where: { id },
        data: { status: 'done', lock: null, leaseUntil: null, finishedAt: new Date(), error: null, log: json(log), toLifecycle: log.lifecycle?.set ? log.lifecycle.to : null },
      }),
      prisma.clientChurnLog.update({ where: { id: churn.id }, data: { status: 'undone' } }),
    ])
  } catch (err) {
    const text = stopped(log, err)
    console.warn(`[churn] un-churn ${id} stopped:`, text)
    await finish(id, 'failed', log, text)
  }
  return viewOf(id)
}

const findAttempt = (attemptId: string) => prisma.clientChurnLog.findUnique({ where: { attemptId }, select: ROW })

/** The same press again (a double click, a resend after no answer): the run it started. */
function sameAttempt(row: NonNullable<Awaited<ReturnType<typeof findAttempt>>>, clientId: string): { run: ChurnRunView } {
  if (row.clientId !== clientId) throw new HlInputError('That request id belongs to another client’s run. Reload the page.')
  return { run: runView(row, new Date()) }
}

/** Create the run's row holding the client's lock; the same attempt again returns its run instead. */
async function startRow(
  data: Omit<Prisma.ClientChurnLogUncheckedCreateInput, 'status' | 'lock' | 'leaseUntil'>,
): Promise<{ id: string } | { run: ChurnRunView }> {
  try {
    return await prisma.clientChurnLog.create({ data: { ...data, status: 'running', lock: 'running', leaseUntil: lease() }, select: { id: true } })
  } catch (err) {
    if (!isUnique(err)) throw err
    const again = await findAttempt(data.attemptId)
    if (again) return sameAttempt(again, data.clientId)
    throw new HlInputError(BUSY)
  }
}

export type ChurnResult = { run: ChurnRunView } | { changed: true; preview: ChurnPreview }

/**
 * Churn a client who canceled. `expect` is the preview's fingerprint: the domain is read again
 * here and nothing happens if it no longer matches what the person confirmed (they get the new
 * preview instead).
 */
export async function churnClient(o: { clientId: string; attemptId: string; by: string; expect: string }): Promise<ChurnResult> {
  const same = await findAttempt(o.attemptId)
  if (same) return sameAttempt(same, o.clientId)
  await clearStale(o.clientId)
  const c = await loadClient(o.clientId)
  const now = new Date()
  const open = openChurn(await runsOf(o.clientId, now))
  if (open) {
    throw new HlInputError(
      open.status === 'running' ? BUSY : open.status === 'failed' ? 'Their last churn stopped partway: Try again or Undo it first.' : 'They’re churned already. Un-churn first to churn them again.',
    )
  }
  const pick = pickFor(c)
  const look = pick.domain ? await inspect(pick.domain.name, now) : null
  const plan = look?.records && look.forwards ? planChurn(look.records, look.forwards) : null
  if (planFingerprint(pick.domain?.name ?? null, look?.ns ?? null, plan) !== o.expect) return { changed: true, preview: await churnPreview(o.clientId) }

  const siteRepo = pick.domain && look && !look.ns.ok ? await siteRepoFor(o.clientId, pick.domain.name) : null
  const log = newChurnLog({ pick, nameservers: look?.ns ?? null, records: look?.records ?? null, forwards: look?.forwards ?? null, fromLifecycle: c.lifecycle, now, siteRepo })
  for (const text of look?.warnings ?? []) log.warnings.push({ at: now.toISOString(), call: 'Read the redirects', text })
  const row = await startRow({ clientId: o.clientId, kind: 'churn', attemptId: o.attemptId, by: o.by, domain: log.domain, fromLifecycle: c.lifecycle, toLifecycle: 'churned', log: json(log) })
  if ('run' in row) return row
  console.log(`[churn] ${o.by} churned "${c.name}" (${o.clientId})${log.domain ? `, domain ${log.domain}${log.nameservers?.ok ? '' : ' (not on Porkbun’s nameservers: DNS unchanged)'}` : ', no domain'}`)
  return { run: await executeChurn(row.id, o.clientId, log, o.by) }
}

/**
 * Carry on with a run that stopped partway, from where it stopped (the same write keys). Also a churn
 * that left the DNS alone and has no site redirect yet, when its site can take one ("Redirect the site").
 */
export async function retryRun(o: { clientId: string; runId: string; by: string }): Promise<{ run: ChurnRunView }> {
  await clearStale(o.clientId)
  const row = await prisma.clientChurnLog.findFirst({ where: { id: o.runId, clientId: o.clientId }, select: ROW })
  if (!row) throw new HlInputError('That run isn’t on record for this client.')
  const siteLater = row.kind === 'churn' && row.status === 'dns_skipped' && !!row.domain && !churnUsedSite(row.log as ChurnLog) && !!(await siteRepoFor(o.clientId, row.domain))
  if (row.status !== 'failed' && !siteLater) throw new HlInputError(row.status === 'running' ? BUSY : 'Only a run that stopped partway can be tried again.')
  const churnRow = row.kind === 'unchurn' && row.undoesId ? await prisma.clientChurnLog.findUnique({ where: { id: row.undoesId }, select: ROW }) : null
  if (row.kind === 'unchurn' && (!churnRow || churnRow.status === 'undone')) throw new HlInputError('That churn was undone already.')
  let claimed = 0
  try {
    claimed = (
      await prisma.clientChurnLog.updateMany({
        where: { id: row.id, status: row.status, lock: null },
        data: { status: 'running', lock: 'running', leaseUntil: lease(), error: null, finishedAt: null },
      })
    ).count
  } catch (err) {
    if (!isUnique(err)) throw err
  }
  if (!claimed) throw new HlInputError(BUSY)
  const log = row.log as ChurnLog | UnchurnLog
  log.steps.push({ at: new Date().toISOString(), ok: true, what: siteLater ? `Site redirect added later by ${o.by}` : `${TRY_AGAIN}${o.by}` })
  console.log(`[churn] ${o.by} ${siteLater ? 'added the site redirect to churn' : 'tried'} ${row.kind} ${row.id}${siteLater ? '' : ' again'} (client ${o.clientId})`)
  if (row.kind === 'churn') return { run: await executeChurn(row.id, o.clientId, log as ChurnLog, o.by) }
  return { run: await executeUnchurn(row.id, o.clientId, log as UnchurnLog, { id: churnRow!.id, log: churnRow!.log as ChurnLog }, o.by) }
}

/**
 * Undo their churn from its log: the redirects come off, the records it removed go back as they
 * were, and the status returns to what it was. An un-churn that stopped partway carries on.
 */
export async function unchurnClient(o: { clientId: string; attemptId: string; by: string }): Promise<{ run: ChurnRunView }> {
  const same = await findAttempt(o.attemptId)
  if (same) return sameAttempt(same, o.clientId)
  await clearStale(o.clientId)
  const c = await loadClient(o.clientId)
  const runs = await runsOf(o.clientId)
  const churn = openChurn(runs)
  if (!churn) throw new HlInputError('Nothing to undo: there’s no churn on record for them, or it was undone already.')
  if (churn.status === 'running') throw new HlInputError(BUSY)
  const stoppedUn = runs.find((r) => r.kind === 'unchurn' && r.undoesId === churn.id && r.status === 'failed')
  if (stoppedUn) return retryRun({ clientId: o.clientId, runId: stoppedUn.id, by: o.by })

  const log = newUnchurnLog(churn.id, churn.domain)
  const row = await startRow({ clientId: o.clientId, kind: 'unchurn', attemptId: o.attemptId, by: o.by, domain: churn.domain, undoesId: churn.id, fromLifecycle: c.lifecycle, toLifecycle: null, log: json(log) })
  if ('run' in row) return row
  console.log(`[churn] ${o.by} un-churned "${c.name}" (${o.clientId})${churn.domain ? `, domain ${churn.domain}` : ''}`)
  return { run: await executeUnchurn(row.id, o.clientId, log, { id: churn.id, log: churn.log as ChurnLog }, o.by) }
}
