'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ShieldBan } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Badge, Button, Card, ErrorNote, Input, Spinner, Table, fmtDateTime, hlFetch, timeAgo } from '@/components/genisys-os/ui'
import { confirmAction } from '@/components/genisys-os/confirm'

type Screen = { reason?: string; by?: string; verdict?: string; markedBy?: string }
type Held = {
  id: string
  createdAt: string
  account: { id: string; name: string }
  form: { id: string; name: string; kind: string }
  from: { name: string | null; email: string | null; phone: string | null }
  text: string
  screen: Screen | null
}
type Rule = { id: string; kind: string; value: string; action: string; reason: string | null; source: string; createdBy: string | null; hits: number; lastHitAt: string | null; createdAt: string }
type Overview = { held: Held[]; rules: Rule[]; last30: { held: number; delivered: number; screening: number } }

const pretty = (phone: string) => (/^\+1\d{10}$/.test(phone) ? `(${phone.slice(2, 5)}) ${phone.slice(5, 8)}-${phone.slice(8)}` : phone)

/**
 * Agency Settings → the website-form spam filter (src/lib/hl/form-screen.ts): the sales pitches and spam held
 * from clients' forms and chat widgets (one click delivers a customer held by mistake), and the block list
 * the filter learns from and the team adds to.
 */
export function SpamFilterCard() {
  const qc = useQueryClient()
  const q = useQuery<Overview>({ queryKey: ['hl', 'spam'], queryFn: () => hlFetch('/api/hl/spam') })
  const [view, setView] = useState<'held' | 'rules'>('held')
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [value, setValue] = useState('')
  const act = useMutation({
    mutationFn: (json: Record<string, string>) => hlFetch('/api/hl/spam', { method: 'POST', json }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['hl', 'spam'] }),
  })
  const block = useMutation({
    mutationFn: () => hlFetch('/api/hl/spam', { method: 'POST', json: { action: 'block', value } }),
    onSuccess: () => {
      setValue('')
      qc.invalidateQueries({ queryKey: ['hl', 'spam'] })
    },
  })
  const d = q.data
  const blocks = d?.rules.filter((r) => r.action === 'block').length ?? 0
  const pill = (key: 'held' | 'rules', label: string, n: number | undefined) => (
    <button
      type="button"
      onClick={() => setView(key)}
      className={cn('rounded-md px-2.5 py-1 text-[12.5px] font-medium transition', view === key ? 'bg-foreground/[0.12] text-foreground' : 'text-muted-foreground hover:text-foreground')}
    >
      {label} {n !== undefined && <span className="ml-1 text-muted-foreground">{n}</span>}
    </button>
  )

  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3 border-b border-border-soft px-5 py-4">
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-border bg-background text-foreground/80">
          <ShieldBan className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-semibold text-foreground">Website form spam filter</p>
          <p className="text-[12.5px] text-muted-foreground">
            Sales pitches and spam sent through clients’ website forms and chat are held here, so the owner isn’t emailed or texted and no automation runs.
            {d && ` Last 30 days: ${d.last30.held} held, ${d.last30.delivered} delivered.`}
          </p>
        </div>
        <div className="flex gap-1">
          {pill('held', 'Held', d?.held.length)}
          {pill('rules', 'Block list', d ? blocks : undefined)}
        </div>
      </div>
      <ErrorNote error={q.error || act.error || block.error} />
      {!d ? (
        <div className="flex justify-center py-10">{!q.error && <Spinner />}</div>
      ) : view === 'held' ? (
        !d.held.length ? (
          <p className="px-5 py-10 text-center text-[13px] text-muted-foreground">Nothing held in the last 90 days.</p>
        ) : (
          <Table head={['When', 'Client', 'From', 'Why', '']}>
            {d.held.map((h) => {
              const expanded = open.has(h.id)
              return (
                <tr key={h.id} className="border-b border-border-soft align-top last:border-0">
                  <td className="whitespace-nowrap px-4 py-3 text-muted-foreground" title={fmtDateTime(h.createdAt)}>
                    {timeAgo(h.createdAt)}
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/genisys-os/${h.account.id}/sites/forms/${h.form.id}`} className="font-medium text-foreground hover:underline">
                      {h.account.name}
                    </Link>
                    <p className="text-[12px] text-muted-foreground">{h.form.kind === 'chat' ? 'Chat widget' : h.form.name}</p>
                  </td>
                  <td className="px-4 py-3">
                    <p className="text-foreground">{h.from.name ?? 'No name'}</p>
                    <p className="text-[12px] text-muted-foreground">{[h.from.email, h.from.phone && pretty(h.from.phone)].filter(Boolean).join(' · ')}</p>
                  </td>
                  <td className="max-w-[420px] px-4 py-3">
                    <p className="text-foreground/90">{h.screen?.reason ?? 'Held'}</p>
                    {h.text && (
                      <button
                        type="button"
                        onClick={() => setOpen((s) => (s.has(h.id) ? new Set([...s].filter((x) => x !== h.id)) : new Set(s).add(h.id)))}
                        className={cn('mt-1 whitespace-pre-wrap text-left text-[12px] text-muted-foreground', !expanded && 'line-clamp-2')}
                        title={expanded ? 'Show less' : 'Show all'}
                      >
                        {h.text}
                      </button>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <Button
                      size="sm"
                      loading={act.isPending && act.variables?.id === h.id}
                      onClick={() =>
                        void confirmAction(
                          `Deliver this to ${h.account.name}? It becomes a lead: the owner is told, the automations run, and this sender isn’t held again on any client’s form.`,
                          'Deliver',
                        ).then((ok) => ok && act.mutate({ action: 'deliver', id: h.id }))
                      }
                    >
                      Deliver
                    </Button>
                  </td>
                </tr>
              )
            })}
          </Table>
        )
      ) : (
        <>
          <form
            className="flex flex-wrap items-center gap-2 border-b border-border-soft px-5 py-3"
            onSubmit={(e) => {
              e.preventDefault()
              if (value.trim()) block.mutate()
            }}
          >
            <Input value={value} onChange={(e) => setValue(e.target.value)} placeholder="Block an email, phone number or domain" className="max-w-sm" />
            <Button type="submit" loading={block.isPending} disabled={!value.trim()}>
              Block
            </Button>
            <p className="text-[12px] text-muted-foreground">Held senders are added on their own. A domain blocks every address at that company.</p>
          </form>
          {!d.rules.length ? (
            <p className="px-5 py-10 text-center text-[13px] text-muted-foreground">No one on the list yet.</p>
          ) : (
            <Table head={['Sender', 'Why', 'Held', 'Added', '']}>
              {d.rules.map((r) => (
                <tr key={r.id} className="border-b border-border-soft last:border-0">
                  <td className="px-4 py-2.5">
                    <span className="font-medium text-foreground">{r.kind === 'phone' ? pretty(r.value) : r.value}</span>
                    {r.action === 'allow' && (
                      <Badge color="green" className="ml-2">
                        Let through
                      </Badge>
                    )}
                    {r.kind === 'domain' && <span className="ml-2 text-[12px] text-muted-foreground">whole domain</span>}
                  </td>
                  <td className="px-4 py-2.5 text-muted-foreground">{r.reason ?? (r.action === 'allow' ? 'Delivered by the team' : '')}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground">{r.action === 'block' ? `${r.hits}` : ''}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-muted-foreground" title={fmtDateTime(r.createdAt)}>
                    {timeAgo(r.createdAt)}
                    {r.createdBy ? ` · ${r.createdBy.split('@')[0]}` : ''}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={act.isPending && act.variables?.ruleId === r.id}
                      onClick={() =>
                        void confirmAction(r.action === 'block' ? `Take ${r.value} off the block list? Their next submission is screened like anyone’s.` : `Stop letting ${r.value} straight through? Their next submission is screened like anyone’s.`, 'Remove').then(
                          (ok) => ok && act.mutate({ action: 'remove', ruleId: r.id }),
                        )
                      }
                    >
                      Remove
                    </Button>
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </Card>
  )
}
