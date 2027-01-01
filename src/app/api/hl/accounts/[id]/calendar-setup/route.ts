import { NextResponse } from 'next/server'
import { hlAccountGuard, hlAccountOr404, hlError, jsonBody } from '@/lib/hl/http'
import { saveOwnCalendar } from '@/lib/hl/own-calendar'

type Ctx = { params: Promise<{ id: string }> }

/**
 * POST { days: [{ day, from, to }], minutes }: the client's own calendar, made the first time and its hours
 * changed after (Calendars → Set up my calendar). Everything else about calendars stays Genisys-only.
 */
export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params
  const guard = await hlAccountGuard(id)
  if (guard instanceof NextResponse) return guard
  const account = await hlAccountOr404(id)
  if (account instanceof NextResponse) return account
  try {
    const { calendar, made } = await saveOwnCalendar(id, await jsonBody(req))
    console.log(`[genisys-os] ${guard.email} ${made ? 'set up the calendar' : 'changed the calendar hours'} on ${account.name}`)
    return NextResponse.json({ calendar, made })
  } catch (err) {
    return hlError(err, 'calendar setup')
  }
}
