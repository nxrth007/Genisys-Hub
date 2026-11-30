import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { actOnRun, pathId, readBody } from '@/lib/seo/control'

/** POST /api/external/v1/seo/runs/[id]/action { action: approve|reject|retry|cancel|publish_now } */
export const POST = withBotApi('seo.runs.action', async (req, auth) => {
  const id = pathId(req.nextUrl.pathname, 'runs')
  const actor = auth.user?.email ?? auth.name
  return actOnRun(id, await readBody(req), actor)
})

export const OPTIONS = externalOptions
