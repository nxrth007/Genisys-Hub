import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { pathId, startFoundation } from '@/lib/seo/control'

/** POST /api/external/v1/seo/sites/[id]/foundation — propose/install the SEO foundation (opens a PR). */
export const POST = withBotApi('seo.sites.foundation', async (req) => {
  return startFoundation(pathId(req.nextUrl.pathname, 'sites'))
})

export const OPTIONS = externalOptions
