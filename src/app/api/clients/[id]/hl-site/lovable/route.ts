import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { logSiteRequest } from '@/lib/hl/site-request'
import { type CodeHit, findInFiles } from '@/lib/hl/widget-swap-plan'
import { LovableMcpError, lovableMcpAgentState, lovableMcpCall, lovableMcpDeploy, lovableMcpGrep, lovableMcpReadFiles, lovableMcpSend } from '@/lib/seo/lovable-mcp'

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
 *
 * Both POSTs are written on the build's log.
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

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireAdmin()
  if (denied) return denied
  const { id } = await params
  const r = await prisma.hlSiteRequest.findUnique({ where: { clientId: id }, select: { status: true, projectId: true, messageId: true, threadId: true } })
  if (!r?.projectId) return NextResponse.json({ error: 'No Lovable copy for this client yet.' }, { status: 404 })
  const projectId = r.projectId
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
  const body = (await req.json().catch(() => null)) as { action?: unknown; message?: unknown } | null
  if (body?.action !== 'send' && body?.action !== 'deploy') return NextResponse.json({ error: 'send { "action": "send", "message": "…" } or { "action": "deploy" }' }, { status: 400 })
  const r = await prisma.hlSiteRequest.findUnique({ where: { clientId: id }, select: { id: true, status: true, projectId: true } })
  if (!r?.projectId) return NextResponse.json({ ok: false, reason: 'Forge never made a Lovable copy for this client.' }, { status: 409 })
  if (!LIVE.includes(r.status)) return NextResponse.json({ ok: false, reason: 'Their site isn’t live yet: Forge’s build finishes it, and asks before publishing.' }, { status: 409 })
  const session = await auth()
  const by = session?.user?.name || session?.user?.email || 'an admin'
  if (body.action === 'send') {
    const message = typeof body.message === 'string' ? body.message.trim() : ''
    if (message.length < 10 || message.length > 20_000) return NextResponse.json({ ok: false, reason: 'message is the edit in plain words, 10 to 20,000 characters.' }, { status: 400 })
    try {
      const sent = await lovableMcpSend(r.projectId, message)
      await logSiteRequest(r.id, `${by} sent Lovable an edit (message ${sent.messageId}): ${message.length > 200 ? `${message.slice(0, 200)}…` : message}`)
      return NextResponse.json({ ok: true, messageId: sent.messageId, threadId: sent.threadId, status: sent.status })
    } catch (err) {
      return failed(err)
    }
  }
  try {
    const dep = await lovableMcpDeploy(r.projectId)
    await logSiteRequest(r.id, `${by} published the project’s latest version${dep.url ? ` (${dep.url})` : ''}.`)
    return NextResponse.json({ ok: true, url: dep.url, detail: dep.detail })
  } catch (err) {
    return failed(err)
  }
}
