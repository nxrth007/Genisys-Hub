import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { controlRun, pathId } from '@/lib/seo/control'

/** GET /api/external/v1/seo/runs/[id] */
export const GET = withBotApi('seo.runs.detail', async (req) => {
  return controlRun(pathId(req.nextUrl.pathname, 'runs'))
})

export const OPTIONS = externalOptions
