import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { pathId, siteControlDetail } from '@/lib/seo/control'

/** GET /api/external/v1/seo/sites/[id] — site, recent runs, actions, Search Console issues, audit findings. */
export const GET = withBotApi('seo.sites.detail', async (req) => {
  return siteControlDetail(pathId(req.nextUrl.pathname, 'sites'))
})

export const OPTIONS = externalOptions
