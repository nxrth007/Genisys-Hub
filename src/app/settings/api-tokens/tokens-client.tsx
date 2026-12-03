'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  AlertCircle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  ListChecks,
  Loader2,
  Plus,
  Trash2,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { QUEUE_ENV_VAR, SAVE_COMMAND, accessKind } from '@/lib/claude-access-plan'

type Token = {
  id: string
  name: string
  prefix: string
  scope: string
  createdBy: string | null
  lastUsedAt: string | null
  revokedAt: string | null
  createdAt: string
}

function when(iso: string | null): string {
  if (!iso) return 'never'
  const d = new Date(iso)
  return isNaN(d.getTime())
    ? '—'
    : d.toLocaleString('en-US', {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })
}

export function ApiTokensClient() {
  const queryClient = useQueryClient()
  const [name, setName] = useState('')
  const [fresh, setFresh] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const { data, isLoading } = useQuery<{ ok: true; tokens: Token[] }>({
    queryKey: ['api-tokens'],
    queryFn: async () => {
      const res = await fetch('/api/admin/api-tokens')
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Failed to load tokens')
      return d
    },
  })

  const create = useMutation({
    mutationFn: async (tokenName: string) => {
      const res = await fetch('/api/admin/api-tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: tokenName }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not create token')
      return d as { plaintext: string }
    },
    onSuccess: (d) => {
      setFresh(d.plaintext)
      setName('')
      setError(null)
      queryClient.invalidateQueries({ queryKey: ['api-tokens'] })
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : 'Could not create token'),
  })

  // Claude access (src/lib/claude-access-plan.ts): a one-time claim code for Claude, and the sign-in
  // itself copied to the clipboard where the browser allows it.
  const [claude, setClaude] = useState<{ cookie: string; code: string } | null>(null)
  const [claudeName, setClaudeName] = useState('')
  const [claudeCopied, setClaudeCopied] = useState(false)
  const copyClaude = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setClaudeCopied(true)
    } catch {
      setClaudeCopied(false)
    }
  }
  const makeClaude = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/admin/claude-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: claudeName }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not make Claude access')
      return d as { cookie: string; claimCode: string }
    },
    onSuccess: async (d) => {
      setClaude({ cookie: d.cookie, code: d.claimCode })
      setClaudeCopied(false)
      setError(null)
      await copyClaude(d.cookie)
      queryClient.invalidateQueries({ queryKey: ['api-tokens'] })
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'Could not make Claude access'),
  })

  // Queue-only access (src/lib/claude-access-plan.ts) for Claude's build worker, a cloud task: copied as
  // the whole environment line, with Show for browsers that won't let the page copy. Gone after Done.
  const [queue, setQueue] = useState<{ line: string; cookieName: string } | null>(null)
  const [queueName, setQueueName] = useState('')
  const [queueCopied, setQueueCopied] = useState(false)
  const [queueShown, setQueueShown] = useState(false)
  const copyQueue = async (line: string) => {
    try {
      await navigator.clipboard.writeText(line)
      setQueueCopied(true)
    } catch {
      setQueueCopied(false)
    }
  }
  const makeQueue = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/admin/claude-access', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: queueName, kind: 'queue' }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Could not make queue-only access')
      return d as { value: string; cookieName: string }
    },
    onSuccess: async (d) => {
      const line = `${QUEUE_ENV_VAR}=${d.value}`
      setQueue({ line, cookieName: d.cookieName })
      setQueueShown(false)
      setQueueCopied(false)
      setQueueName('')
      setError(null)
      await copyQueue(line)
      queryClient.invalidateQueries({ queryKey: ['api-tokens'] })
    },
    onError: (e) => setError(e instanceof Error ? e.message : 'Could not make queue-only access'),
  })

  const revoke = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/admin/api-tokens?id=${id}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('Could not revoke token')
    },
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: ['api-tokens'] }),
  })

  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const live = (data?.tokens ?? []).filter((t) => !t.revokedAt)
  const dead = (data?.tokens ?? []).filter((t) => t.revokedAt)

  const reference = [
    `API base:  ${origin}/api/external/v1`,
    `Header: Authorization: Bearer ghub_...`,
    ``,
    `GET /me token check`,
    `GET /stats dashboard numbers`,
    `GET /clients client roster`,
    `GET /appointments  recent appointments (customer PII masked)`,
  ].join('\n')

  return (
    <div className="flex flex-col gap-6">
      {/* Freshly minted token — shown exactly once, never recoverable */}
      {fresh && (
        <div className="rounded-xl border border-primary/30 bg-primary-soft p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-primary">
            <KeyRound className="h-4 w-4" />
            Copy this token now — it can&apos;t be shown again
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <code className="flex-1 truncate rounded-xl border border-border bg-card px-3 py-2 font-mono text-xs">
              {fresh}
            </code>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard.writeText(fresh)
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-3 py-1.5 text-xs font-semibold text-primary-foreground transition hover:bg-foreground/90"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              {copied ? 'Copied' : 'Copy'}
            </button>
            <button
              type="button"
              onClick={() => setFresh(null)}
              className="grid h-7 w-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            Paste it into the frontend&apos;s Connect screen. Only a hash is
            stored here, so there is no way to look it up later.
          </p>
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-card p-3 text-sm text-destructive">
          <AlertCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Claude access: a sign-in for Claude Code on this computer */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-soft">
        <p className="eyebrow text-muted-foreground">Full access (Claude, Grok…)</p>
        <p className="mt-2 text-sm text-muted-foreground">
          Lets an AI tool use the whole Hub as you, admin included, without signing in: everything you can do,
          money-spending buttons too. Name it for the tool so each can be revoked on its own. It lasts a year,
          it can&apos;t make more access or tokens, and Revoke in the list below ends it at once.
        </p>
        {claude ? (
          <div className="mt-3 flex flex-col gap-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-primary">
              <Check className="h-4 w-4" />
              Made. Give Claude this one-time code (5 minutes, one use):
            </p>
            <code className="self-start rounded-xl border border-border bg-surface-muted px-3 py-2 font-mono text-base tracking-wider">
              {claude.code}
            </code>
            <p className="text-xs text-muted-foreground">
              Claude saves the access with <span className="font-mono">node scripts/hub.mjs claim {claude.code}</span>. Any
              other tool: POST <span className="font-mono">{origin}/api/public/claude-access/claim</span> with{' '}
              <span className="font-mono">{`{"code":"${claude.code}"}`}</span>, then send the answer&apos;s{' '}
              <span className="font-mono">cookie</span> as the <span className="font-mono">Cookie</span> header on every
              request. The code is worthless once used or after 5 minutes.
            </p>
            {claudeCopied ? (
              <>
                <p className="text-xs text-muted-foreground">
                  It&apos;s also on your clipboard, so this PowerShell line saves it too (press Copy again first if
                  you copy the line yourself):
                </p>
                <pre className="overflow-x-auto rounded-xl border border-border-soft bg-surface-muted p-3 font-mono text-[11px] leading-relaxed">
                  {SAVE_COMMAND}
                </pre>
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                This browser won&apos;t let the page copy (the Claude app&apos;s own browser never does), so use the code.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => copyClaude(claude.cookie)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-3 py-1.5 text-xs font-semibold text-primary-foreground transition hover:bg-foreground/90"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy again
              </button>
              <button
                type="button"
                onClick={() => setClaude(null)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground/85 transition hover:bg-muted"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              className="min-w-[240px] flex-1 rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-primary focus:outline-none"
              value={claudeName}
              onChange={(e) => setClaudeName(e.target.value)}
              placeholder="Who it's for (e.g. Grok). Blank: Claude on your computer"
            />
            <button
              type="button"
              disabled={makeClaude.isPending}
              onClick={() => makeClaude.mutate()}
              className="inline-flex items-center gap-2 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-primary-foreground shadow-soft transition hover:bg-foreground/90 disabled:opacity-50"
            >
              {makeClaude.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />}
              Create full access
            </button>
          </div>
        )}
      </div>

      {/* Queue-only access: Claude's build worker, nothing but the pending-builds queue */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-soft">
        <p className="eyebrow text-muted-foreground">Pending builds only (Claude&apos;s build worker)</p>
        <p className="mt-2 text-sm text-muted-foreground">
          For the cloud task Genisys Hub Bot starts to build client requests. It reaches only the pending-builds
          queue: it reads the requests, claims one, and posts back what it built. Nothing else in the Hub, and it
          can&apos;t queue, cancel or delete a request or write your answers. It lasts a year, and Revoke in the list
          below ends it at once.
        </p>
        {queue ? (
          <div className="mt-3 flex flex-col gap-2">
            <p className="flex items-center gap-2 text-sm font-semibold text-primary">
              <Check className="h-4 w-4" />
              {`${queueCopied ? 'Made and copied.' : 'Made.'} Add it to the task’s cloud environment as its own line:`}
            </p>
            <code className="self-start rounded-xl border border-border bg-surface-muted px-3 py-2 font-mono text-xs">
              {QUEUE_ENV_VAR}=…
            </code>
            <p className="text-xs text-muted-foreground">
              {queueCopied
                ? 'The whole line is on your clipboard. '
                : 'This browser won’t let the page copy (the Claude app’s own browser never does), so press Show and copy the line yourself. '}
              The worker sends the value as the <span className="font-mono">{queue.cookieName}</span>{' '}
              cookie. It can&apos;t be shown again after Done.
            </p>
            {queueShown && (
              <textarea
                readOnly
                rows={4}
                value={queue.line}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full resize-none break-all rounded-xl border border-border bg-surface-muted p-3 font-mono text-[11px] leading-relaxed"
              />
            )}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => copyQueue(queue.line)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-foreground px-3 py-1.5 text-xs font-semibold text-primary-foreground transition hover:bg-foreground/90"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy again
              </button>
              <button
                type="button"
                onClick={() => setQueueShown((s) => !s)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground/85 transition hover:bg-muted"
              >
                {queueShown ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {queueShown ? 'Hide' : 'Show'}
              </button>
              <button
                type="button"
                onClick={() => setQueue(null)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-border px-3 py-1.5 text-xs font-semibold text-foreground/85 transition hover:bg-muted"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <input
              className="min-w-[240px] flex-1 rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-primary focus:outline-none"
              value={queueName}
              onChange={(e) => setQueueName(e.target.value)}
              placeholder="Name it (blank: Claude build worker)"
            />
            <button
              type="button"
              disabled={makeQueue.isPending}
              onClick={() => makeQueue.mutate()}
              className="inline-flex items-center gap-2 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-primary-foreground shadow-soft transition hover:bg-foreground/90 disabled:opacity-50"
            >
              {makeQueue.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListChecks className="h-4 w-4" />}
              Create queue-only access
            </button>
          </div>
        )}
      </div>

      {/* Create */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-soft">
        <p className="eyebrow text-muted-foreground">
          New token
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <input
            className="min-w-[240px] flex-1 rounded-xl border border-border bg-card px-3 py-2 text-sm focus:border-primary focus:outline-none"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Lovable frontend — Ethan"
          />
          <button
            type="button"
            disabled={!name.trim() || create.isPending}
            onClick={() => create.mutate(name)}
            className="inline-flex items-center gap-2 rounded-lg bg-foreground px-4 py-2 text-sm font-semibold text-primary-foreground shadow-soft transition hover:bg-foreground/90 disabled:opacity-50"
          >
            {create.isPending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            Create token
          </button>
        </div>
      </div>

      {/* List */}
      {isLoading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-6 w-6 animate-spin text-primary" />
        </div>
      ) : live.length === 0 && dead.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <KeyRound className="mx-auto mb-2 h-10 w-10 text-muted-foreground/50" />
          <p className="text-sm text-muted-foreground">
            No tokens yet. Create one to connect the Lovable frontend.
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          {[...live, ...dead].map((t) => (
            <div
              key={t.id}
              className={cn(
                'flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-3',
                t.revokedAt && 'opacity-60',
              )}
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">
                  {t.name}
                  {t.revokedAt && (
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      (revoked)
                    </span>
                  )}
                </p>
                <p className="font-mono text-xs text-muted-foreground">
                  {t.prefix}···· · {accessKind(t.scope)} · last used {when(t.lastUsedAt)}
                </p>
              </div>
              {!t.revokedAt && (
                <button
                  type="button"
                  onClick={() => {
                    if (
                      !window.confirm(
                        `Revoke "${t.name}"? Any frontend using it stops working immediately.`,
                      )
                    )
                      return
                    revoke.mutate(t.id)
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-1.5 text-xs font-semibold text-destructive transition hover:bg-destructive/10 border-destructive/30 bg-destructive/10 text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Revoke
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Wiring reference */}
      <div className="rounded-xl border border-border bg-card p-4 shadow-soft">
        <p className="eyebrow text-muted-foreground">
          Connecting a frontend
        </p>
        <pre className="mt-3 overflow-x-auto rounded-xl border border-border-soft bg-surface-muted p-3 font-mono text-[11px] leading-relaxed">
          {reference}
        </pre>
      </div>
    </div>
  )
}
