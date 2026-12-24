import type { Viewport } from 'next'
import { notFound } from 'next/navigation'
import { auth } from '@/auth'
import '@/app/genisys-os/os.css'
import { publicKeep } from '@/lib/keep/pages'
import { KeepView } from './keep-view'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Your website',
  description: 'What we’ve built for you, and what it has done so far.',
  robots: { index: false, follow: false },
}
export const viewport: Viewport = { themeColor: '#060606' }

/**
 * /keep/[token] — a client's private "keep your site" page: their site, the work so far, the customers it
 * brought in, the price, and a yes or no. Public: the secret token in the link is the access, so it shows
 * first names only and never a phone number, an email or a message. In Genisys OS's look (genisys-os/os.css).
 */
export default async function KeepPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const [page, session] = await Promise.all([publicKeep(token), auth()])
  if (!page) notFound()
  const role = (session?.user as { role?: string } | undefined)?.role
  return <KeepView token={token} page={page} preview={role === 'admin' || role === 'member'} />
}
