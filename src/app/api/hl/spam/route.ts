import { NextResponse } from 'next/server'
import { blockSender, markSpam, releaseSubmission, removeRule, spamOverview, testScreen } from '@/lib/hl/form-screen'
import { hlError, hlGuard, HlInputError, jsonBody, str } from '@/lib/hl/http'

/**
 * The website-form spam screen, for the Genisys team (Agency Settings → Spam filter, a form's Submissions).
 *   GET: what was held lately, the block and allow list, the last 30 days' counts.
 *   POST { action: "deliver", id }: a held submission is a customer: deliver it now, and let its sender through.
 *   POST { action: "spam", id }: a submission is a pitch: hold it, block its sender, stop anything going to them.
 *   POST { action: "block", value, reason? }: block an email, phone number or domain on every client's form.
 *   POST { action: "remove", ruleId }: take a rule off the list.
 *   POST { action: "test", message, service?, name?, email?, phone?, accountId? }: what the screen would do
 *        with it. Stores and sends nothing (it may ask Claude).
 */

export async function GET() {
  const guard = await hlGuard()
  if (guard instanceof NextResponse) return guard
  try {
    return NextResponse.json(await spamOverview())
  } catch (err) {
    return hlError(err, 'spam overview')
  }
}

export async function POST(req: Request) {
  const guard = await hlGuard()
  if (guard instanceof NextResponse) return guard
  try {
    const body = await jsonBody(req)
    const action = str(body.action)
    const need = (k: string) => {
      const v = str(body[k])
      if (!v) throw new HlInputError(`Missing ${k}.`)
      return v
    }
    if (action === 'deliver') {
      await releaseSubmission(need('id'), guard.email)
      return NextResponse.json({ ok: true })
    }
    if (action === 'spam') {
      await markSpam(need('id'), guard.email)
      return NextResponse.json({ ok: true })
    }
    if (action === 'block') {
      const rule = await blockSender(need('value'), guard.email, str(body.reason))
      return NextResponse.json({ ok: true, rule: { id: rule.id, kind: rule.kind, value: rule.value } })
    }
    if (action === 'remove') {
      await removeRule(need('ruleId'))
      return NextResponse.json({ ok: true })
    }
    if (action === 'test') {
      return NextResponse.json(
        await testScreen({ message: need('message'), service: str(body.service), name: str(body.name), email: str(body.email), phone: str(body.phone), accountId: str(body.accountId) }),
      )
    }
    throw new HlInputError('Unknown action.')
  } catch (err) {
    return hlError(err, 'spam filter')
  }
}
