import type { Viewport } from 'next'
import { notFound } from 'next/navigation'
import { auth } from '@/auth'
import '@/app/genisys-os/os.css'
import { invoicePage } from '@/lib/renewals/page'
import { InvoiceView } from './invoice-view'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Your invoice from Lead Genisys',
  description: 'What we’ve done for you, what comes next, and your invoice.',
  robots: { index: false, follow: false },
}
export const viewport: Viewport = { themeColor: '#060606' }

/**
 * /invoice/[token]: a client's $297 invoice with the full breakdown behind it. Public: the secret token in the link is
 * the access, so it shows first names only and never a phone number, an email or a message. A draft that hasn't gone
 * out opens for staff only.
 */
export default async function InvoicePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const [page, session] = await Promise.all([invoicePage(token), auth()])
  const role = (session?.user as { role?: string } | undefined)?.role
  const staff = role === 'admin' || role === 'member'
  if (!page || (page.draft && !staff)) notFound()
  return <InvoiceView token={token} page={page} staff={staff} />
}
