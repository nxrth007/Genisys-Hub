import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/auth-helpers'
import { teamTickets } from '@/lib/support/tickets'

/** GET — staff: every open support ticket and the ones finished in the last 90 days, longest wait first (src/lib/support). */
export const dynamic = 'force-dynamic'

export async function GET() {
  return (await requireStaff()) ?? NextResponse.json(await teamTickets())
}
