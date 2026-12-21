import { prisma } from '@/lib/prisma'
import { DEFAULT_TEMPLATE_PROJECT } from '@/lib/hl/site-plan'
import { liveCode } from '@/lib/hl/widget-swap'
import { lovableProjectPublic } from '@/lib/seo/lovable-mcp'

/**
 * A client's Lovable project, and whether it's the live site's own: shared by the live-site edit route
 * (/api/clients/:id/hl-site/lovable) and the Changes Board's Implement (src/lib/site-changes/implement.ts),
 * so both run the same checks before Lovable is sent an edit or asked to publish.
 */

/** Forge's statuses for a site that's live. */
export const LIVE_STATUSES = ['published', 'connected']

export type Build = { id: string; status: string; messageId: string | null; threadId: string | null }

/** The client's Lovable project: Forge's build of their site, else the one their SEO seat names (a site from before Forge). */
export async function siteProject(clientId: string): Promise<{ projectId: string; build: Build | null } | null> {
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
export async function notTheLiveSite(clientId: string, projectId: string): Promise<string | null> {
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
