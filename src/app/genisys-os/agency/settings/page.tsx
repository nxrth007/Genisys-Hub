'use client'

import { useQuery } from '@tanstack/react-query'
import { CheckCircle2, Globe, Phone, ShieldCheck, TriangleAlert } from 'lucide-react'
import { ImportPanel } from '@/components/genisys-os/import-panel'
import { SetupSummary } from '@/components/genisys-os/agency'
import { SpamFilterCard } from '@/components/genisys-os/spam-filter'
import { Card, PageHeader, Spinner, hlFetch } from '@/components/genisys-os/ui'

type Twilio = { ok: boolean; error: string | null; accountName: string | null; accountType: string | null; profiles: { status: string; kind: string }[]; hubNumber: string | null; balance: { line: string | null; warning: string | null } | null }
type Porkbun = { connected: boolean; sandbox: boolean; account: string | null; error: string | null; spendLimitCents: number | null; monthlySpendCents: number | null }

function Row({ icon, title, ok, detail }: { icon: React.ReactNode; title: string; ok: boolean | null; detail: string }) {
  return (
    <div className="flex items-center gap-4 border-b border-border-soft px-5 py-4 last:border-0">
      <span className="grid h-10 w-10 place-items-center rounded-md border border-border bg-background text-foreground/80">{icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-[14px] font-semibold text-foreground">{title}</p>
        <p className="text-[12.5px] text-muted-foreground">{detail}</p>
      </div>
      {ok === null ? <Spinner /> : ok ? <CheckCircle2 className="h-5 w-5 text-success" /> : <TriangleAlert className="h-5 w-5 text-warning" />}
    </div>
  )
}

/** Agency view → Settings: the agency-wide connections (Twilio, Porkbun), the website-form spam filter, who can get in, the setup guide (the old agency Launchpad) and the GoHighLevel import. */
export default function AgencySettingsPage() {
  const twilio = useQuery<Twilio>({ queryKey: ['hl', 'twilio'], queryFn: () => hlFetch('/api/hl/settings/twilio') })
  const porkbun = useQuery<Porkbun>({ queryKey: ['hl', 'porkbun'], queryFn: () => hlFetch('/api/hl/settings/porkbun') })
  const approved = twilio.data?.profiles.some((p) => p.status === 'twilio-approved' && p.kind === 'primary')
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5 px-6 py-6">
      <PageHeader title="Agency Settings" description="Connections every sub-account uses. Keys live in the Hub’s Vault." />
      <Card>
        <Row
          icon={<Phone className="h-5 w-5" />}
          title="Phone system: Twilio"
          ok={twilio.isLoading ? null : !!twilio.data?.ok && twilio.data.accountType !== 'Trial' && !twilio.data.balance?.warning}
          detail={
            twilio.data?.balance?.warning ??
            (twilio.data?.ok
              ? twilio.data.accountType === 'Trial'
                ? `Connected${twilio.data.accountName ? `: ${twilio.data.accountName}` : ''}, but still a free trial: one number, texts only to verified phones, no A2P. Upgrade it in the Twilio Console (pay as you go).`
                : `Connected${twilio.data.accountName ? `: ${twilio.data.accountName}` : ''}${twilio.data.balance?.line ? ` · ${twilio.data.balance.line}` : ''}${twilio.data.hubNumber ? ` · Owner alerts go from Lead Genisys’s ${twilio.data.hubNumber} until a client’s own number is approved` : ' · Lead Genisys has no approved number, so owner alerts wait for each client’s own'}`
              : (twilio.data?.error ?? 'Add “Twilio Account SID” and “Twilio Auth Token” to the Vault.'))
          }
        />
        <Row
          icon={<ShieldCheck className="h-5 w-5" />}
          title="Texting verification: Twilio business profile"
          ok={twilio.isLoading ? null : !!approved}
          detail={approved ? 'Approved: toll-free verification can be filed for clients.' : 'Needs Genisys’s Trust Hub business profile approved in Twilio.'}
        />
        <Row
          icon={<Globe className="h-5 w-5" />}
          title="Domains: Porkbun"
          ok={porkbun.isLoading ? null : !!porkbun.data?.connected}
          detail={
            porkbun.data?.connected
              ? `Connected: ${porkbun.data.account ?? 'account'}${porkbun.data.sandbox ? ' (sandbox)' : ''}${porkbun.data.monthlySpendCents !== null ? ` · $${(porkbun.data.monthlySpendCents / 100).toFixed(2)} spent this month` : ''}`
              : (porkbun.data?.error ?? 'Add “Porkbun API Key” and “Porkbun Secret API Key” to the Vault.')
          }
        />
      </Card>
      <SpamFilterCard />
      <Card className="px-5 py-4">
        <p className="text-[14px] font-semibold text-foreground">Who can open Genisys OS</p>
        <p className="text-[12.5px] text-muted-foreground">
          alex@leadgenisys.com and ethan@leadgenisys.com, signed in to the Hub, see every sub-account. A client’s own login (Settings → My Staff → Invite) sees only its own Dashboard, Conversations, Calendars, Contacts and Opportunities.
        </p>
      </Card>
      <SetupSummary />
      <ImportPanel compact />
    </div>
  )
}
