import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { inspectUrls, readBody } from '@/lib/seo/control'

/**
 * POST /api/external/v1/seo/gsc/inspect { siteId, urls }
 * Read-only URL Inspection: coverage, Google's canonical, the page's canonical, last crawl.
 */
export const POST = withBotApi('seo.gsc.inspect', async (req) => {
  return inspectUrls(await readBody(req))
}, 15)

export const OPTIONS = externalOptions
