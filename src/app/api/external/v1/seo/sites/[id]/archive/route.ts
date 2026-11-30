import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { archiveControlSite, pathId, readBody } from '@/lib/seo/control'

/**
 * POST /api/external/v1/seo/sites/[id]/archive
 * Soft-archives the SEO site (history is kept). { restore: true } brings it back.
 */
export const POST = withBotApi('seo.sites.archive', async (req) => {
  const id = pathId(req.nextUrl.pathname, 'sites')
  return archiveControlSite(id, await readBody(req))
})

export const OPTIONS = externalOptions
