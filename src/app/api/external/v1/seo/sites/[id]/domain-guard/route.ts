import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { pathId, runGuard } from '@/lib/seo/control'

/** POST /api/external/v1/seo/sites/[id]/domain-guard — the same check/fix the SEO dashboard runs. */
export const POST = withBotApi('seo.sites.domainGuard', async (req) => {
  return runGuard(pathId(req.nextUrl.pathname, 'sites'))
})

export const OPTIONS = externalOptions
