import { redirect } from 'next/navigation'
import { auth } from '@/auth'
import { listSiteFolders } from '@/lib/sites'
import { SitesGrid } from '@/components/sites/sites-grid'
import { parseSiteView } from '@/lib/site-status'
import { newCount } from '@/lib/site-changes/board'

/**
 * /sites — every client's website as a folder: ✓ when the site is live, !
 * when they still need one. Staff only (admin/member), like the Office.
 */
export const metadata = { title: 'Sites · Genisys Hub' }
export const dynamic = 'force-dynamic'

export default async function SitesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await auth()
  const role = (session?.user as { role?: string } | undefined)?.role
  if (role !== 'admin' && role !== 'member') redirect('/today')
  const [{ folders, readAt }, changesNew] = await Promise.all([listSiteFolders(), newCount()])
  // ?view= is the pill showing (Most Recent, Need a site, …): a folder's "All sites" link comes back with it.
  const view = parseSiteView((await searchParams).view)
  // Keyed on the view, so the sidebar's plain /sites resets the pills instead of keeping the last one.
  return <SitesGrid key={view} folders={folders} now={readAt} view={view} changesNew={changesNew} />
}
