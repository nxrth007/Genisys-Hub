import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { LIVE_STATUSES, notTheLiveSite, siteProject } from '@/lib/hl/site-project'
import { logSiteRequest } from '@/lib/hl/site-request'
import { ClaudeSession, FatalClaudeError } from '@/lib/seo/claude'
import { compareCommits, getBranchHead } from '@/lib/seo/github'
import { lovableMcpAgentState, lovableMcpDeploy, lovableMcpSend } from '@/lib/seo/lovable-mcp'
import { linkSecret } from '@/lib/tracker/token'
import { readHistory, type Attachment, type ChangeKind, type TicketStatus, isStatus, KINDS } from './plan'
import {
  afterAgent,
  busyWith,
  CHECK_EVERY_MS,
  checkInstruction,
  DRAFT_SCHEMA,
  DRAFT_SYSTEM,
  draftTask,
  githubVerdict,
  implementBlock,
  lastSend,
  LINKABLE_MIME,
  readImplement,
  signFileLink,
  type GithubCheck,
  type ImplementState,
  type Send,
} from './implement-plan'
import { ticketView, type TicketView } from './board'

/**
 * Sites → Changes Board, Phase 2: Implement (./implement-plan.ts has the rules and the why).
 * Claude writes the instruction, a person sends it to the client's Lovable project, the scheduler
 * follows Lovable and checks GitHub, and a person publishes. Every Lovable send and publish is
 * written on the client's Website build log (or the Hub's console for a site from before Forge),
 * as the live-site edit route does.
 */

const MODEL = 'claude-opus-5-5'
/** One instruction is a few cents; the cap only stops a runaway. */
const DRAFT_BUDGET_USD = 0.5
const HUB = () => (process.env.AUTH_URL || 'https://genisys-hub.onrender.com').replace(/\/$/, '')

export type ImplementResult = { ok: true; ticket: TicketView } | { ok: false; status: number; error: string }
const fail = (status: number, error: string): ImplementResult => ({ ok: false, status, error })
const words = (err: unknown) => (err instanceof Error ? err.message : String(err))

async function load(id: string) {
  const t = await prisma.siteChangeTicket.findUnique({
    where: { id },
    include: { client: { select: { id: true, name: true, siteUrl: true, seoSite: { select: { repoFullName: true, defaultBranch: true } } } } },
  })
  if (!t) return null
  return {
    ...t,
    status: (isStatus(t.status) ? t.status : 'new') as TicketStatus,
    kind: ((KINDS as readonly string[]).includes(t.kind ?? '') ? t.kind : null) as ChangeKind | null,
    state: readImplement(t.implement),
  }
}
type Loaded = NonNullable<Awaited<ReturnType<typeof load>>>

/**
 * Write the ticket's implement record (and maybe its status), only while it's still in `from`: the
 * scheduler and a person pressing a button can't both move it. False when someone got there first.
 */
async function save(t: Loaded, o: { from?: TicketStatus[]; status?: TicketStatus; state: ImplementState; history?: { by: string; what: string }[] }): Promise<boolean> {
  const at = new Date().toISOString()
  const history = o.history?.length ? [...readHistory(t.history), ...o.history.map((h) => ({ at, ...h }))].slice(-50) : undefined
  const moved = await prisma.siteChangeTicket.updateMany({
    where: { id: t.id, status: { in: o.from ?? [t.status] } },
    data: {
      ...(o.status ? { status: o.status, parkReason: null } : {}),
      implement: o.state as unknown as Prisma.InputJsonValue,
      ...(history ? { history: history as unknown as Prisma.InputJsonValue } : {}),
    },
  })
  return moved.count > 0
}

const problem = (what: string) => ({ at: new Date().toISOString(), what })

// ---------------------------------------------------------------------------
// 1. Claude writes the instruction
// ---------------------------------------------------------------------------

/** The ticket's pictures as links Lovable can download: texted photos as they are, emailed ones through a signed Hub link. */
function imagesFor(t: Loaded): { images: { name: string; url: string }[]; otherFiles: string[] } {
  const raw = Array.isArray(t.attachments) ? (t.attachments as unknown as Attachment[]) : []
  const secret = linkSecret()
  const images: { name: string; url: string }[] = []
  const otherFiles: string[] = []
  raw.forEach((a, n) => {
    if (!a || typeof a.name !== 'string') return
    if (a.url && /^https:\/\//i.test(a.url)) images.push({ name: a.name, url: a.url })
    else if (a.gmail && secret && LINKABLE_MIME.test(a.mime)) images.push({ name: a.name, url: signFileLink(HUB(), t.id, n, Date.now(), secret) })
    else otherFiles.push(a.name)
  })
  return { images, otherFiles }
}

export async function draftForLovable(id: string, by: string): Promise<ImplementResult> {
  const t = await load(id)
  if (!t) return fail(404, 'Ticket not found')
  const blocked = implementBlock(t)
  if (blocked) return fail(409, blocked)
  const { images, otherFiles } = imagesFor(t)
  let answer
  let costUsd: number | null = null
  try {
    const session = await ClaudeSession.open({ model: MODEL, budgetUsd: DRAFT_BUDGET_USD })
    answer = await session.structured({
      label: `site change #${t.number} for Lovable`,
      system: DRAFT_SYSTEM,
      context: `The agency is Lead Genisys. It builds and runs this client's website in Lovable.`,
      task: draftTask({
        clientName: t.client?.name ?? 'the client',
        siteUrl: t.client?.siteUrl ?? null,
        summary: t.summary,
        details: t.details,
        page: t.page,
        kind: t.kind,
        quote: t.quote,
        original: t.original,
        caution: t.caution,
        images,
        otherFiles,
      }),
      schema: DRAFT_SCHEMA,
      effort: 'low',
      maxTokens: 4000,
    })
    costUsd = session.spentUsd
  } catch (err) {
    return fail(err instanceof FatalClaudeError ? 503 : 502, `Claude couldn’t write it: ${words(err)}`)
  }
  const state: ImplementState = {
    ...t.state,
    draft: { text: answer.instruction.trim(), questions: answer.questions.map((q) => q.trim()).filter(Boolean), at: new Date().toISOString(), by, costUsd },
    problem: null,
  }
  if (!(await save(t, { state, history: [{ by, what: `Claude wrote it for Lovable${costUsd != null ? ` ($${costUsd.toFixed(2)})` : ''}` }] }))) {
    return fail(409, 'Someone else just changed this ticket. Refresh and try again.')
  }
  return { ok: true, ticket: await ticketView(id) }
}

// ---------------------------------------------------------------------------
// 2. Send it to Lovable
// ---------------------------------------------------------------------------

/** The client's Lovable project, when it's their live site's own and may take an edit; else why not. */
async function liveProject(clientId: string): Promise<{ projectId: string; buildId: string | null } | { error: string }> {
  const site = await siteProject(clientId)
  if (!site) return { error: 'The Hub doesn’t know their Lovable project: no Forge build, and no SEO seat with one.' }
  if (site.build && !LIVE_STATUSES.includes(site.build.status)) return { error: 'Their site isn’t live yet: Forge’s build finishes it, and asks before publishing.' }
  if (!site.build) {
    const why = await notTheLiveSite(clientId, site.projectId)
    if (why) return { error: why }
  }
  return { projectId: site.projectId, buildId: site.build?.id ?? null }
}

async function buildLog(buildId: string | null, clientId: string, projectId: string, line: string) {
  if (buildId) await logSiteRequest(buildId, line).catch((err) => console.error('[site changes] build log failed:', err))
  else console.log(`[hl-site] client ${clientId}, Lovable project ${projectId}: ${line}`)
}

export async function sendToLovable(id: string, body: Record<string, unknown>, by: string): Promise<ImplementResult> {
  const checked = checkInstruction(body.instruction)
  if (!checked.ok) return fail(400, checked.error)
  const t = await load(id)
  if (!t) return fail(404, 'Ticket not found')
  const blocked = implementBlock(t)
  if (blocked) return fail(409, blocked)
  const clientId = t.clientId!
  const others = await prisma.siteChangeTicket.findMany({ where: { clientId, id: { not: id }, status: 'working' }, select: { number: true, status: true } })
  const busy = busyWith(others)
  if (busy) return fail(409, busy)

  let project
  try {
    project = await liveProject(clientId)
  } catch (err) {
    return fail(502, `Couldn’t check their Lovable project: ${words(err)}`)
  }
  if ('error' in project) return fail(409, project.error)

  // Where the site's code is before the edit, so GitHub can show what Lovable really changed.
  const repo = t.client?.seoSite?.repoFullName?.trim() || null
  const branch = t.client?.seoSite?.defaultBranch?.trim() || 'main'
  let baseSha: string | null = null
  if (repo) baseSha = await getBranchHead(repo, branch).then((h) => h.sha).catch(() => null)

  let sent
  try {
    sent = await lovableMcpSend(project.projectId, checked.text)
  } catch (err) {
    await save(t, { state: { ...t.state, problem: problem(`Lovable didn’t take it: ${words(err)}`) } }).catch(() => undefined)
    return fail(502, `Lovable didn’t take it: ${words(err)}`)
  }
  await buildLog(project.buildId, clientId, project.projectId, `${by} sent Lovable change #${t.number} from the Changes Board (message ${sent.messageId}): ${checked.text.length > 200 ? `${checked.text.slice(0, 200)}…` : checked.text}`)

  const at = new Date().toISOString()
  const send: Send = { messageId: sent.messageId, threadId: sent.threadId, projectId: project.projectId, text: checked.text, at, by, repo, branch: repo ? branch : null, baseSha }
  const state: ImplementState = {
    ...t.state,
    sends: [...(t.state.sends ?? []), send].slice(-10),
    lovable: { state: 'working', note: null, credits: null, previewUrl: null, checkedAt: at, doneAt: null },
    github: undefined,
    published: undefined,
    problem: null,
  }
  // Lovable has it now, so the record is written whatever happened to the ticket meanwhile.
  await prisma.siteChangeTicket.update({
    where: { id },
    data: {
      status: 'working',
      parkReason: null,
      implement: state as unknown as Prisma.InputJsonValue,
      history: [...readHistory(t.history), { at, by, what: (t.state.sends?.length ? 'sent Lovable a fix' : 'sent to Lovable') }].slice(-50) as unknown as Prisma.InputJsonValue,
    },
  })
  return { ok: true, ticket: await ticketView(id) }
}

// ---------------------------------------------------------------------------
// Following Lovable, and the GitHub check
// ---------------------------------------------------------------------------

async function githubCheck(send: Send, doneAt: number): Promise<GithubCheck> {
  const now = Date.now()
  let head: string | null = null
  let files: string[] | null = null
  let error: string | null = null
  if (send.repo && send.baseSha) {
    try {
      head = (await getBranchHead(send.repo, send.branch || 'main')).sha
      files = head === send.baseSha ? [] : (await compareCommits(send.repo, send.baseSha, head)).files
    } catch (err) {
      error = `GitHub couldn’t be read (${words(err)}).`
    }
  }
  return { ...githubVerdict({ repo: send.repo, base: send.baseSha, head, files, error, doneAt, now }), checkedAt: new Date(now).toISOString() }
}

/** Ask Lovable where it is with a working ticket, or look at GitHub again for one whose commit hadn't arrived. */
export async function checkTicket(id: string, by = 'Hub'): Promise<ImplementResult> {
  const t = await load(id)
  if (!t) return fail(404, 'Ticket not found')
  const send = lastSend(t.state)
  if (!send) return fail(409, 'It hasn’t been sent to Lovable.')
  const now = Date.now()

  if (t.status === 'review') {
    if (t.state.github?.status !== 'pending') return { ok: true, ticket: await ticketView(id) }
    const doneAt = Date.parse(t.state.lovable?.doneAt ?? send.at)
    await save(t, { state: { ...t.state, github: await githubCheck(send, doneAt) } })
    return { ok: true, ticket: await ticketView(id) }
  }
  if (t.status !== 'working') return { ok: true, ticket: await ticketView(id) }

  let agent
  try {
    agent = await lovableMcpAgentState(send.projectId, send.messageId, send.threadId)
  } catch (err) {
    await save(t, { state: { ...t.state, problem: problem(`Couldn’t ask Lovable: ${words(err)}`) } })
    return fail(502, `Couldn’t ask Lovable: ${words(err)}`)
  }
  const next = afterAgent(agent, Date.parse(send.at), now)
  const at = new Date(now).toISOString()
  const state: ImplementState = {
    ...t.state,
    lovable: { state: agent.state, note: agent.note, credits: agent.credits, previewUrl: agent.previewUrl, checkedAt: at, doneAt: agent.state === 'done' ? at : null },
    problem: next.problem ? problem(next.problem) : null,
  }
  if (next.status === 'review') state.github = await githubCheck(send, now)
  await save(t, { from: ['working'], status: next.status === 'working' ? undefined : next.status, state, history: next.history ? [{ by, what: next.history }] : [] })
  return { ok: true, ticket: await ticketView(id) }
}

// ---------------------------------------------------------------------------
// 3. Publish
// ---------------------------------------------------------------------------

export async function publishTicket(id: string, by: string): Promise<ImplementResult> {
  const t = await load(id)
  if (!t) return fail(404, 'Ticket not found')
  if (t.status !== 'review') return fail(409, 'Only a change Lovable has finished can be published from here.')
  const send = lastSend(t.state)
  if (!send || !t.clientId) return fail(409, 'It hasn’t been sent to Lovable.')
  let project
  try {
    project = await liveProject(t.clientId)
  } catch (err) {
    return fail(502, `Couldn’t check their Lovable project: ${words(err)}`)
  }
  if ('error' in project) return fail(409, project.error)
  if (project.projectId !== send.projectId) return fail(409, 'Their Lovable project changed since this was sent: open it in Lovable and publish there if it’s right.')

  let dep
  try {
    dep = await lovableMcpDeploy(project.projectId)
  } catch (err) {
    await buildLog(project.buildId, t.clientId, project.projectId, `${by} asked Lovable to publish (change #${t.number}); it didn’t: ${words(err)}`)
    await save(t, { state: { ...t.state, problem: problem(`Lovable didn’t publish: ${words(err)}`) } })
    return fail(502, `Lovable didn’t publish: ${words(err)}`)
  }
  await buildLog(
    project.buildId,
    t.clientId,
    project.projectId,
    `${by} published change #${t.number} from the Changes Board${dep.deploymentId ? `, deployment ${dep.deploymentId}` : ''}${dep.status === 'running' ? ', still building' : ''}.`,
  )
  const at = new Date().toISOString()
  const published = { at, by, deploymentId: dep.deploymentId, status: dep.status }
  const how = dep.status === 'completed' ? 'published it' : 'published it (Lovable was still building)'
  await save(t, { from: ['review'], status: 'done', state: { ...t.state, published, problem: null }, history: [{ by, what: how }] })

  // A publish sends Lovable's latest version live: other changes for this site waiting in Check it went live with it.
  const along = await prisma.siteChangeTicket.findMany({ where: { clientId: t.clientId, status: 'review', id: { not: id } }, select: { id: true } })
  for (const o of along) {
    const ot = await load(o.id)
    if (!ot || lastSend(ot.state)?.projectId !== project.projectId) continue
    await save(ot, { from: ['review'], status: 'done', state: { ...ot.state, published }, history: [{ by, what: `went live with #${t.number}’s publish` }] })
  }
  return { ok: true, ticket: await ticketView(id) }
}

// ---------------------------------------------------------------------------
// The scheduler's sweep
// ---------------------------------------------------------------------------

let sweeping = false

/** Every working ticket asked about at most every 45 seconds, and GitHub looked at again for finished ones whose commit was late. Live Hub only. */
export async function maybeSweepImplements(now = Date.now()): Promise<number> {
  if (process.env.NODE_ENV !== 'production' || sweeping) return 0
  sweeping = true
  try {
    const rows = await prisma.siteChangeTicket.findMany({
      where: { OR: [{ status: 'working' }, { status: 'review', updatedAt: { gte: new Date(now - 86_400_000) } }] },
      select: { id: true, status: true, implement: true },
      take: 50,
    })
    let moved = 0
    for (const r of rows) {
      const s = readImplement(r.implement)
      if (r.status === 'review' && s.github?.status !== 'pending') continue
      const last = r.status === 'review' ? s.github?.checkedAt : s.lovable?.checkedAt
      if (last && now - Date.parse(last) < CHECK_EVERY_MS) continue
      const res = await checkTicket(r.id).catch((err) => {
        console.error(`[site changes] checking ${r.id} failed:`, err)
        return null
      })
      if (res?.ok && res.ticket.status !== r.status) moved++
    }
    return moved
  } finally {
    sweeping = false
  }
}
