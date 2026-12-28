import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireStaff } from '@/lib/auth-helpers'
import { entryView, parseChanges, titleKey, writerName } from '@/lib/knowledge-plan'
import { prisma } from '@/lib/prisma'

/**
 * One Knowledge Base entry. Staff only, Claude access included.
 *   GET    → { entry }
 *   PATCH  { any of title, what, place, href, why, day } → { entry }; fields left out stay as they are
 *   DELETE → { ok: true }
 */
export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }
const gone = () => NextResponse.json({ error: 'That entry is gone. Someone may have deleted it.' }, { status: 404 })

export async function GET(_req: NextRequest, { params }: Ctx) {
  const denied = await requireStaff()
  if (denied) return denied
  const row = await prisma.knowledgeEntry.findUnique({ where: { id: (await params).id } })
  return row ? NextResponse.json({ entry: entryView(row) }) : gone()
}

export async function PATCH(req: NextRequest, { params }: Ctx) {
  const denied = await requireStaff()
  if (denied) return denied
  const parsed = parseChanges(await req.json().catch(() => null))
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 })

  const session = await auth()
  const { title } = parsed.data
  try {
    const row = await prisma.knowledgeEntry.update({
      where: { id: (await params).id },
      data: { ...parsed.data, ...(title ? { titleKey: titleKey(title) } : {}), updatedBy: writerName(session?.user ?? {}) },
    })
    return NextResponse.json({ entry: entryView(row) })
  } catch (err) {
    const code = (err as { code?: string }).code
    if (code === 'P2025') return gone()
    if (code === 'P2002') return NextResponse.json({ error: 'Another entry already has that title.' }, { status: 409 })
    throw err
  }
}

export async function DELETE(_req: NextRequest, { params }: Ctx) {
  const denied = await requireStaff()
  if (denied) return denied
  const { count } = await prisma.knowledgeEntry.deleteMany({ where: { id: (await params).id } })
  return count ? NextResponse.json({ ok: true }) : gone()
}
