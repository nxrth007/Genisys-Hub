import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/auth-helpers'
import { prisma } from '@/lib/prisma'
import { uploadZipEntries, uploadZipFiles, uploadZipName } from '@/lib/upload-zip'
import { zipStream } from '@/lib/zip-stream'

/**
 * GET /api/clients/:id/uploads — staff: everything the client uploaded on the
 * onboarding form, in one zip (the Files section's Extract on the Clients
 * page). The same intake the page shows: the latest one. Each file is read
 * from the form's storage as the zip is written, so nothing is held in
 * memory, and one that can't be fetched is named in the zip's missing.txt
 * instead of failing the download (src/lib/upload-zip.ts).
 */
export const dynamic = 'force-dynamic'
// A client's photos add up to a few hundred MB at most; the form's storage sends them in seconds.
export const maxDuration = 300

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  const client = await prisma.client.findUnique({
    where: { id },
    select: {
      name: true,
      intakes: { orderBy: { receivedAt: 'desc' }, take: 1, select: { businessName: true, files: true } },
    },
  })
  if (!client) return NextResponse.json({ error: 'not found' }, { status: 404 })
  const intake = client.intakes[0]
  const files = uploadZipFiles(intake?.files ?? [])
  if (!files.length) return NextResponse.json({ error: 'This client has no uploads.' }, { status: 404 })
  return new Response(zipStream(uploadZipEntries(files)), {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="${uploadZipName(intake?.businessName || client.name)}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}
