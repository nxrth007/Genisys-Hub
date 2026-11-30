import type { NextRequest } from 'next/server'
import { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { SeoInputError, archiveSite, restoreSite, runAction, startRun } from './actions'
import type { RunActionBody, SeoSettings } from './api-types'
import { runDomainGuardFor } from './domain-guard'
import { gscInspectUrl } from './gsc'
import { covers, lastGscHealth } from './gsc-health'
import { kickEngine } from './http'
import { describeSecret } from './secrets'
import { getSeoSettings, nextScheduledRun, updateSeoSettings } from './settings'
import { resolveRunRequest } from './site-fit'
import type { AuditResult, RunStatus } from './types'
import { runDetail, runSummary, siteDetail, siteRuns } from './views'

/**
 * The SEO control surface behind /api/external/v1/seo/*.
 *
 * Every call goes through withBotApi (owner-minted token, rate limit, audit
 * log). The work itself is the same functions the signed-in /api/seo routes
 * use — this file only shapes JSON and refuses anything that isn't a
 * SeoInputError.
 */

const RUN_SELECT = {
  id: true,
  siteId: true,
  kind: true,
  weekOf: true,
  trigger: true,
  status: true,
  stage: true,
  score: true,
  costUsd: true,
  error: true,
  prUrl: true,
  headline: true,
  findingCounts: true,
  draftCount: true,
  startedAt: true,
  finishedAt: true,
  createdAt: true,
  readOnly: true,
} satisfies Prisma.SeoRunSelect

export function pathId(pathname: string, marker: 'sites' | 'runs'): string {
  const parts = pathname.split('/').filter(Boolean)
  const i = parts.lastIndexOf(marker)
  const id = i >= 0 ? parts[i + 1] ?? '' : ''
  if (!id) throw new SeoInputError('Missing id.')
  return id
}

export async function readBody(req: NextRequest): Promise<Record<string, unknown>> {
  const raw = await req.text()
  if (!raw.trim()) return {}
  try {
    const v: unknown = JSON.parse(raw)
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new SeoInputError('JSON body must be an object.')
    return v as Record<string, unknown>
  } catch (err) {
    if (err instanceof SeoInputError) throw err
    throw new SeoInputError('Invalid JSON body.')
  }
}

function domainOf(url: string | null): string | null {
  if (!url) return null
  try {
    return new URL(url).host
  } catch {
    return null
  }
}

function actionsFor(status: string): string[] {
  switch (status as RunStatus) {
    case 'awaiting_review':
      return ['approve', 'reject', 'cancel']
    case 'awaiting_publish':
      return ['publish_now', 'cancel']
    case 'awaiting_ci':
    case 'queued':
    case 'running':
      return ['cancel']
    case 'failed':
      return ['retry', 'cancel']
    default:
      return []
  }
}

type RunListRow = Prisma.SeoRunGetPayload<{ select: typeof RUN_SELECT }>

function withActions(row: RunListRow) {
  const { readOnly, ...rest } = row
  return { ...runSummary(rest), readOnly, actions: actionsFor(row.status) }
}

async function gscBySite(): Promise<Map<string, { level: string; property: string | null; issueCount: number; summary: string | null; findings: { level: string; text: string }[] }>> {
  const health = await lastGscHealth().catch(() => null)
  const out = new Map<string, { level: string; property: string | null; issueCount: number; summary: string | null; findings: { level: string; text: string }[] }>()
  for (const s of health?.sites ?? []) {
    const issues = s.findings.filter((f) => f.level !== 'ok')
    out.set(s.siteId, {
      level: s.level,
      property: s.property,
      issueCount: issues.length,
      summary: issues[0]?.text ?? null,
      findings: issues,
    })
  }
  return out
}

/** GET /seo/sites */
export async function listSites(includeArchived: boolean) {
  const sites = await prisma.seoSite.findMany({
    where: includeArchived ? {} : { archivedAt: null },
    include: { client: { select: { name: true } } },
    orderBy: { name: 'asc' },
  })
  const [runs, gsc] = await Promise.all([
    Promise.all(
      sites.map((s) => prisma.seoRun.findFirst({ where: { siteId: s.id }, orderBy: { createdAt: 'desc' }, select: RUN_SELECT })),
    ),
    gscBySite(),
  ])
  return {
    sites: sites.map((s, i) => {
      const run = runs[i]
      const health = gsc.get(s.id) ?? null
      return {
        id: s.id,
        name: s.name,
        clientName: s.client?.name ?? null,
        domain: domainOf(s.liveUrl),
        liveUrl: s.liveUrl,
        repo: s.repoFullName,
        platform: s.platform,
        mode: s.mode,
        enabled: s.enabled,
        archived: s.archivedAt != null,
        foundationStatus: s.foundationStatus,
        lastScore: s.lastScore,
        lastRunAt: s.lastRunAt?.toISOString() ?? null,
        lastRun: run ? withActions(run) : null,
        gsc: health
          ? { level: health.level, property: health.property, issueCount: health.issueCount, summary: health.summary }
          : { level: 'unknown', property: s.gscProperty, issueCount: 0, summary: s.gscProperty ? null : 'No Search Console property yet.' },
      }
    }),
  }
}

/** GET /seo/sites/[id] */
export async function siteControlDetail(id: string) {
  const site = await siteDetail(id)
  if (!site) throw new SeoInputError('Site not found.', 404)
  const [runs, gsc, auditRow, row] = await Promise.all([
    siteRuns(id),
    gscBySite(),
    prisma.seoRun.findFirst({
      where: { siteId: id, NOT: { audit: { equals: Prisma.AnyNull } } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, score: true, createdAt: true, audit: true, readOnly: true },
    }),
    prisma.seoSite.findUnique({ where: { id }, select: { archivedAt: true } }),
  ])
  const audit = auditRow?.audit as unknown as AuditResult | null
  const health = gsc.get(id) ?? null
  const { indexNowKey: _indexNowKey, ...rest } = site
  void _indexNowKey
  return {
    site: { ...rest, domain: domainOf(site.liveUrl), archived: row?.archivedAt != null },
    runs: runs.map((r) => ({ ...r, actions: actionsFor(r.status) })),
    actions: runs.filter((r) => actionsFor(r.status).length).map((r) => ({ runId: r.id, kind: r.kind, status: r.status, actions: actionsFor(r.status) })),
    gsc: health ?? { level: 'unknown', property: site.gscProperty, issueCount: 0, summary: null, findings: [] },
    audit: audit
      ? {
          runId: auditRow!.id,
          score: auditRow!.score,
          readOnly: auditRow!.readOnly,
          at: auditRow!.createdAt.toISOString(),
          counts: audit.counts,
          findings: audit.findings.filter((f) => f.status !== 'pass').slice(0, 60),
        }
      : null,
  }
}

function effectOf(kind: 'weekly' | 'foundation', readOnly: boolean): string {
  if (readOnly) return 'Read-only audit. It crawls and scores the live site and does not open a pull request.'
  if (kind === 'foundation') return 'Foundation install. It opens a pull request on the client repo and removes template blog posts and title overrides that name another business, domain, or city.'
  return 'Weekly content run (posts and on-page fixes). It opens a pull request only when the foundation marker matches this site and the site is not in audit mode.'
}

/** POST /seo/sites/[id]/run */
export async function startControlRun(id: string, body: { kind?: unknown; dryRun?: unknown }) {
  const resolved = resolveRunRequest(body)
  if ('error' in resolved) throw new SeoInputError(resolved.error)
  const runId = await startRun(id, resolved.kind, { readOnly: resolved.readOnly, force: resolved.kind === 'foundation' })
  kickEngine()
  const run = await prisma.seoRun.findUniqueOrThrow({ where: { id: runId }, select: RUN_SELECT })
  return { run: withActions(run), effect: effectOf(resolved.kind, resolved.readOnly) }
}

/** POST /seo/sites/[id]/foundation */
export async function startFoundation(id: string) {
  return startControlRun(id, { kind: 'foundation' })
}

/** GET /seo/runs/[id] */
export async function controlRun(id: string) {
  const run = await runDetail(id)
  if (!run) throw new SeoInputError('Run not found.', 404)
  const row = await prisma.seoRun.findUnique({ where: { id }, select: { readOnly: true, status: true } })
  return { run: { ...run, readOnly: row?.readOnly === true }, actions: actionsFor(row?.status ?? run.status) }
}

const RUN_ACTIONS = new Set(['approve', 'reject', 'retry', 'cancel', 'publish_now'])

/** POST /seo/runs/[id]/action */
export async function actOnRun(id: string, body: Record<string, unknown>, actor: string) {
  const action = typeof body.action === 'string' ? body.action : ''
  if (!RUN_ACTIONS.has(action)) throw new SeoInputError('action must be approve, reject, retry, cancel, or publish_now.')
  const parsed: RunActionBody =
    action === 'reject'
      ? { action: 'reject', reason: typeof body.reason === 'string' ? body.reason : undefined }
      : { action: action as 'approve' | 'retry' | 'cancel' | 'publish_now' }
  await runAction(id, parsed, actor)
  if (action === 'approve' || action === 'retry' || action === 'publish_now') kickEngine()
  const run = await prisma.seoRun.findUniqueOrThrow({ where: { id }, select: RUN_SELECT })
  return { run: withActions(run) }
}

/** POST /seo/gsc/inspect */
export async function inspectUrls(body: Record<string, unknown>) {
  const siteId = typeof body.siteId === 'string' ? body.siteId.trim() : ''
  if (!siteId) throw new SeoInputError('siteId is required.')
  const urls = Array.isArray(body.urls) ? body.urls : null
  if (!urls || urls.length === 0) throw new SeoInputError('urls must be a non-empty list.')
  if (urls.length > 10) throw new SeoInputError('Inspect at most 10 URLs at a time.')
  const site = await prisma.seoSite.findUnique({ where: { id: siteId }, select: { id: true, archivedAt: true, gscProperty: true } })
  if (!site || site.archivedAt) throw new SeoInputError('Site not found.', 404)
  if (!site.gscProperty) throw new SeoInputError('This site has no Search Console property yet.')
  const property = site.gscProperty
  const results: unknown[] = []
  for (const raw of urls) {
    if (typeof raw !== 'string' || !/^https?:\/\//i.test(raw.trim())) {
      results.push({ url: typeof raw === 'string' ? raw : null, error: 'Not an http(s) URL.' })
      continue
    }
    const url = raw.trim()
    if (!covers(property, url)) {
      results.push({ url, error: `Not covered by ${property}.` })
      continue
    }
    try {
      const inspected = await gscInspectUrl(property, url)
      results.push({
        url: inspected.url,
        verdict: inspected.verdict,
        coverageState: inspected.coverageState,
        googleCanonical: inspected.googleCanonical,
        userCanonical: inspected.userCanonical,
        lastCrawlTime: inspected.lastCrawlTime,
      })
    } catch (err) {
      results.push({ url, error: err instanceof Error ? err.message : 'Inspection failed.' })
    }
  }
  return { siteId, property, results }
}

/** POST /seo/sites/[id]/domain-guard */
export async function runGuard(id: string) {
  const site = await prisma.seoSite.findUnique({ where: { id }, select: { id: true, archivedAt: true } })
  if (!site || site.archivedAt) throw new SeoInputError('Site not found.', 404)
  const state = await runDomainGuardFor(id)
  if (!state) throw new SeoInputError('That SEO site has no live URL to check.', 404)
  return { state }
}

/** GET /seo/settings — provider and schedule. Key material is never included. */
export async function readSettings() {
  const [settings, anthropic, mwapi] = await Promise.all([
    getSeoSettings(),
    describeSecret('anthropic'),
    describeSecret('mwapi'),
  ])
  return settingsView(settings, { anthropic: anthropic.present, mwapi: mwapi.present })
}

/** PATCH /seo/settings */
export async function patchSettings(body: Record<string, unknown>) {
  const patch: Partial<SeoSettings> = {}
  if ('enabled' in body) patch.enabled = body.enabled === true
  if ('weekday' in body) patch.weekday = numberField(body.weekday, 'weekday')
  if ('hour' in body) patch.hour = numberField(body.hour, 'hour')
  if ('timeZone' in body) {
    if (typeof body.timeZone !== 'string') throw new SeoInputError('timeZone must be a string.')
    patch.timeZone = body.timeZone
  }
  if ('provider' in body) {
    if (body.provider !== 'anthropic' && body.provider !== 'mwapi') throw new SeoInputError('provider must be anthropic or mwapi.')
    patch.provider = body.provider
  }
  if ('postsPerWeek' in body) patch.postsPerWeek = numberField(body.postsPerWeek, 'postsPerWeek')
  if ('rampTargetPosts' in body) patch.rampTargetPosts = numberField(body.rampTargetPosts, 'rampTargetPosts')
  if ('steadyPostsPerWeek' in body) patch.steadyPostsPerWeek = numberField(body.steadyPostsPerWeek, 'steadyPostsPerWeek')
  if ('maxCostPerRunUsd' in body) patch.maxCostPerRunUsd = numberField(body.maxCostPerRunUsd, 'maxCostPerRunUsd')
  if (!Object.keys(patch).length) throw new SeoInputError('Nothing to update.')
  const settings = await updateSeoSettings(patch)
  const [anthropic, mwapi] = await Promise.all([describeSecret('anthropic'), describeSecret('mwapi')])
  return settingsView(settings, { anthropic: anthropic.present, mwapi: mwapi.present })
}

function numberField(v: unknown, name: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new SeoInputError(`${name} must be a number.`)
  return v
}

function settingsView(settings: SeoSettings, keys: { anthropic: boolean; mwapi: boolean }) {
  return {
    provider: settings.provider,
    model: settings.model,
    schedule: {
      enabled: settings.enabled,
      weekday: settings.weekday,
      hour: settings.hour,
      timeZone: settings.timeZone,
      armedAt: settings.armedAt ?? null,
      nextRunAt: nextScheduledRun(settings, new Date()),
    },
    postsPerWeek: settings.postsPerWeek,
    rampTargetPosts: settings.rampTargetPosts,
    steadyPostsPerWeek: settings.steadyPostsPerWeek,
    maxCostPerRunUsd: settings.maxCostPerRunUsd,
    keys: { anthropic: keys.anthropic, mwapi: keys.mwapi },
  }
}

/** POST /seo/sites/[id]/archive — soft archive, or { restore: true } to bring it back. */
export async function archiveControlSite(id: string, body: Record<string, unknown>) {
  if (body.restore === true) {
    await restoreSite(id)
    return { id, archived: false }
  }
  await archiveSite(id)
  return { id, archived: true }
}
