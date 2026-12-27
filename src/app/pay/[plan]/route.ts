import { NextRequest, NextResponse } from 'next/server'
import { payLink } from '@/lib/pay-links'

/** GET /pay/<plan>: sends a client to the Tagada checkout for that plan. Public; it reads and shows no Hub data. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ plan: string }> }) {
  const url = payLink((await params).plan)
  const headers = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' }
  if (!url) return new NextResponse('This payment link is not valid. Please ask Lead Genisys for a new one.', { status: 404, headers })
  return NextResponse.redirect(url, { status: 302, headers })
}
