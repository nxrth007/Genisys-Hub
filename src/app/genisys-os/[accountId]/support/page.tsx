import { Suspense } from 'react'
import { SupportPage } from '@/components/genisys-os/support'

/** Support in Genisys OS: a client's tickets to Genisys (src/lib/support). ?ticket=<number> opens one, ?new=1 starts one. */
export default async function Page({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params
  return (
    <Suspense fallback={null}>
      <SupportPage accountId={accountId} />
    </Suspense>
  )
}
