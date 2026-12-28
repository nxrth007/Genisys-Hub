import { NextResponse } from 'next/server'
import { hubLink } from '@/lib/hub-alerts'
import { payLinkFor } from '@/lib/renewals/page'

export const dynamic = 'force-dynamic'

/** The Pay button in a client's email and page: straight to Whop's $297 checkout, or back to the page when it's paid. */
export async function GET(_req: Request, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return NextResponse.redirect((await payLinkFor(token)) ?? hubLink(`/invoice/${encodeURIComponent(token)}`), { status: 302, headers: { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } })
}
