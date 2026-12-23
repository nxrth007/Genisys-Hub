'use client'

import { useQuery } from '@tanstack/react-query'
import { MapPin } from 'lucide-react'
import type { OsConnect } from '@/lib/gbp-connect'
import { cn } from '@/lib/utils'
import { Card, hlFetch } from './ui'

type Connect = OsConnect & { href?: string; board?: string }

const day = (at: string) => new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

const ASK = {
  ready: { title: 'Connect your Google profile', text: 'Sign in with Google once and we’ll keep it up to date: your website, services, towns, job photos and a weekly update.', button: 'Connect Google' },
  pick: { title: 'Which Google profile is yours?', text: 'Your Google account has more than one. Pick the right one and we’ll take it from there.', button: 'Pick it' },
  broken: { title: 'Reconnect your Google profile', text: 'Google ended the connection, which happens after a password change. It takes a minute.', button: 'Reconnect' },
}

/** Connect Google on the dashboard: an ask until the owner connects, then one quiet line. Nothing while it isn't open. */
export function GoogleProfileCard({ accountId }: { accountId: string }) {
  const q = useQuery<{ connect: Connect | null }>({ queryKey: ['hl', 'google-profile', accountId], queryFn: () => hlFetch(`/api/hl/accounts/${accountId}/google-profile`) })
  const c = q.data?.connect
  if (!c) return null
  const link = c.href ?? c.board
  if (c.status === 'connected')
    return (
      <p className="flex items-start gap-2 px-1 text-[13px] leading-relaxed text-muted-foreground">
        <MapPin className="mt-[3px] h-4 w-4 shrink-0 text-success" />
        <span>
          <span className="text-foreground">Google profile connected.</span> {c.last ? `${c.last.what} (${day(c.last.at)}).` : 'We’ll keep it up to date.'}{' '}
          <a href={link} className="text-primary hover:underline">
            Manage
          </a>
        </span>
      </p>
    )
  const ask = ASK[c.status]
  return (
    <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:gap-4 sm:p-5">
      <span className="hidden h-10 w-10 shrink-0 place-items-center rounded-md border border-border bg-background text-foreground/80 sm:grid">
        <MapPin className="h-5 w-5" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold text-foreground">{ask.title}</p>
        <p className="mt-0.5 text-[13.5px] leading-relaxed text-muted-foreground">{c.board ? 'Waiting on the owner: they see this with a button when they sign in.' : ask.text}</p>
      </div>
      <a href={link} className={cn('gos-btn inline-flex h-11 shrink-0 items-center justify-center rounded-md px-4 text-[14px] font-medium sm:h-9 sm:text-[13px]', c.board ? 'gos-btn-steel text-foreground' : 'gos-btn-primary')}>
        {c.board ? 'Open their board' : ask.button}
      </a>
    </Card>
  )
}
