import { notFound, redirect } from 'next/navigation'
import { auth } from '@/auth'
import { teamTicket } from '@/lib/support/tickets'
import { TicketView } from '@/components/tickets/ticket-view'

/** /tickets/<number> — one support ticket: the conversation, our reply, private notes (src/lib/support). Staff only. */
export const dynamic = 'force-dynamic'

type Props = { params: Promise<{ number: string }> }

export async function generateMetadata({ params }: Props) {
  return { title: `Ticket #${(await params).number.replace(/\D/g, '')} · Genisys Hub` }
}

export default async function TicketPage({ params }: Props) {
  const session = await auth()
  const role = (session?.user as { role?: string } | undefined)?.role
  if (role !== 'admin' && role !== 'member') redirect('/today')
  const { number } = await params
  const ticket = /^\d{1,9}$/.test(number) ? await teamTicket(Number(number)) : null
  if (!ticket) notFound()
  return <TicketView initial={ticket} />
}
