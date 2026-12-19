import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { canAccessSeo } from '@/lib/seo/access'
import { AllSites } from './all-sites'

/** /seo/all — every client site in one table (lib/seo/portfolio.ts). Same gate as /seo. */
export default async function AllSitesPage() {
  const session = await auth()
  if (!canAccessSeo(session?.user?.email)) redirect('/today')
  return <AllSites />
}
