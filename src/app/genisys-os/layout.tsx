import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { canAccessHellLevel } from '@/lib/hl/access'
import { memberAccountIds } from '@/lib/hl/logins'
import { hubAddresses } from '@/lib/hl/hub-address'
import { HL_MEMBER_ROLE } from '@/lib/hl/member-access'
import { HellShell } from '@/components/genisys-os/shell'
import { APP_METADATA, APP_VIEWPORT } from '@/components/genisys-os/app-meta'
import { LeaveFirstAddress } from '@/components/genisys-os/phone-app'
import './os.css'

// "Add to Home Screen" makes it an app (src/components/genisys-os/app-meta.ts).
export const metadata = { title: 'Genisys OS', ...APP_METADATA }
export const viewport = APP_VIEWPORT

/**
 * Genisys OS: the agency's own GoHighLevel, inside the Hub. Its own
 * full-screen shell and its own black-and-white look (os.css, taken from the
 * entrance screen) instead of the Hub's; the root shell steps aside for
 * /genisys-os (root-shell.tsx).
 *
 * Genisys (the Payments allowlist) gets all of it. A sub-account's own login
 * (a contractor, signed in at /login) gets their sub-accounts' day-to-day
 * screens (src/lib/hl/member-access.ts).
 */
export default async function HellLevelLayout({ children }: { children: React.ReactNode }) {
  const session = await auth()
  if (!session?.user?.email) redirect('/login?callbackUrl=/genisys-os')
  const viewer = { name: session.user.name ?? null, email: session.user.email }
  const [now, first] = hubAddresses()
  const move = first ? <LeaveFirstAddress first={first} now={now} /> : null
  if (session.user.role === HL_MEMBER_ROLE) {
    if (!(await memberAccountIds(session.user.id)).length) redirect('/login?error=no_account')
    return <HellShell viewer={{ ...viewer, admin: false }}>{move}{children}</HellShell>
  }
  if (!canAccessHellLevel(session.user.email)) redirect('/home')
  return <HellShell viewer={{ ...viewer, admin: true }}>{move}{children}</HellShell>
}
