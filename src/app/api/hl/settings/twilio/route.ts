import { NextResponse } from 'next/server'
import { hlError, hlGuard, jsonBody, str } from '@/lib/hl/http'
import { twilioOverview } from '@/lib/hl/twilio'
import { readTwilioWatch } from '@/lib/hl/twilio-watch'
import { balanceLine, twilioWarning } from '@/lib/hl/twilio-watch-plan'
import { readTwilioSettings, saveTwilioSettings } from '@/lib/hl/verification'

/** GET: is Twilio connected, how much money is left (as last checked), and is Genisys's business profile approved (toll-free verification needs it)? */
export async function GET() {
  const guard = await hlGuard()
  if (guard instanceof NextResponse) return guard
  const [overview, settings, watch] = await Promise.all([twilioOverview(), readTwilioSettings(), readTwilioWatch().catch(() => null)])
  const balance = watch ? { line: balanceLine(watch), warning: twilioWarning(watch, new Date())?.text ?? null, checkedAt: watch.checkedAt } : null
  return NextResponse.json({ ...overview, settings, balance })
}

/** PUT { customerProfileSid?, notificationEmail? } */
export async function PUT(req: Request) {
  const guard = await hlGuard()
  if (guard instanceof NextResponse) return guard
  try {
    const body = await jsonBody(req)
    const current = await readTwilioSettings()
    await saveTwilioSettings({
      customerProfileSid: 'customerProfileSid' in body ? (str(body.customerProfileSid) ?? undefined) : current.customerProfileSid,
      notificationEmail: 'notificationEmail' in body ? (str(body.notificationEmail) ?? undefined) : current.notificationEmail,
    })
    return NextResponse.json({ settings: await readTwilioSettings() })
  } catch (err) {
    return hlError(err, 'twilio settings')
  }
}
