/**
 * Response shapes for /api/seo/* — shared by the route handlers and the
 * /seo pages so the two cannot drift. Dates are ISO strings.
 */

import type {
  AuditResult,
  BusinessFacts,
  ChangeFile,
  ClaudeUsage,
  CrawlResult,
  Draft,
  FactChange,
  FactConflict,
  FactKey,
  FactSource,
  FoundationStatus,
  GscSummary,
  PsiResult,
  ResearchResult,
  RunKind,
  RunLogEntry,
  RunStage,
  RunStatus,
  SeoMode,
  SeoPlan,
  SitePlatform,
} from './types'

export type IntegrationState = { ok: boolean; detail: string }

export type SeoIntegrations = {
  /** Claude API key — required. */
  anthropic: IntegrationState & { source: 'vault' | 'env' | null }
  /** GitHub token for nxrth007 — required to commit. */
  github: IntegrationState & { login: string | null }
  /** Google API key for PageSpeed Insights — optional (keyless works, throttled). */
  pagespeed: IntegrationState
  /**
   * Search Console — optional, unlocks query data. Either a Google account
   * connected from Setup (the Hub then verifies and adds every site
   * itself) or a service account added to each property by hand.
   */
  searchConsole: IntegrationState & {
    serviceAccountEmail: string | null
    /** The Google account connected for Search Console. */
    account: string | null
    /** The Hub's Google Cloud project number, for the "switch these APIs on" links. */
    googleProject: string | null
    /** Each site's progress towards a Search Console property. */
    sites: GscSiteState[]
  }
  /**
   * Publishing in Lovable without a click — optional. Either the Hub's own
   * Lovable sign-in ("mcp", any plan) or a Business-plan API key ("api").
   */
  lovable: IntegrationState & {
    channel: 'api' | 'mcp' | null
    /** Who the Hub is signed in to Lovable as. */
    account: string | null
    /** The sign-in stopped working and needs redoing. */
    broken: string | null
    /** Permissions a reconnect would add (the sign-in predates a feature that needs them). */
    missingScopes: string[]
    /** Lovable refused the Hub's last publish because of the sign-in itself (it still reads); a reconnect is the fix. */
    publishRefused: { at: string; message: string; deploymentId: string } | null
  }
  /** Slack channel the weekly summary goes to. */
  slackChannel: string
}

export type SeoSettings = {
  /** Weekly schedule on/off. Manual runs work either way. */
  enabled: boolean
  /** 0 = Sunday … 6 = Saturday, in `timeZone`. */
  weekday: number
  /** 0–23, in `timeZone`. */
  hour: number
  timeZone: string
  /** Which Claude surface serves the engine: the first-party API (hosted web tools + enforced schemas) or MWAPI (model only, retrieval done in-process). */
  provider: 'anthropic' | 'mwapi'
  model: string
  /** New posts per site per week while a site builds its base (0–8). The engine writes fewer when the business's facts can't support more. */
  postsPerWeek: number
  /** A site builds its base until it has this many posts (raised to 3 per service, up to 15, for sites with more services). */
  rampTargetPosts: number
  /** New posts per week once the base is built — only where Search Console or the research shows a gap. */
  steadyPostsPerWeek: number
  /** A run stops calling Claude once it has spent this much. */
  maxCostPerRunUsd: number
  /** When the schedule was last turned on or moved; a slot that began before this doesn't fire. */
  armedAt?: string
}

export type SeoRunSummary = {
  id: string
  siteId: string
  kind: RunKind
  weekOf: string
  trigger: 'schedule' | 'manual'
  status: RunStatus
  stage: RunStage
  score: number | null
  costUsd: number
  error: string | null
  prUrl: string | null
  headline: string | null
  counts: AuditResult['counts'] | null
  drafts: number
  startedAt: string | null
  finishedAt: string | null
  createdAt: string
  /**
   * Merged, and the Hub is publishing it in Lovable itself (Lovable is
   * connected and it hasn't handed the run back) — nothing for a person to do.
   */
  hubPublishing: boolean
}

/** What the client told us on the onboarding form, and how it reached the business facts. */
export type SeoClientFacts = {
  /** The newest onboarding submission, as the client answered it. */
  intake: { id: string; submittedAt: string; answers: { label: string; value: string }[] } | null
  /** Who set each fact; a field with no entry was read automatically from the site and form. */
  sources: Partial<Record<FactKey, { source: FactSource; at: string; by: string | null }>>
  changes: FactChange[]
  conflicts: FactConflict[]
  /** Facts that help most in Google and AI answers and that we don't have yet. */
  gaps: { key: string; label: string; why: string; ask: string }[]
  /** A ready-to-send message asking the client for the gaps. */
  request: string
  /** The newest submission has been folded into the facts. */
  synced: boolean
}

export type GscSiteState = {
  siteId: string
  name: string
  status: 'connected' | 'working' | 'needs_person' | 'waiting'
  detail: string
  property: string | null
}

export type ReadinessStep = {
  id: 'repo' | 'facts' | 'foundation' | 'ci' | 'reviewed' | 'publish' | 'gsc' | 'schedule' | 'mode'
  label: string
  ok: boolean
  /** Required for Autopilot to be able to ship on its own. */
  required: boolean
  detail: string
}

export type SiteReadiness = {
  /** Every required step is done — Autopilot can run hands-off. */
  ready: boolean
  steps: ReadinessStep[]
}

export type SeoSiteSummary = {
  id: string
  name: string
  clientId: string | null
  clientName: string | null
  liveUrl: string | null
  repoFullName: string | null
  platform: SitePlatform
  mode: SeoMode
  enabled: boolean
  foundationStatus: FoundationStatus
  /** false = the foundation merged on GitHub but its run hasn't seen it live yet (Lovable hasn't pulled or published); null = no foundation run to go by. */
  foundationLive: boolean | null
  lastScore: number | null
  /** Score from the run before the latest scored one, for the week-over-week delta. */
  previousScore: number | null
  lastRunAt: string | null
  latestRun: SeoRunSummary | null
  posts: { total: number; live: number }
}

export type SeoOverviewResponse = {
  integrations: SeoIntegrations
  settings: SeoSettings
  /** Next scheduled weekly run, or null when the schedule is off. */
  nextRunAt: string | null
  sites: SeoSiteSummary[]
  /** Active clients that don't have an SEO site yet, for the "Add site" picker. */
  clients: { id: string; name: string; siteUrl: string | null }[]
  spend: { last30DaysUsd: number; runsLast30Days: number }
}

export type SeoSiteDetail = SeoSiteSummary & {
  /** What stands between this site and hands-off weekly publishing. */
  readiness: SiteReadiness
  client: SeoClientFacts
  defaultBranch: string | null
  facts: BusinessFacts | null
  gscProperty: string | null
  /** This site's posts per weekly run; null = the global setting. */
  postsPerWeek: number | null
  /** The next weekly run only; null = no one-off. */
  postsNextRun: number | null
  /** The global posts-per-week setting, which applies when postsPerWeek is null. */
  globalPostsPerWeek: number
  /** Where the site stands on ramp-then-taper (src/lib/seo/cadence.ts); null before its first run. */
  cadence: { phase: 'ramp' | 'steady' | 'site' | 'one_off'; postsAllowed: number; have: number; target: number; summary: string } | null
  lovableProjectId: string | null
  indexNowKey: string | null
  foundationPrUrl: string | null
  createdAt: string
}

export type SeoPostView = {
  id: string
  slug: string
  title: string
  primaryKeyword: string
  status: 'draft' | 'committed' | 'live' | 'rejected'
  url: string | null
  runId: string | null
  createdAt: string
}

export type SeoSiteDetailResponse = {
  site: SeoSiteDetail
  runs: SeoRunSummary[]
  posts: SeoPostView[]
}

/** Crawl as stored on the run — pages trimmed to what the UI shows. */
export type CrawlView = Omit<CrawlResult, 'pages'> & {
  pages: {
    url: string
    status: number
    title: string | null
    description: string | null
    h1: string | null
    wordCount: number
    ms: number
    jsonLdTypes: string[]
  }[]
}

/** Summary fields plus the full payload; `drafts` is the drafts themselves here, not a count. */
export type SeoRunDetail = Omit<SeoRunSummary, 'drafts'> & {
  siteName: string
  repoFullName: string | null
  branch: string | null
  commitSha: string | null
  prNumber: number | null
  ciStatus: string | null
  mergedAt: string | null
  publishedAt: string | null
  audit: AuditResult | null
  crawl: CrawlView | null
  psi: PsiResult | null
  gsc: GscSummary | null
  research: ResearchResult | null
  plan: SeoPlan | null
  drafts: Draft[]
  changes: ChangeFile[]
  usage: ClaudeUsage | null
  log: RunLogEntry[]
  reviewedBy: string | null
  /** How this merge reaches the live site; null before the merge. */
  publishing: RunPublishing | null
}

export type RunPublishing = {
  /** How the Hub publishes in Lovable; null = someone clicks Publish there. */
  channel: 'api' | 'mcp' | null
  /** Times the Hub has asked Lovable to publish this merge. */
  attempts: number
  lastRequestedAt: string | null
  /** The Hub stopped and handed it back; the reason is the run's `error`. */
  gaveUp: boolean
  /** The pages the engine is waiting to see live. */
  waitingFor: string[]
  /** Where Lovable says it served the site, when that's known. */
  servedUrl: string | null
}

export type SeoRunDetailResponse = { run: SeoRunDetail }

// ---------------------------------------------------------------------------
// Request bodies
// ---------------------------------------------------------------------------

export type CreateSiteBody = {
  clientId: string | null
  name: string
  liveUrl: string | null
  repoFullName: string | null
  mode: SeoMode
}

export type UpdateSiteBody = Partial<{
  name: string
  liveUrl: string | null
  repoFullName: string | null
  mode: SeoMode
  enabled: boolean
  facts: BusinessFacts
  gscProperty: string | null
  postsPerWeek: number | null
  postsNextRun: number | null
  lovableProjectId: string | null
}>

/** POST /api/seo/runs/[id] — the reviewer's actions on a run. */
export type RunActionBody =
  | { action: 'approve' }
  | { action: 'reject'; reason?: string }
  | { action: 'mark_published' }
  | { action: 'publish_now' }
  | { action: 'cancel' }
  | { action: 'retry' }
