import { NextResponse } from 'next/server'
import { requireStaff } from '@/lib/auth-helpers'
import { waitingCount } from '@/lib/support/tickets'

/** GET — staff: how many support tickets wait for an answer from us (the count in the Hub's menu). */
export const dynamic = 'force-dynamic'

export async function GET() {
  return (await requireStaff()) ?? NextResponse.json({ waiting: await waitingCount() })
}
