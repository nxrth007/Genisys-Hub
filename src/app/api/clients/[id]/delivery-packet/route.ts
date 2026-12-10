import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/auth-helpers'
import { previewPacket } from '@/lib/delivery-packet/packet'
import { packetFileName } from '@/lib/delivery-packet/plan'

/**
 * GET /api/clients/:id/delivery-packet[?login=1] — staff: the client's Delivery Packet as it would go
 * with "Send Site Update" right now (src/lib/delivery-packet), opened in the browser. Nothing is
 * kept or sent. `login=1`: as if the text carries their Genisys OS login link.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await requireStaff()
  if (denied) return denied
  const { id } = await params
  const loginSending = new URL(req.url).searchParams.get('login') === '1'
  const p = await previewPacket(id, { loginSending })
  if (!p) return NextResponse.json({ error: 'Client not found' }, { status: 404 })
  return new Response(new Uint8Array(p.pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-length': String(p.pdf.byteLength),
      'content-disposition': `inline; filename="${packetFileName(p.business)}"`,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    },
  })
}
