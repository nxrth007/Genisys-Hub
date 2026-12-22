import { prisma } from '@/lib/prisma'
import { DEFAULT_TEMPLATE_PROJECT } from '@/lib/hl/site-plan'
import { liveCode } from '@/lib/hl/widget-swap'
import { lovableProjectPublic, lovableRestGet } from '@/lib/seo/lovable-mcp'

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

/**
 * Whether the live site is one of this project's own published versions. Every page Lovable serves names its
 * deployment (x-deployment-id: "psr2.<id>.…"), and Lovable answers 404 for a deployment of another project.
 * The lovp_ id liveCode reads is only in Lovable's own preview image, which SEO work replaces.
 */
async function servesProject(siteUrl: string, projectId: string): Promise<boolean> {
  const res = await fetch(siteUrl, { method: 'HEAD', redirect: 'follow', cache: 'no-store', signal: AbortSignal.timeout(20_000) }).catch(() => null)
  const id = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec(res?.headers.get('x-deployment-id') ?? '')?.[0]
  return !!id && (await lovableRestGet(projectId, id)).status === 200
}

/**
 * Why a client's project can't take an edit or a publish, or null when it can. A site Forge finished is live. One from
 * before Forge is checked against the live site, and a failed build has to be what the live site shows: a build can
 * stop on our side (the Lovable sign-in, 2026-12-21) and the site then be finished and published by hand in Lovable.
 */
export async function notLiveReason(clientId: string, site: { projectId: string; build: Build | null }): Promise<string | null> {
  if (site.build && LIVE_STATUSES.includes(site.build.status)) return null
  if (site.build && site.build.status !== 'failed') return 'Their site isn’t live yet: Forge’s build finishes it, and asks before publishing.'
  return notTheLiveSite(clientId, site.projectId, { mustMatch: !!site.build })
}

/** Why a project from an SEO seat can't take an edit or a publish (the widget swap's checks), or null when it's the live site's own. */
export async function notTheLiveSite(clientId: string, projectId: string, { mustMatch = false } = {}): Promise<string | null> {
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
  // A failed build isn't finished until shown otherwise: "couldn't tell" isn't enough.
  if (mustMatch && !(await servesProject(siteUrl, projectId))) return `Forge’s build of their site stopped, and ${siteUrl} doesn’t show it’s this Lovable project. Publish it by hand in Lovable.`
  return null
}
