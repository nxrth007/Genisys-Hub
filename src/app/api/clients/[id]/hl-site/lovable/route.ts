import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { DEFAULT_TEMPLATE_PROJECT } from '@/lib/hl/site-plan'
import { logSiteRequest } from '@/lib/hl/site-request'
import { liveCode } from '@/lib/hl/widget-swap'
import { type CodeHit, findInFiles } from '@/lib/hl/widget-swap-plan'
import { LovableMcpError, lovableMcpAgentState, lovableMcpCall, lovableMcpDeploy, lovableMcpGrep, lovableMcpReadFiles, lovableMcpSend, lovableProjectPublic, lovableRestGet, lovableRestPublish } from '@/lib/seo/lovable-mcp'

/**
 * GET /api/clients/:id/hl-site/lovable — admin only, read-only: what Lovable
 * itself reports for this client's website build, as Lovable sends it. The
 * one-shot message's state (get_message, no wait) and the project's latest
 * messages. Nothing is sent, answered or changed in Lovable.
 *
 * For working out a build Forge can't read (Cnc transportation, 2026-11-14:
 * Lovable's editor showed "Waiting for answers" while Forge still saw it as
 * building).
 *
 * ?message=<id>[&thread=<id>] — instead, where Lovable's agent is with that
 * message (one sent with POST send): working, done (with its summary and the
 * credits it used), waiting for a person, stopped or error.
 * ?find=<text> — instead, every line of the site's code holding the text (any
 * case), blog posts included: Lovable's code search, or the project's files
 * read one by one where the Hub's account has no code search.
 * ?status[&deployment=<id>] — instead, why a publish did or didn't land: the
 * project as Lovable's REST API reports it (latest_commit_sha is what it has
 * pulled from GitHub), get_project, the last edits, and with a deployment id
 * (POST deploy returns it) that deployment's status and error. Read-only.
 * (Batch 1 of the client SEO work, 2026-12-05: four publishes answered
 * "pending" and the sites never changed.)
 *
 * POST { action: 'send', message } — admin only: send the project's agent an
 * edit to a site that's already live, in plain words, without waiting (Clinton
 * Cook Services, 2026-12-01: "LLC" off the site, so his toll-free number could
 * be filed as a sole proprietor under his own name). Costs Lovable credits.
 * Nothing goes live until POST deploy.
 *
 * POST { action: 'deploy' } — admin only: publish the project's latest version
 * to its live site, domain included: the same as Publish → Update in Lovable.
 * Only for a site that's already live; a first publish is Forge's question
 * (POST /api/clients/:id/hl-site { action: 'publish' }).
 * { action: 'deploy', via: 'rest' } publishes through Lovable's REST API
 * (POST /projects/{id}/publish) instead of the MCP server's deploy_project,
 * and answers the deployment id to follow with ?status&deployment=. Client
 * SEO work, 2026-12-05: every deploy_project since about Dec 4 answered
 * "pending" and never went live, while Publish → Update in the editor did.
 *
 * Both POSTs are written on the build's log.
 *
 * A site from before Forge (Apexcoat Painting and Immaculate Enterprise, 2026-12-02: "LLC" off for the same
 * reason) has no build: its project is the one its SEO seat names. Everything above works on it too, but an
 * edit or a publish first checks it's the live site's own project, as the widget swap does: not Forge's
 * template (every new site is copied from it), published, and what the client's site link shows. Those two
 * are written on the Hub's log instead.
 */
export const dynamic = 'force-dynamic'
// ?find without Lovable's code search reads the project's files one by one: a minute or two.
export const maxDuration = 300

/** Forge's statuses for a site that's live. */
const LIVE = ['published', 'connected']

/** For ?find without code search: the project's own text, blog posts included, but not installed packages, lockfiles or shadcn's ui kit. */
const searchable = (path: string) =>
  !/(^|\/)(node_modules|dist|build|\.git)\//.test(path) && !/(^|\/)src\/components\/ui\//.test(path) && !/(^|\/)(package-lock\.json|bun\.lockb?|yarn\.lock|pnpm-lock\.yaml)$/i.test(path)

const failed = (err: unknown) => NextResponse.json({ ok: false, reason: err instanceof Error ? err.message : String(err) }, { status: 502 })

/** Every line holding `find`: Lovable's code search where the Hub's account has it, else the project's files read one by one. */
async function searchCode(projectId: string, find: string): Promise<{ hits: CodeHit[]; how: string; truncated: boolean }> {
  try {
    const g = await lovableMcpGrep(projectId, find, 500)
    return { hits: g.hits, how: 'Lovable’s code search', truncated: g.truncated }
  } catch (err) {
    if (!(err instanceof LovableMcpError && /not enabled/i.test(err.message))) throw err
  }
  const read = await lovableMcpReadFiles(projectId, searchable, 200)
  const more = read.wanted > read.files.length
  return { hits: findInFiles(read.files, find), how: `the project’s ${read.files.length} files${more ? ` (the first ${read.files.length} of ${read.wanted})` : ''}`, truncated: more }
}

type Build = { id: string; status: string; messageId: string | null; threadId: string | null }

/** The client's Lovable project: Forge's build of their site, else the one their SEO seat names (a site from before Forge). */
async function siteProject(clientId: string): Promise<{ projectId: string; build: Build | null } | null> {
  const c = await prisma.client.findUnique({
    where: { id: clientId },
    select: { hlSiteRequest: { select: { id: true, status: true, projectId: true, messageId: true, threadId: true } }, seoSite: { select: { lovableProjectId: true } } },
  })
  const r = c?.hlSiteRequest
  if (r?.projectId) return { projectId: r.projectId, build: { id: r.id, status: r.status, messageId: r.messageId, threadId: r.threadId } }
  const seo = c?.seoSite?.lovableProjectId?.trim()
  return seo ? { projectId: seo, build: null } : null
}

/** Why a project from an SEO seat can't take an edit or a publish (the widget swap's checks), or null when it's the live site's own. */
async function notTheLiveSite(clientId: string, projectId: string): Promise<string | null> {
  const template = process.env.HL_SITE_TEMPLATE_PROJECT?.trim() || DEFAULT_TEMPLATE_PROJECT
  if (projectId === template || projectId === DEFAULT_TEMPLATE_PROJECT) return 'Their Lovable project is Forge’s template (every new site is copied from it): edit it by hand in Lovable if wanted.'
  const c = await prisma.client.findUnique({ where: { id: clientId }, select: { siteUrl: true } })
  const siteUrl = c?.siteUrl?.trim() ?? ''
  if (!/^https?:\/\/\S+$/i.test(siteUrl)) return 'No site link in Clients: add it there first.'
  const pub = await lovableProjectPublic(projectId)
  if (pub.isPublished === false) return `Their Lovable project isn’t published, so it isn’t what ${siteUrl} shows.`
  const live = await liveCode(siteUrl)
  if (!live) return `${siteUrl} didn’t load.`
  const publicId = pub.publicId?.toLowerCase() ?? null
  if (publicId && live.lovableId && live.lovableId !== publicId) return `${siteUrl} shows another Lovable project (${live.lovableId}) than the one the Hub has for them (${publicId}). Nothing was changed.`
  return null
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin()
  if (denied) return denied
  const { id } = await params
  const site = await siteProject(id)
  if (!site) return NextResponse.json({ error: 'No Lovable copy for this client yet.' }, { status: 404 })
  const projectId = site.projectId
  const r = site.build ?? { status: null, messageId: null, threadId: null }
  const q = new URL(req.url).searchParams
  const messageId = q.get('message')?.trim()
  if (messageId) {
    try {
      return NextResponse.json({ projectId, messageId, ...(await lovableMcpAgentState(projectId, messageId, q.get('thread')?.trim() || null)) })
    } catch (err) {
      return failed(err)
    }
  }
  const find = q.get('find')?.trim()
  if (find !== undefined) {
    if (find.length < 2 || find.length > 500 || /[\r\n]/.test(find)) return NextResponse.json({ error: 'find is 2 to 500 characters on one line.' }, { status: 400 })
    try {
      return NextResponse.json({ projectId, find, ...(await searchCode(projectId, find)) })
    } catch (err) {
      return failed(err)
    }
  }
  const read = async (tool: string, args: Record<string, unknown>) => {
    try {
      const res = await lovableMcpCall(tool, args, 60_000)
      return { structured: res.structured, text: res.text.slice(0, 20_000) }
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err) }
    }
  }
  if (q.has('status')) {
    const deployment = q.get('deployment')?.trim() || undefined
    const rest = async (dep?: string) => {
      try {
        return await lovableRestGet(projectId, dep)
      } catch (err) {
        return { error: err instanceof Error ? err.message : String(err) }
      }
    }
    const [project, dep, details, edits] = await Promise.all([
      rest(),
      deployment ? rest(deployment) : Promise.resolve(null),
      read('get_project', { project_id: projectId }),
      read('list_edits', { project_id: projectId, limit: 5 }),
    ])
    return NextResponse.json({ projectId, project, deployment: dep, details, edits })
  }
  const [message, recent] = await Promise.all([
    r.messageId
      ? read('get_message', { project_id: projectId, message_id: r.messageId, ...(r.threadId ? { thread_id: r.threadId } : {}), wait_seconds: 0 })
      : Promise.resolve(null),
    read('list_messages', { project_id: projectId, limit: 5 }),
  ])
  // Each other person-side message's own state: one paused on a question holds Forge's one-shot in the queue.
  const list = 'structured' in recent && recent.structured ? ((recent.structured.messages ?? recent.structured.data) as unknown) : null
  const others = (Array.isArray(list) ? list : [])
    .map((m) => (m && typeof m === 'object' ? (m as Record<string, unknown>) : null))
    .filter((m): m is Record<string, unknown> => !!m && m.role === 'user' && typeof m.message_id === 'string' && m.message_id !== r.messageId)
    .slice(0, 3)
  const earlier = await Promise.all(
    others.map(async (m) => ({ id: m.message_id, state: await read('get_message', { project_id: projectId, message_id: m.message_id, ...(r.threadId ? { thread_id: r.threadId } : {}), wait_seconds: 0 }) })),
  )
  return NextResponse.json({ status: r.status, projectId, messageId: r.messageId, threadId: r.threadId, message, recent, earlier })
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin()
  if (denied) return denied
  const { id } = await params
  const body = (await req.json().catch(() => null)) as { action?: unknown; message?: unknown; via?: unknown } | null
  if (body?.action !== 'send' && body?.action !== 'deploy') return NextResponse.json({ error: 'send { "action": "send", "message": "…" } or { "action": "deploy" }' }, { status: 400 })
  const message = typeof body.message === 'string' ? body.message.trim() : ''
  if (body.action === 'send' && (message.length < 10 || message.length > 20_000)) return NextResponse.json({ ok: false, reason: 'message is the edit in plain words, 10 to 20,000 characters.' }, { status: 400 })
  const site = await siteProject(id)
  if (!site) return NextResponse.json({ ok: false, reason: 'The Hub doesn’t know their Lovable project: no Forge build, and no SEO seat with one.' }, { status: 409 })
  const { projectId, build } = site
  if (build && !LIVE.includes(build.status)) return NextResponse.json({ ok: false, reason: 'Their site isn’t live yet: Forge’s build finishes it, and asks before publishing.' }, { status: 409 })
  if (!build) {
    try {
      const why = await notTheLiveSite(id, projectId)
      if (why) return NextResponse.json({ ok: false, reason: why }, { status: 409 })
    } catch (err) {
      return failed(err)
    }
  }
  const session = await auth()
  const by = session?.user?.name || session?.user?.email || 'an admin'
  const log = async (line: string) => {
    if (build) await logSiteRequest(build.id, line)
    else console.log(`[hl-site] client ${id}, Lovable project ${projectId}: ${line}`)
  }
  if (body.action === 'send') {
    try {
      const sent = await lovableMcpSend(projectId, message)
      await log(`${by} sent Lovable an edit (message ${sent.messageId}): ${message.length > 200 ? `${message.slice(0, 200)}…` : message}`)
      return NextResponse.json({ ok: true, messageId: sent.messageId, threadId: sent.threadId, status: sent.status })
    } catch (err) {
      return failed(err)
    }
  }
  if (body.via === 'rest') {
    try {
      const dep = await lovableRestPublish(projectId)
      const ok = dep.status >= 200 && dep.status < 300
      await log(
        ok
          ? `${by} published the project’s latest version through Lovable’s API${dep.deploymentId ? `, deployment ${dep.deploymentId}` : ''}.`
          : `${by} asked Lovable’s API to publish the project; it answered ${dep.status}.`,
      )
      return NextResponse.json({ ok, status: dep.status, deploymentId: dep.deploymentId, lovable: dep.body }, { status: ok ? 200 : 502 })
    } catch (err) {
      return failed(err)
    }
  }
  try {
    const dep = await lovableMcpDeploy(projectId)
    const how = dep.status === 'completed' ? 'published' : 'asked Lovable to publish'
    await log(
      `${by} ${how} the project’s latest version${dep.url ? ` (${dep.url})` : ''}${dep.deploymentId ? `, deployment ${dep.deploymentId}` : ''}${dep.status === 'running' ? ', still building' : ''}.`,
    )
    return NextResponse.json({ ok: true, url: dep.url, deploymentId: dep.deploymentId, status: dep.status, detail: dep.detail })
  } catch (err) {
    await log(`${by} asked Lovable to publish; it didn’t: ${err instanceof Error ? err.message : String(err)}`).catch(() => undefined)
    return failed(err)
  }
}
