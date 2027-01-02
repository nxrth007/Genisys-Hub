import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { SetPasswordForm } from '@/components/genisys-os/login-screen'
import { memberAccountIds } from '@/lib/hl/logins'
import { HL_MEMBER_ROLE } from '@/lib/hl/member-access'

export const metadata = { title: 'Your Genisys OS login', robots: { index: false, follow: false } }

/**
 * A new client's link to their first login (src/lib/hl/first-login.ts), from the onboarding form's last page,
 * a text or an email: waits for their account if it's still being set up, then they choose a password and
 * they're in. Opened again once they're signed in, it's just a way in.
 */
export default async function FirstLoginPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  const session = await auth()
  if (session?.user?.role === HL_MEMBER_ROLE && (await memberAccountIds(session.user.id)).length) redirect('/genisys-os')
  return <SetPasswordForm start={token} />
}
