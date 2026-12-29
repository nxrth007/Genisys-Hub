import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/auth-helpers'
import { rebuildCommitRows, recheckAllPosts, syncAllSeoWork } from '@/lib/disputes/seo-work'

/**
 * POST → copy new SEO commits from every client's site repo into the service ledger now
 * (the scheduler does this once a day). Read-only on GitHub. Admin only.
 * POST { action: 'recheck' } → look up every logged blog post on its client's site now (also daily).
 * POST { action: 'rebuild' } → one time, until 2026-12-14 noon UTC: drop the first backfill's commit rows and copy them again.
 */
export const maxDuration = 300

export async function POST(req: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  const body = (await req.json().catch(() => ({}))) as { action?: unknown }
  if (body.action === 'rebuild') {
    try {
      return NextResponse.json(await rebuildCommitRows())
    } catch (err) {
      return NextResponse.json({ error: err instanceof Error ? err.message : 'failed' }, { status: 409 })
    }
  }
  if (body.action === 'recheck') return NextResponse.json(await recheckAllPosts())
  return NextResponse.json(await syncAllSeoWork())
}
