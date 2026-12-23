'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { ConnectMode } from '@/lib/gbp-connect-plan'

type Settings = { mode: ConnectMode; app: boolean; connected: { id: string; status: string }[] }

const SAYS: Record<ConnectMode, string> = {
  off: 'Off until Google approves us. Owners don’t see it.',
  test: 'Test: only a link you copy from a client’s board works, and profiles change only when you press Update now.',
  on: 'On: owners are asked on their setup page, and connected profiles are updated every day.',
}

/** Connect Google's one line on Google Profiles: where it stands, and an admin's switch. */
export function ConnectSwitch() {
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['gbp-connect'],
    queryFn: async (): Promise<Settings> => {
      const res = await fetch('/api/gbp/google', { cache: 'no-store' })
      if (!res.ok) throw new Error('Couldn’t load')
      return res.json()
    },
  })
  const set = useMutation({
    mutationFn: async (mode: ConnectMode): Promise<Settings> => {
      const res = await fetch('/api/gbp/google', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) })
      if (!res.ok) throw new Error(res.status === 403 ? 'Only an admin can change this.' : 'That didn’t save. Try again.')
      return res.json()
    },
    onSuccess: (s) => qc.setQueryData(['gbp-connect'], s),
  })
  const s = q.data
  if (!s) return null
  const n = s.connected.length
  function pick(mode: ConnectMode) {
    if (mode === 'on' && !window.confirm('Turn on Connect Google for every client?\n\nOwners are asked to connect on their setup page. The Hub updates connected profiles every day and emails each owner what changed.')) return
    set.mutate(mode)
  }
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-y border-border-soft py-2 text-[12.5px]">
      <label className="flex items-center gap-2 font-medium">
        Connect Google
        <select value={s.mode} disabled={set.isPending} onChange={(e) => pick(e.target.value as ConnectMode)} className="h-7 rounded-md border border-border bg-card px-1.5 text-[12.5px] font-normal outline-none focus:border-foreground/30">
          <option value="off">Off</option>
          <option value="test">Test</option>
          <option value="on">On</option>
        </select>
      </label>
      <span className="text-muted-foreground">
        {SAYS[s.mode]}
        {!s.app && ' The Vault still needs “Google Profile App” and “Google Profile App Secret”.'}
        {n > 0 && ` ${n} connected.`}
      </span>
      {set.error && <span className="text-destructive">{(set.error as Error).message}</span>}
    </div>
  )
}
