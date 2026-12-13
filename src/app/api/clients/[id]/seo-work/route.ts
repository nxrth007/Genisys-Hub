import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { listSeoWork, recordSeoWork, syncSeoWork } from '@/lib/disputes/seo-work'

/**
 * A client's SEO work log: hashed service-ledger rows that Stripe dispute packets show
 * under "SEO work delivered" (src/lib/disputes/seo-work.ts).
 *   GET              → { rows } newest first
 *   POST { action: 'sync' }                 → copy new SEO commits from their site repo now (also runs daily)
 *   POST { entries: [{ title, detail?, occurredAt?, key? }] } → log work done outside the repo
 *        (Search Console, Bing, Google profile, review link…). Append-only: a row can't be edited or removed.
 * Staff only.
 */

async function exists(id: string): Promise<boolean> {
  return !!(await prisma.client.findUnique({ where: { id }, select: { id: true } }))
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  if (!(await exists(id))) return NextResponse.json({ error: 'client not found' }, { status: 404 })
  return NextResponse.json({ rows: await listSeoWork(id) })
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  if (!(await exists(id))) return NextResponse.json({ error: 'client not found' }, { status: 404 })
  const body = (await req.json().catch(() => ({}))) as { action?: unknown; entries?: unknown }
  if (body.action === 'sync') {
    try {
      const added = await syncSeoWork(id)
      return NextResponse.json({ added, rows: await listSeoWork(id) })
    } catch (err) {
      return NextResponse.json({ error: `Couldn't read the site repo: ${err instanceof Error ? err.message : 'failed'}` }, { status: 502 })
    }
  }
  if (!Array.isArray(body.entries) || body.entries.length === 0) return NextResponse.json({ error: 'Send { entries: [...] } or { action: "sync" }.' }, { status: 400 })
  if (body.entries.length > 50) return NextResponse.json({ error: 'At most 50 entries at a time.' }, { status: 400 })
  const s = await auth()
  const r = await recordSeoWork(id, body.entries, (s?.user?.email as string | undefined) ?? null)
  if (r.errors.length) return NextResponse.json({ error: r.errors.join(' ') }, { status: 400 })
  return NextResponse.json({ added: r.added, rows: await listSeoWork(id) })
}
