import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { lastScan, scanRunning, startScan } from '@/lib/site-changes/scan'

/**
 * The Changes Board's scan (src/lib/site-changes/scan.ts). Staff only.
 *
 * GET — the last scan's summary and whether one is running.
 *
 * POST — Scan now: read alex@leadgenisys.com's mail and the GHL line's client texts since the last
 * scan, and make tickets of the website changes asked for. It runs in the background (the first
 * one reads 30 days and can take a while); GET says when it's done. Claude costs a few cents a
 * message, capped per scan. Nothing is sent to anyone.
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  const denied = await requireStaff()
  if (denied) return denied
  const [scan, running] = await Promise.all([lastScan(), scanRunning()])
  return NextResponse.json({ lastScan: scan, running })
}

export async function POST() {
  const denied = await requireStaff()
  if (denied) return denied
  const session = await auth()
  const res = await startScan(session?.user?.name || session?.user?.email || 'staff')
  return NextResponse.json(res, { status: res.started ? 202 : 409 })
}
