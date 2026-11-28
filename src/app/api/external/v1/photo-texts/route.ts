import { NextRequest } from 'next/server'
import { externalOptions, withOwnerApi } from '@/lib/external-api'
import { externalWrite, requireOwner, WriteError } from '@/lib/external-write'
import { decidePhotoTexts, photoTextOffice } from '@/lib/hl/photo-texts'
import { accountOfAsk } from '@/lib/hl/photo-texts-plan'

/**
 * Photos clients texted to Lead Genisys's GHL line, waiting for a Yes or No (src/lib/hl/photo-texts.ts):
 * the question Forge asks in the Office, for the Slack bot to ask in chat. Owner tokens only: a
 * customer's home can be in these photos, and a Yes puts them on a public website.
 *
 * GET  → { waiting: [{ id, client, person, from, photos: [{ id, url, at }], more, website, showsFeed,
 *          feedPage, question, note, lastPhotoAt }] }   (one question per burst of photos, once the client
 *          has stopped sending for 10 minutes; show every photo before asking)
 * POST { id, decision: "add" | "no", photos: [the ids shown], skip?: [ids left out] }
 *      → { ok, detail, added, declined }. Only photos still waiting are touched: one already answered
 *        (in the Office, say) is a 409 "already answered", and photos that came after the question are
 *        asked about next.
 */

const ids = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()).map((x) => x.trim()) : [])

export const GET = withOwnerApi(async () => {
  const { asks } = await photoTextOffice()
  return {
    waiting: asks.map((a) => ({
      id: a.id,
      accountId: a.accountId,
      clientId: a.clientId,
      client: a.clientName,
      person: a.person,
      from: a.from,
      photos: a.photos,
      more: a.more,
      website: a.website,
      showsFeed: a.showsFeed,
      feedPage: a.feedPage,
      question: a.question,
      note: a.note,
      lastPhotoAt: a.last,
    })),
  }
})

export const POST = externalWrite(async ({ auth, body }) => {
  requireOwner(auth)
  const id = typeof body.id === 'string' ? body.id.trim() : ''
  const decision = body.decision === 'add' || body.decision === 'yes' ? 'add' : body.decision === 'no' ? 'no' : null
  const photos = ids(body.photos)
  if (!id || !decision || !photos.length) {
    throw new WriteError('Send { "id": "<from GET>", "decision": "add" | "no", "photos": ["<the ids you showed>"], "skip": ["<ids left out>"] }.')
  }
  const res = await decidePhotoTexts(accountOfAsk(id), { decision, photos, skip: ids(body.skip) }, auth.user.name || auth.user.email)
  if (!res.ok) throw new WriteError(res.reason, 409)
  return res
})

export const OPTIONS = (req: NextRequest) => externalOptions(req)
