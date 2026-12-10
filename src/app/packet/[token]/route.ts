import { packetByToken } from '@/lib/delivery-packet/packet'
import { packetFileName } from '@/lib/delivery-packet/plan'

type Ctx = { params: Promise<{ token: string }> }

export const dynamic = 'force-dynamic'

/**
 * GET /packet/<token>: a client's Delivery Packet, the PDF their site-update text links to
 * (src/lib/delivery-packet). No Hub account: the random token in the link is the access, so it's
 * public in src/middleware.ts. Opens in the phone's PDF viewer; never indexed.
 */
export async function GET(_req: Request, { params }: Ctx) {
  const { token } = await params
  const p = await packetByToken(token)
  if (!p) {
    return new Response("This packet isn't available any more. Text us and we'll send you a fresh one.", {
      status: 404,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'x-robots-tag': 'noindex, nofollow', 'cache-control': 'no-store' },
    })
  }
  return new Response(new Uint8Array(p.pdf), {
    headers: {
      'content-type': 'application/pdf',
      'content-length': String(p.pdf.byteLength),
      // packetFileName keeps to plain letters, digits and a little punctuation: safe in quotes.
      'content-disposition': `inline; filename="${packetFileName(p.business)}"`,
      'cache-control': 'private, max-age=3600',
      'x-robots-tag': 'noindex, nofollow',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer',
    },
  })
}
