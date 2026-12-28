import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'
import { invoiceOpened } from '@/lib/renewals/page'

/** POST /api/public/invoice/:token: a client opened their invoice page. Public; the token is the access. Staff looking isn't counted. */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!checkRateLimit(`invoice:${clientIp(req)}`, 60, 10 * 60_000).ok) return NextResponse.json({ ok: false }, { status: 429 })
  const role = ((await auth())?.user as { role?: string } | undefined)?.role
  if (role !== 'admin' && role !== 'member') await invoiceOpened((await params).token)
  return NextResponse.json({ ok: true })
}
