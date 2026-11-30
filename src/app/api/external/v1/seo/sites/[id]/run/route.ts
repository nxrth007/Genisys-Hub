import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { pathId, readBody, startControlRun } from '@/lib/seo/control'

/**
 * POST /api/external/v1/seo/sites/[id]/run
 * { kind: audit | foundation | weekly | content | fix, dryRun?: boolean }
 *
 * audit and dryRun crawl and score only. They never open a pull request.
 */
export const POST = withBotApi('seo.sites.run', async (req) => {
  const id = pathId(req.nextUrl.pathname, 'sites')
  return startControlRun(id, await readBody(req))
})

export const OPTIONS = externalOptions
