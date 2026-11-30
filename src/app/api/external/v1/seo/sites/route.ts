import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { listSites } from '@/lib/seo/control'

/** GET /api/external/v1/seo/sites — domain, repo, foundation, last run, Search Console summary. */
export const GET = withBotApi('seo.sites', async (req) => {
  const includeArchived = req.nextUrl.searchParams.get('archived') === '1'
  return listSites(includeArchived)
})

export const OPTIONS = externalOptions
