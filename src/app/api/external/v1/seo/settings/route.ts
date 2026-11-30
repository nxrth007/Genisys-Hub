import { externalOptions } from '@/lib/external-api'
import { withBotApi } from '@/lib/bot-api'
import { patchSettings, readBody, readSettings } from '@/lib/seo/control'

/** GET /api/external/v1/seo/settings — provider, schedule, and whether each provider key is configured. */
export const GET = withBotApi('seo.settings', async () => readSettings())

/** PATCH /api/external/v1/seo/settings — provider (anthropic|mwapi) and schedule. Never accepts or returns a key. */
export const PATCH = withBotApi('seo.settings.update', async (req) => patchSettings(await readBody(req)))

export const OPTIONS = externalOptions
