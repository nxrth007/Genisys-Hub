import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { RULES, entryView, matches, parseNew, titleKey, writerName } from '@/lib/knowledge-plan'
import { prisma } from '@/lib/prisma'

/**
 * The staff Knowledge Base (rules in src/lib/knowledge-plan.ts). Staff only, Claude access included.
 *   GET  /api/knowledge?q=words  → { rules, total, count, entries }, newest first
 *   POST /api/knowledge { title, what, place?, href?, why?, day? }  → 201 { entry }
 *        409 with the existing entry when one has that title: PATCH /api/knowledge/<id> instead
 */
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const denied = await requireStaff()
  if (denied) return denied
  const rows = await prisma.knowledgeEntry.findMany({ orderBy: [{ day: 'desc' }, { createdAt: 'desc' }] })
  const q = req.nextUrl.searchParams.get('q') ?? ''
  const entries = rows.filter((r) => matches(r, q)).map(entryView)
  return NextResponse.json({ rules: RULES, total: rows.length, count: entries.length, entries })
}

export async function POST(req: NextRequest) {
  const denied = await requireStaff()
  if (denied) return denied
  const parsed = parseNew(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const session = await auth()
  const by = writerName(session?.user ?? {})
  const key = titleKey(parsed.data.title)
  try {
    const row = await prisma.knowledgeEntry.create({ data: { ...parsed.data, titleKey: key, createdBy: by, updatedBy: by } })
    return NextResponse.json({ entry: entryView(row) }, { status: 201 })
  } catch (err) {
    if ((err as { code?: string }).code !== 'P2002') throw err
    const same = await prisma.knowledgeEntry.findUnique({ where: { titleKey: key } })
    return NextResponse.json({ error: 'There’s already an entry with that title. Edit it instead.', entry: same ? entryView(same) : null }, { status: 409 })
  }
}
