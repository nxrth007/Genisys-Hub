import { notFound } from 'next/navigation'
import { auth } from '@/auth'
import { HL_MEMBER_ROLE } from '@/lib/hl/member-access'
import { connectPage, type ConnectFail } from '@/lib/gbp-connect'
import { ConnectView } from './connect-view'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: 'Connect your Google Business Profile',
  robots: { index: false, follow: false },
}

const FAILS: Record<ConnectFail, string> = {
  cancelled: 'You closed Google’s screen before it finished. Nothing was connected.',
  expired: 'That took a while, so the sign-in expired. Please try once more.',
  permission: 'Google’s box for your Business Profile wasn’t ticked, so we can’t reach it. Try again and leave it ticked.',
  noprofile: 'That Google account doesn’t have a Business Profile. Try again with the account you use for your Google listing.',
  taken: 'That profile is already connected to another business with us. Reply to our text and we’ll sort it out.',
  failed: 'Something went wrong on the way back from Google. Please try again.',
}

/** /gbp-setup/[token]/connect — the owner connects their Google Business Profile. Public: the token in the link is the access. */
export default async function ConnectGooglePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ e?: string | string[] }> }) {
  const [{ token }, { e }] = await Promise.all([params, searchParams])
  const [page, session] = await Promise.all([connectPage(token), auth()])
  if (!page) notFound()
  return <ConnectView token={token} page={page} fromOs={session?.user?.role === HL_MEMBER_ROLE} problem={typeof e === 'string' && Object.hasOwn(FAILS, e) ? FAILS[e as ConnectFail] : null} />
}
