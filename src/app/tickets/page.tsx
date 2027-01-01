import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { teamTickets } from '@/lib/support/tickets'
import { TicketsList } from '@/components/tickets/tickets-list'

/** /tickets — what clients sent from Support in Genisys OS, longest wait first (src/lib/support). Staff only. */
export const metadata = { title: 'Tickets · Genisys Hub' }
export const dynamic = 'force-dynamic'

export default async function TicketsPage() {
  const session = await auth()
  const user = session?.user as { role?: string; email?: string | null } | undefined
  if (user?.role !== 'admin' && user?.role !== 'member') redirect('/today')
  return <TicketsList initial={await teamTickets()} me={(user.email ?? '').toLowerCase()} />
}
