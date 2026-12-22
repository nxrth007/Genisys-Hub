import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin } from '@/lib/auth-helpers'
import { canAccessPayments } from '@/lib/payments-access'
import { cardTextsPreview, switchCardTexts } from '@/lib/card-update-texts'

/**
 * The card-update texts (src/lib/card-update-texts.ts). Same allowlist as Payments.
 *
 * GET: on or off, every failed payment open now with what the text would do, and who was texted.
 *   Sends nothing.
 * POST { on: true | false }: the switch. On texts only payments that fail from then on.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 120

async function denied(): Promise<NextResponse | null> {
  const no = await requireAdmin()
  if (no) return no
  const session = await auth()
  return canAccessPayments(session?.user?.email) ? null : NextResponse.json({ error: 'forbidden' }, { status: 403 })
}

export async function GET() {
  const no = await denied()
  if (no) return no
  try {
    return NextResponse.json(await cardTextsPreview())
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : String(err) }, { status: 502 })
  }
}

export async function POST(req: Request) {
  const no = await denied()
  if (no) return no
  const body = (await req.json().catch(() => null)) as { on?: unknown } | null
  if (typeof body?.on !== 'boolean') return NextResponse.json({ error: 'send { "on": true } or { "on": false }' }, { status: 400 })
  const since = await switchCardTexts(body.on)
  return NextResponse.json({ on: !!since, since })
}
