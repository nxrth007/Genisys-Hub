import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { syncAllSeoWork } from '@/lib/disputes/seo-work'

/**
 * POST → copy new SEO commits from every client's site repo into the service ledger now
 * (the scheduler does this once a day). Read-only on GitHub. Admin only.
 */
export const maxDuration = 300

export async function POST() {
  const denied = await requireAdmin()
  if (denied) return denied
  return NextResponse.json(await syncAllSeoWork())
}
