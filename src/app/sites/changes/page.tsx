import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { board } from '@/lib/site-changes/board'
import { ChangesBoard } from '@/components/sites/changes-board'

/**
 * /sites/changes — the Changes Board: website changes clients asked for, found each morning in
 * alex@leadgenisys.com's email and their texts to Lead Genisys's GHL line (src/lib/site-changes).
 * Staff only, like Sites. ?ticket=<id> opens one; ?client=<id> shows one client's.
 */
export const metadata = { title: 'Changes Board · Genisys Hub' }
export const dynamic = 'force-dynamic'

export default async function ChangesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth()
  const role = (session?.user as { role?: string } | undefined)?.role
  if (role !== 'admin' && role !== 'member') redirect('/today')
  const sp = await searchParams
  const one = (v: string | string[] | undefined) => (typeof v === 'string' && v.trim() ? v.trim() : null)
  return <ChangesBoard initial={await board()} openTicket={one(sp.ticket)} clientFilter={one(sp.client)} canSend={role === 'admin'} />
}
