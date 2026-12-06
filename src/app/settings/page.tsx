'use client'

import Link from 'next/link'

import { useState, useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
// Note: useSearchParams avoided here — causes Next.js 16 prerender OOM/failure.
// Reading query params via window.location.search in useEffect instead.
import {
  Settings,
  MessageSquare,
  Hash,
  Send,
  Check,
  AlertCircle,
  Mail,
  Calendar,
  Plus,
  Trash2,
  HardDrive,
  Bell,
  Phone as PhoneIcon,
  FileSpreadsheet,
  Wrench,
  Pause,
  Play,
  MessagesSquare,
  RefreshCw,
  Sun,
  Loader2,
  CheckCircle2,
  Headphones,
  Receipt,
  ArrowRight,
  EyeOff,
  ChevronDown,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { GhlSubaccountsSection } from './ghl-subaccounts-section'
import { LeadAlertsSection } from './lead-alerts-section'
import { RenderCostsSection } from './render-costs-section'
// Importing from the client-safe constants module — pulling from
// `lib/reminders` would drag Prisma + Drive helpers into the browser
// bundle.
import {
  REMINDER_LABELS,
  REMINDER_TYPES,
  TEMPLATE_VARIABLES,
  VALID_PLACEHOLDER_KEYS,
  SAMPLE_FILLS,
  type ReminderType,
} from '@/lib/reminders-constants'


/**
 * Links to the admin sub-pages under /settings.
 *
 * These pages existed with no route into them — you had to know the URL,
 * which is the same as not shipping them.
 */
function AccessLinksSection() {
  const links = [
    {
      href: '/settings/crm-access',
      title: 'CRM Access',
      body: 'Approve who can sign in to the CRM frontend, and set owner passwords.',
    },
    {
      href: '/settings/api-tokens',
      title: 'API Tokens',
      body: 'Bearer tokens for externally-hosted frontends and scripts.',
    },
  ]
  return (
    <div>
      <h3 className="text-lg font-semibold tracking-tight">Access</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Admin only. Controls who can reach Hub data from outside the Hub.
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {links.map((l) => (
          <Link
            key={l.href}
            href={l.href}
            className="group rounded-xl border border-border bg-card p-4 transition hover:border-primary/50 hover:bg-blue-50/40 border-border bg-card dark:hover:border-blue-900 hover:bg-primary-soft/20"
          >
            <p className="flex flex-wrap items-center justify-between text-sm font-semibold gap-2">
              {l.title}
              <ArrowRight className="h-4 w-4 text-muted-foreground/70 transition group-hover:translate-x-0.5 group-hover:text-primary" />
            </p>
            <p className="mt-1 text-xs text-muted-foreground">{l.body}</p>
          </Link>
        ))}
      </div>
    </div>
  )
}


export default function SettingsPage() {
  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <div className="flex items-center gap-3">
          <div className="rounded-lg bg-primary-soft p-2.5 bg-primary-soft">
            <Settings className="h-6 w-6 text-primary" />
          </div>
          <h2 className="text-2xl font-bold tracking-tight">Settings</h2>
        </div>
        <p className="mt-2 text-sm text-muted-foreground">
          Configure integrations, connect accounts, and verify things are working.
        </p>
      </div>

      <AccessLinksSection />

      <GmailConnectSection />

      <DriveConnectSection />

      <CalendarConnectionsSection />

      <ScheduledBriefsSection />

      <GhlSubaccountsSection />

      <TwilioTestSection />

      <RenderCostsSection />

      <ComingSoonSection />

      <HiddenSections />
    </div>
  )
}

/**
 * Settings for features that aren't in use (Alex, 2026-10-27), kept rather
 * than deleted and folded away at the bottom. Hiding changes nothing about
 * what they do: anything switched on keeps running. They mount only when
 * opened, so the closed group makes no requests.
 */
const HIDDEN_SECTIONS: { title: string; Section: React.ComponentType }[] = [
  { title: 'Slack — Send test DM', Section: SlackTestSection },
  { title: 'Client → Slack delivery', Section: ClientSlackDeliverySection },
  { title: 'Slack channel auto-provisioning', Section: ClientWorkspaceProvisioningSection },
  { title: 'Client Alerts (SMS)', Section: ClientAlertsSection },
  { title: 'Lead texts for No EIN clients', Section: LeadAlertsSection },
  { title: 'Client Alerts (Email)', Section: ClientEmailAlertsSection },
  { title: 'Call recordings for clients', Section: ClientRecordingLinksSection },
  { title: 'PPA bi-weekly invoicing', Section: PpaInvoicingSection },
  { title: 'Sheet maintenance (admin)', Section: SheetMaintenanceSection },
  { title: 'Partner sheets', Section: SecondarySheetsSection },
  { title: 'Appointment SMS reminders', Section: AppointmentRemindersSection },
  { title: 'Solar API usage', Section: SolarApiUsageSection },
]

function HiddenSections() {
  const [open, setOpen] = useState(false)
  return (
    <section className="rounded-xl border border-dashed border-border p-4">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-start justify-between gap-3 text-left"
      >
        <span>
          <span className="flex items-center gap-2 font-semibold">
            <EyeOff className="h-4 w-4 text-muted-foreground" />
            Hidden
          </span>
          <span className="mt-1 block text-xs text-muted-foreground">
            Settings for features that aren&apos;t in use. Hiding them doesn&apos;t switch anything off.
          </span>
        </span>
        <ChevronDown className={cn('mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition', open && 'rotate-180')} />
      </button>
      {open ? (
        <div className="mt-6 space-y-8">
          {HIDDEN_SECTIONS.map(({ title, Section }) => (
            <Section key={title} />
          ))}
        </div>
      ) : (
        <p className="mt-3 text-xs text-muted-foreground/80">{HIDDEN_SECTIONS.map((s) => s.title).join(' · ')}</p>
      )}
    </section>
  )
}

function GmailConnectSection() {
  const qc = useQueryClient()
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const { data } = useQuery<{
    accounts: Array<{ id: string; email: string; _count?: { emails: number } }>
  }>({
    queryKey: ['gmail-accounts'],
    queryFn: async () => {
      const res = await fetch('/api/gmail/accounts')
      if (!res.ok) throw new Error('Failed to load accounts')
      return res.json()
    },
  })

  const disconnectMutation = useMutation({
    mutationFn: async (email: string) => {
      const res = await fetch(`/api/gmail/accounts?email=${encodeURIComponent(email)}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('Disconnect failed')
      return res.json()
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gmail-accounts'] }),
  })

  const syncMutation = useMutation({
    mutationFn: async (email: string) => {
      const res = await fetch('/api/gmail/sync', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, folder: 'both' }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Sync failed')
      }
      return res.json()
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['gmail-accounts'] }),
  })

  // Surface callback query params from the Gmail OAuth redirect.
  // Using window.location instead of useSearchParams to avoid Next.js 16
  // prerender failures (useSearchParams requires Suspense boundaries).
  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const connected = params.get('gmail_connected')
    const error = params.get('gmail_error')
    if (connected) setNotice({ type: 'success', text: `Connected ${connected}` })
    if (error) setNotice({ type: 'error', text: `Gmail connect failed: ${error}` })
  }, [])

  const accounts = data?.accounts ?? []

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex flex-wrap items-center justify-between mb-1 gap-2">
        <div className="flex items-center gap-3">
          <Mail className="h-5 w-5 text-primary" />
          <h3 className="font-semibold">Gmail accounts</h3>
        </div>
        <a
          href="/api/gmail/connect"
          className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:bg-foreground/90"
        >
          <Plus className="h-3.5 w-3.5" /> Connect account
        </a>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Connect <code className="text-xs bg-surface-muted px-1 py-0.5 rounded">alex@leadgenisys.com</code>{' '}
        and <code className="text-xs bg-surface-muted px-1 py-0.5 rounded">ethan@leadgenisys.com</code>.
        Each click opens Google&apos;s consent screen — sign in as that specific account.
      </p>

      {notice && (
        <Alert variant={notice.type}>
          {notice.text}
        </Alert>
      )}

      {accounts.length === 0 ? (
        <p className="text-xs text-muted-foreground/70 py-2">No accounts connected yet.</p>
      ) : (
        <div className="space-y-2">
          {accounts.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between rounded-md border border-border px-3 py-2 border-border gap-2"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{a.email}</p>
                <p className="text-xs text-muted-foreground">
                  {a._count?.emails ?? 0} email{a._count?.emails === 1 ? '' : 's'} synced
                </p>
              </div>
              <div className="flex items-center gap-1 flex-shrink-0">
                <button
                  onClick={() => syncMutation.mutate(a.email)}
                  disabled={syncMutation.isPending}
                  className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted text-foreground/85 hover:bg-muted"
                >
                  {syncMutation.isPending && syncMutation.variables === a.email
                    ? 'Syncing…'
                    : 'Sync now'}
                </button>
                <button
                  onClick={() => disconnectMutation.mutate(a.email)}
                  disabled={disconnectMutation.isPending}
                  className="rounded-md p-1 text-muted-foreground/70 hover:bg-destructive/10 hover:text-destructive hover:bg-destructive/10"
                  title="Disconnect"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function DriveConnectSection() {
  const qc = useQueryClient()
  const [notice, setNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const { data } = useQuery<{
    accounts: Array<{ id: string; email: string; lastSyncedAt: string | null }>
  }>({
    queryKey: ['drive-accounts'],
    queryFn: async () => {
      const res = await fetch('/api/drive/accounts')
      if (!res.ok) throw new Error('Failed to load accounts')
      return res.json()
    },
  })

  const disconnectMutation = useMutation({
    mutationFn: async (email: string) => {
      const res = await fetch(`/api/drive/accounts?email=${encodeURIComponent(email)}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('Disconnect failed')
      return res.json()
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['drive-accounts'] }),
  })

  useEffect(() => {
    if (typeof window === 'undefined') return
    const params = new URLSearchParams(window.location.search)
    const connected = params.get('drive_connected')
    const error = params.get('drive_error')
    if (connected) setNotice({ type: 'success', text: `Connected ${connected}` })
    if (error) setNotice({ type: 'error', text: `Drive connect failed: ${error}` })
  }, [])

  const accounts = data?.accounts ?? []

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex flex-wrap items-center justify-between mb-1 gap-2">
        <div className="flex items-center gap-3">
          <HardDrive className="h-5 w-5 text-primary" />
          <h3 className="font-semibold">Google Drive accounts</h3>
        </div>
        <a
          href="/api/drive/connect"
          className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:bg-foreground/90"
        >
          <Plus className="h-3.5 w-3.5" /> Connect account
        </a>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Read-only access to files owned by or shared with{' '}
        <code className="text-xs bg-surface-muted px-1 py-0.5 rounded">alex@leadgenisys.com</code>{' '}
        and{' '}
        <code className="text-xs bg-surface-muted px-1 py-0.5 rounded">ethan@leadgenisys.com</code>.
        Connect both accounts — the Drive page merges results so you see every file either of you can reach.
      </p>

      {notice && <Alert variant={notice.type}>{notice.text}</Alert>}

      {accounts.length === 0 ? (
        <p className="text-xs text-muted-foreground/70 py-2">No Drive accounts connected yet.</p>
      ) : (
        <div className="space-y-2">
          {accounts.map((a) => (
            <div
              key={a.id}
              className="flex flex-wrap items-center justify-between rounded-md border border-border px-3 py-2 border-border gap-2"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium truncate">{a.email}</p>
                <p className="text-xs text-muted-foreground">Read-only Drive access</p>
              </div>
              <button
                onClick={() => disconnectMutation.mutate(a.email)}
                disabled={disconnectMutation.isPending}
                className="rounded-md p-1 text-muted-foreground/70 hover:bg-destructive/10 hover:text-destructive hover:bg-destructive/10"
                title="Disconnect"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function CalendarConnectionsSection() {
  const qc = useQueryClient()
  const [showAdd, setShowAdd] = useState(false)
  const [label, setLabel] = useState('')
  const [icalUrl, setIcalUrl] = useState('')

  const { data } = useQuery<{
    connections: Array<{ id: string; label: string; provider: string; email: string | null; icalUrl: string | null; createdAt: string }>
  }>({
    queryKey: ['calendar-connections'],
    queryFn: async () => {
      const res = await fetch('/api/calendar/connections')
      if (!res.ok) throw new Error('Failed')
      return res.json()
    },
  })

  const addMutation = useMutation({
    mutationFn: async (params: { label: string; icalUrl: string }) => {
      const res = await fetch('/api/calendar/connections', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed')
      }
      return res.json()
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['calendar-connections'] })
      setShowAdd(false)
      setLabel('')
      setIcalUrl('')
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/calendar/connections?id=${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Failed')
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['calendar-connections'] }),
  })

  const connections = data?.connections ?? []

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex flex-wrap items-center justify-between mb-1 gap-2">
        <div className="flex items-center gap-3">
          <Calendar className="h-5 w-5 text-primary" />
          <h3 className="font-semibold">Calendar connections</h3>
        </div>
        <button
          onClick={() => setShowAdd(!showAdd)}
          className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:bg-foreground/90"
        >
          <Plus className="h-3.5 w-3.5" /> Add iCal feed
        </button>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Add external calendars via iCal URL. Events appear on the Calendar page with their own color.
        Get the URL from Google Calendar → Settings → Integrate calendar → Secret address in iCal format.
      </p>

      {showAdd && (
        <div className="mb-4 rounded-lg border border-primary/30 bg-primary-soft p-4 border-primary/30 bg-primary-soft/30 space-y-3">
          <div>
            <label className="mb-1 block text-xs font-medium">Label</label>
            <input
              type="text"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder='e.g. "Solar Meetings" or "Trustware (Ethan)"'
              className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium">iCal URL</label>
            <input
              type="url"
              value={icalUrl}
              onChange={(e) => setIcalUrl(e.target.value)}
              placeholder="https://calendar.google.com/calendar/ical/..."
              className="w-full rounded-md border border-border px-3 py-2 text-sm font-mono text-xs focus:border-primary/50 focus:outline-none border-border bg-background"
            />
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => addMutation.mutate({ label, icalUrl })}
              disabled={addMutation.isPending || !label || !icalUrl}
              className="rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
            >
              {addMutation.isPending ? 'Adding…' : 'Add'}
            </button>
            <button
              onClick={() => setShowAdd(false)}
              className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted"
            >
              Cancel
            </button>
          </div>
          {addMutation.isError && (
            <p className="text-xs text-destructive">{(addMutation.error as Error).message}</p>
          )}
        </div>
      )}

      {connections.length === 0 ? (
        <p className="text-xs text-muted-foreground/70 py-2">No external calendars connected yet.</p>
      ) : (
        <div className="space-y-2">
          {connections.map((c) => (
            <div
              key={c.id}
              className="flex flex-wrap items-center justify-between rounded-md border border-border px-3 py-2 border-border gap-2"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">{c.label}</p>
                <p className="text-xs text-muted-foreground truncate">{c.provider === 'ical' ? 'iCal feed' : c.provider}</p>
              </div>
              <button
                onClick={() => deleteMutation.mutate(c.id)}
                disabled={deleteMutation.isPending}
                className="rounded-md p-1 text-muted-foreground/70 hover:bg-destructive/10 hover:text-destructive hover:bg-destructive/10"
                title="Remove"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

type Schedule = {
  id: string
  userId: string
  timeOfDay: string
  channel: 'slack' | 'ghl_sms' | string
  recipientPhone: string | null
  notionAssignee: string | null
  timezone: string | null
  includeTasks: boolean
  includeMeetings: boolean
  enabled: boolean
  lastSentAt: string | null
  user: { id: string; email: string; name: string | null }
}

const TIMEZONE_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'America/New_York', label: 'Eastern (New York)' },
  { value: 'America/Chicago', label: 'Central (Chicago)' },
  { value: 'America/Denver', label: 'Mountain (Denver)' },
  { value: 'America/Phoenix', label: 'Mountain — no DST (Phoenix)' },
  { value: 'America/Los_Angeles', label: 'Pacific (Los Angeles)' },
  { value: 'America/Anchorage', label: 'Alaska' },
  { value: 'Pacific/Honolulu', label: 'Hawaii' },
  { value: 'UTC', label: 'UTC' },
]

function ScheduledBriefsSection() {
  const qc = useQueryClient()
  const { data } = useQuery<{ schedules: Schedule[] }>({
    queryKey: ['admin-schedules'],
    queryFn: async () => {
      const res = await fetch('/api/admin/schedules')
      if (!res.ok) throw new Error('Failed to load')
      return res.json()
    },
  })
  const schedules = data?.schedules ?? []

  // Prefill the "schedule owner" with the currently signed-in user. The
  // owner is just for record-keeping / Slack routing — the SMS recipient
  // is a separate phone with its own timezone, configured below.
  const { data: session } = useQuery<{ user?: { email?: string } }>({
    queryKey: ['session'],
    queryFn: async () => {
      const res = await fetch('/api/auth/session')
      if (!res.ok) return {}
      return res.json()
    },
  })
  const currentEmail = session?.user?.email || ''

  const [showAdd, setShowAdd] = useState(false)
  const [form, setForm] = useState<{
    userEmail: string
    timeOfDay: string
    channel: 'slack' | 'ghl_sms'
    recipientPhone: string
    notionAssignee: string
    timezone: string
  }>({
    userEmail: '',
    timeOfDay: '09:00',
    channel: 'ghl_sms',
    recipientPhone: '+16035026226',
    notionAssignee: 'Ethan',
    timezone: 'America/Los_Angeles',
  })

  // Derived value — renders current user email as the default when the
  // admin hasn't typed anything yet. Avoids a setState-in-effect pattern.
  const effectiveUserEmail = form.userEmail || currentEmail

  // One-click presets for the two known team members. Alex + Ethan is the
  // common case for a long time, so wiring these up shaves the whole
  // filling-in-the-form step down to a click + save.
  const presets: Array<{ label: string; values: typeof form }> = [
    {
      label: 'Ethan (9 AM PT)',
      values: {
        userEmail: '',
        timeOfDay: '09:00',
        channel: 'ghl_sms',
        recipientPhone: '+16035026226',
        notionAssignee: 'Ethan',
        timezone: 'America/Los_Angeles',
      },
    },
    {
      label: 'Alex (11 AM ET)',
      values: {
        userEmail: '',
        timeOfDay: '11:00',
        channel: 'ghl_sms',
        recipientPhone: '+16034185315',
        notionAssignee: 'Alex',
        timezone: 'America/New_York',
      },
    },
  ]

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/admin/schedules', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          userEmail: effectiveUserEmail.trim(),
          timeOfDay: form.timeOfDay,
          channel: form.channel,
          recipientPhone: form.channel === 'ghl_sms' ? form.recipientPhone.trim() : null,
          notionAssignee: form.notionAssignee.trim() || null,
          timezone: form.timezone,
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Save failed')
      return d
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-schedules'] })
      setShowAdd(false)
    },
  })

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/admin/schedules?id=${id}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Delete failed')
      return res.json()
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-schedules'] }),
  })

  // Pause / resume toggle — flips ScheduledSms.enabled. The scheduler
  // already skips disabled schedules on every cron tick, so paused briefs
  // stop firing within a minute of flipping this. Resuming just un-pauses;
  // it doesn't back-fill any missed days.
  const pauseMutation = useMutation({
    mutationFn: async (params: { id: string; enabled: boolean }) => {
      const res = await fetch(`/api/admin/schedules/${params.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ enabled: params.enabled }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Update failed')
      return d
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['admin-schedules'] }),
  })

  const testMutation = useMutation({
    mutationFn: async (s: Schedule) => {
      const res = await fetch('/api/admin/schedules/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          s.channel === 'ghl_sms'
            ? {
                channel: 'ghl_sms',
                phone: s.recipientPhone,
                firstName: s.user.name?.split(' ')[0],
                notionAssignee: s.notionAssignee,
              }
            : { channel: 'slack', email: s.user.email }
        ),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Send failed')
      return d
    },
  })

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-3">
          <Bell className="h-5 w-5 text-primary" />
          <h3 className="font-semibold">Daily brief schedules</h3>
        </div>
        <button
          onClick={() => setShowAdd((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:bg-foreground/90"
        >
          <Plus className="h-3.5 w-3.5" /> Add schedule
        </button>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        Scheduled morning briefs run via the in-process cron. For GHL SMS, the
        schedule owner&apos;s timezone decides when 9 AM happens — the{' '}
        <span className="font-medium">phone</span> is the actual recipient and
        doesn&apos;t need a Hub account. Slack DMs route to the schedule owner
        directly.
      </p>

      {showAdd && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            saveMutation.mutate()
          }}
          className="mb-4 space-y-3 rounded-lg border border-primary/30 bg-primary-soft p-4 border-primary/30 bg-primary-soft/30"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="eyebrow text-muted-foreground">
              Quick preset:
            </span>
            {presets.map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => setForm(p.values)}
                className="rounded-md border border-primary/30 bg-card px-3 py-1 text-xs font-medium text-primary hover:bg-primary-soft border-primary/30 bg-card text-primary hover:bg-primary-soft/50"
              >
                {p.label}
              </button>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium">
                Schedule owner (Hub user)
              </label>
              <input
                type="email"
                value={effectiveUserEmail}
                onChange={(e) => setForm({ ...form, userEmail: e.target.value })}
                required
                className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                Record-keeping only. Defaulted to you. The actual SMS goes to
                the phone below — Ethan does NOT need a Hub account.
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Time (24-hour)</label>
              <input
                type="time"
                value={form.timeOfDay}
                onChange={(e) => setForm({ ...form, timeOfDay: e.target.value })}
                required
                className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                Interpreted in the timezone below.
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">
                Recipient timezone
              </label>
              <select
                value={form.timezone}
                onChange={(e) => setForm({ ...form, timezone: e.target.value })}
                className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
              >
                {TIMEZONE_OPTIONS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[10px] text-muted-foreground">
                When 9:00 AM happens, in the recipient&apos;s local time.
              </p>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium">Channel</label>
              <select
                value={form.channel}
                onChange={(e) =>
                  setForm({ ...form, channel: e.target.value as 'slack' | 'ghl_sms' })
                }
                className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
              >
                <option value="ghl_sms">GHL SMS</option>
                <option value="slack">Slack DM</option>
              </select>
            </div>
            {form.channel === 'ghl_sms' && (
              <div>
                <label className="mb-1 block text-xs font-medium">
                  SMS recipient phone (E.164)
                </label>
                <input
                  type="tel"
                  value={form.recipientPhone}
                  onChange={(e) => setForm({ ...form, recipientPhone: e.target.value })}
                  placeholder="+16035026226"
                  className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
                />
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Who actually gets the text. GHL will auto-create the contact
                  if it doesn&apos;t exist yet.
                </p>
              </div>
            )}
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-medium">
                Notion Kanban assignee (optional)
              </label>
              <input
                type="text"
                value={form.notionAssignee}
                onChange={(e) => setForm({ ...form, notionAssignee: e.target.value })}
                placeholder="Ethan"
                className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                If set, the brief pulls To-Do tasks assigned to this name from the
                pinned Notion Kanban (Today page) instead of local Hub tasks.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={saveMutation.isPending}
              className="rounded-md bg-foreground px-3 py-1.5 text-xs font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
            >
              {saveMutation.isPending ? 'Saving…' : 'Save'}
            </button>
            <button
              type="button"
              onClick={() => setShowAdd(false)}
              className="rounded-md px-3 py-1.5 text-xs text-muted-foreground hover:bg-muted"
            >
              Cancel
            </button>
            {saveMutation.isError && (
              <span className="text-xs text-destructive">
                {(saveMutation.error as Error).message}
              </span>
            )}
          </div>
        </form>
      )}

      {schedules.length === 0 ? (
        <p className="py-2 text-xs text-muted-foreground/70">No scheduled briefs yet.</p>
      ) : (
        <div className="space-y-2">
          {schedules.map((s) => (
            <div
              key={s.id}
              className={cn(
                'flex items-center justify-between rounded-md border border-border px-3 py-2 border-border',
                !s.enabled && 'bg-surface-muted opacity-70 bg-background/40'
              )}
            >
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-medium">
                    {s.user.name || s.user.email}
                  </p>
                  <span
                    className={cn(
                      'rounded-md px-2 py-0.5 text-[10px] font-semibold',
                      s.channel === 'ghl_sms'
                        ? 'bg-success/15 text-success bg-success/15 text-success'
                        : 'bg-primary-soft text-primary bg-primary-soft text-primary'
                    )}
                  >
                    {s.channel === 'ghl_sms' ? (
                      <span className="inline-flex items-center gap-1">
                        <PhoneIcon className="h-2.5 w-2.5" /> SMS
                      </span>
                    ) : (
                      'Slack'
                    )}
                  </span>
                  {!s.enabled && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-warning/15 px-2 py-0.5 text-[10px] font-semibold text-warning bg-warning/15 text-warning">
                      <Pause className="h-2.5 w-2.5" /> Paused
                    </span>
                  )}
                  <span className="text-xs text-muted-foreground">
                    {s.timeOfDay}
                    {s.timezone ? ` ${shortTz(s.timezone)}` : ''}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">
                  {s.channel === 'ghl_sms' && s.recipientPhone
                    ? `→ ${s.recipientPhone}`
                    : s.user.email}
                  {s.notionAssignee && ` · Notion: ${s.notionAssignee}`}
                  {s.lastSentAt && ` · last sent ${new Date(s.lastSentAt).toLocaleDateString()}`}
                </p>
              </div>
              <div className="flex items-center gap-1">
                <button
                  onClick={() =>
                    pauseMutation.mutate({ id: s.id, enabled: !s.enabled })
                  }
                  disabled={pauseMutation.isPending}
                  title={
                    s.enabled
                      ? 'Pause this schedule — stops firing until resumed'
                      : 'Resume this schedule'
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors',
                    s.enabled
                      ? 'text-warning hover:bg-warning/15 text-warning hover:bg-warning/10'
                      : 'text-success hover:bg-success/15 text-success hover:bg-success/10'
                  )}
                >
                  {s.enabled ? (
                    <>
                      <Pause className="h-3 w-3" /> Pause
                    </>
                  ) : (
                    <>
                      <Play className="h-3 w-3" /> Resume
                    </>
                  )}
                </button>
                <button
                  onClick={() => testMutation.mutate(s)}
                  disabled={testMutation.isPending}
                  className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:bg-muted text-foreground/85 hover:bg-muted"
                >
                  {testMutation.isPending && testMutation.variables?.id === s.id
                    ? 'Sending…'
                    : 'Send now'}
                </button>
                <button
                  onClick={() => deleteMutation.mutate(s.id)}
                  disabled={deleteMutation.isPending}
                  className="rounded-md p-1 text-muted-foreground/70 hover:bg-destructive/10 hover:text-destructive hover:bg-destructive/10"
                  title="Delete"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {testMutation.isError && (
        <Alert variant="error">
          <div className="font-medium">Test send failed</div>
          <div className="mt-1 text-xs">{(testMutation.error as Error).message}</div>
        </Alert>
      )}
      {testMutation.isSuccess && (
        <Alert variant="success">
          <div className="font-medium">Brief sent.</div>
          <div className="mt-1 text-xs">
            Events: {(testMutation.data as { eventCount?: number }).eventCount ?? 0} ·
            Tasks: {(testMutation.data as { taskCount?: number }).taskCount ?? 0}
          </div>
        </Alert>
      )}
    </section>
  )
}

function SlackTestSection() {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState(
    'Test from Genisys Hub — if you see this DM, the vault → Slack path is working.'
  )

  const mutation = useMutation({
    mutationFn: async (params: { email: string; message: string }) => {
      const res = await fetch('/api/slack/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Send failed')
      return data as { ok: true; channel: string; ts: string }
    },
  })

  function submit(e: React.FormEvent) {
    e.preventDefault()
    mutation.mutate({ email: email.trim(), message: message.trim() })
  }

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-center gap-3 mb-1">
        <Hash className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">Slack — Send test DM</h3>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Uses <code className="text-xs bg-surface-muted px-1 py-0.5 rounded">Slack Bot Token</code>{' '}
        from the vault. Looks up the user by email in your Slack workspace and sends a direct message.
        This is how morning briefs will be delivered.
      </p>

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium">Recipient email</label>
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="ethan@leadgenisys.com"
            required
            className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
          />
          <p className="mt-1 text-xs text-muted-foreground/70">
            Must match the email the person uses to sign into your Slack workspace.
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium">Message</label>
          <textarea
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            rows={3}
            required
            className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
          />
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={mutation.isPending || !email || !message}
            className="inline-flex items-center gap-2 rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {mutation.isPending ? 'Sending…' : 'Send test DM'}
          </button>
        </div>
      </form>

      {mutation.isSuccess && (
        <Alert variant="success">
          <div className="font-medium">DM sent.</div>
          <div className="text-xs mt-1 space-y-0.5">
            <div>Channel: <code className="text-xs">{mutation.data.channel}</code></div>
            <div>Timestamp: <code className="text-xs">{mutation.data.ts}</code></div>
          </div>
        </Alert>
      )}

      {mutation.isError && (
        <Alert variant="error">
          <div className="font-medium">Failed to send DM</div>
          <div className="text-xs mt-1">{(mutation.error as Error).message}</div>
        </Alert>
      )}
    </section>
  )
}

/* ------------------------------------------------------------------ */
/*  Client → Slack delivery                                            */
/*  Routes new appointments to the right client channel automatically  */
/* ------------------------------------------------------------------ */

type ClientForRouting = {
  id: string
  name: string
  state: string | null
  color: string
  lifecycle: string
  slackChannelId: string | null
  slackChannelName: string | null
  /** Used by the Client Alerts SMS section to surface which clients
   *  have a phone configured + drive the per-client "Send test SMS"
   *  button. Null when the client form left it blank. */
  contactPhone: string | null
}

type SlackChannelOption = {
  id: string
  name: string
  isPrivate: boolean
  isMember: boolean
}

function ClientSlackDeliverySection() {
  const qc = useQueryClient()
  // include=routable surfaces paused + onboarding clients alongside
  // active ones — admins want to pre-configure routing for clients
  // that aren't booking yet (or are temporarily on hold). Hidden from
  // the agent booking picker, which still uses the default filter.
  const clientsQuery = useQuery<{ clients: ClientForRouting[] }>({
    queryKey: ['clients-for-routing'],
    queryFn: async () => {
      const res = await fetch('/api/clients?include=routable')
      if (!res.ok) throw new Error('Failed to load clients')
      return res.json()
    },
  })
  const channelsQuery = useQuery<{ channels: SlackChannelOption[] }>({
    queryKey: ['slack-channels-for-routing'],
    queryFn: async () => {
      const res = await fetch('/api/slack/channels')
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to load Slack channels')
      }
      return res.json()
    },
    retry: false,
  })

  const clients = clientsQuery.data?.clients ?? []
  const channels = channelsQuery.data?.channels ?? []

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-success/15 p-2 bg-success/15">
          <Hash className="h-5 w-5 text-success" />
        </div>
        <div className="flex-1">
          <h3 className="text-base font-semibold">Client → Slack delivery</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Pick the Slack channel for each client. When a new appointment
            for that client lands on the master sheet (whether a Hub
            booking or a manual entry), the bot posts the appointment
            details to the channel and pings <code>@channel</code> so
            everyone in there gets notified. Agent name is intentionally
            omitted from these posts.
          </p>
        </div>
      </div>

      {channelsQuery.isError && (
        <div className="mt-4">
          <Alert variant="error">
            <div className="font-medium">Couldn&apos;t load Slack channels</div>
            <div className="text-xs mt-1">
              {(channelsQuery.error as Error).message}
            </div>
          </Alert>
        </div>
      )}

      <div className="mt-5 space-y-2">
        {clientsQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading clients…</p>
        ) : clients.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No active clients. Add one on the Clients page first.
          </p>
        ) : (
          clients.map((c) => (
            <ClientRoutingRow
              key={c.id}
              client={c}
              channels={channels}
              channelsLoading={channelsQuery.isLoading}
              onSaved={() => {
                qc.invalidateQueries({ queryKey: ['clients-for-routing'] })
              }}
            />
          ))
        )}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/*  Client Workspace Provisioning (auto-create Slack channel)          */
/* ------------------------------------------------------------------ */

function ClientWorkspaceProvisioningSection() {
  const qc = useQueryClient()

  const configQuery = useQuery<{ enabled: boolean }>({
    queryKey: ['client-workspace-provisioning-config'],
    queryFn: async () => {
      const res = await fetch(
        '/api/admin/client-workspace-provisioning/config',
      )
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to load provisioning config')
      }
      return res.json()
    },
  })

  const enabled = !!configQuery.data?.enabled

  const updateMutation = useMutation({
    mutationFn: async (next: boolean) => {
      const res = await fetch(
        '/api/admin/client-workspace-provisioning/config',
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: next }),
        },
      )
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Update failed')
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['client-workspace-provisioning-config'] })
    },
    onError: (err) => {
      window.alert(
        `Couldn't update provisioning toggle: ${(err as Error).message}`,
      )
    },
  })

  function handleToggle(next: boolean) {
    if (next) {
      const ok = window.confirm(
        `Enable Slack channel auto-provisioning?\n\nWhen admin approves a pending client, the bot will:\n  • Create a private "client-{slug}" channel\n  • Invite Alex, Ethan, and Garrett\n  • Send the client's contactEmail a Slack Connect invite\n  • Use the same channel for new-appointment alerts\n\nRequires Slack scopes "groups:write" and "conversations.connect:write" on the bot. Failures post to #genisys-alerts.`,
      )
      if (!ok) return
    }
    updateMutation.mutate(next)
  }

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-muted p-2 bg-muted">
          <Hash className="h-5 w-5 text-foreground/80" />
        </div>
        <div className="flex-1">
          <h3 className="text-base font-semibold">
            Slack channel auto-provisioning
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            When admin approves a pending client, the bot creates a
            private <code>client-{`{slug}`}</code> channel, invites
            the team as members, and sends the client&apos;s
            contactEmail a Slack Connect invite so they can join too.
            The same channel is set as the client&apos;s alert-delivery
            target. Turning this off does not affect existing channels
            or the manual delivery picker below.
          </p>
        </div>
      </div>

      {configQuery.isError && (
        <div className="mt-4">
          <Alert variant="error">
            <div className="font-medium">Couldn&apos;t load config</div>
            <div className="mt-1 text-xs">
              {(configQuery.error as Error).message}
            </div>
          </Alert>
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background gap-2">
        <div>
          <p className="text-sm font-medium">Auto-create on approval</p>
          <p className="text-xs text-muted-foreground">
            {enabled
              ? 'Approving a client will auto-create their Slack channel and invite the team + the client.'
              : 'Off — channels are not created automatically. Admin can still pick a channel manually below.'}
          </p>
        </div>
        <button
          type="button"
          disabled={configQuery.isLoading || updateMutation.isPending}
          onClick={() => handleToggle(!enabled)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50',
            enabled
              ? 'bg-success/15 text-success hover:bg-success/15 text-success'
              : 'bg-muted text-foreground/85 hover:bg-muted bg-surface-muted text-foreground/85',
          )}
        >
          {updateMutation.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : enabled ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              Enabled
            </>
          ) : (
            'Disabled'
          )}
        </button>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/*  Client recording links (call playback for clients)                 */
/* ------------------------------------------------------------------ */

function ClientRecordingLinksSection() {
  const qc = useQueryClient()

  const configQuery = useQuery<{ enabled: boolean }>({
    queryKey: ['client-recording-links-config'],
    queryFn: async () => {
      const res = await fetch('/api/admin/client-recording-links/config')
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to load recording-links config')
      }
      return res.json()
    },
  })

  const enabled = !!configQuery.data?.enabled

  const updateMutation = useMutation({
    mutationFn: async (next: boolean) => {
      const res = await fetch('/api/admin/client-recording-links/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: next }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Update failed')
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['client-recording-links-config'] })
    },
    onError: (err) => {
      window.alert(
        `Couldn't update recording-links toggle: ${(err as Error).message}`,
      )
    },
  })

  function handleToggle(next: boolean) {
    if (next) {
      const ok = window.confirm(
        'Turn call-recording links back ON for clients?\n\nClients will once again get a "Listen to call" link in:\n  • their Slack channel appointment posts\n  • their appointment emails\n  • their /client dashboard\n\nInternal/admin/agent playback is unaffected either way.',
      )
      if (!ok) return
    }
    updateMutation.mutate(next)
  }

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-primary-soft p-2 bg-primary-soft">
          <Headphones className="h-5 w-5 text-primary" />
        </div>
        <div className="flex-1">
          <h3 className="text-base font-semibold">
            Call recordings for clients
          </h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Controls whether clients get a &ldquo;Listen to call&rdquo;
            link in their Slack channel posts, their appointment
            emails, and on their <code>/client</code> dashboard. Your
            own internal playback (callbacks, master tracker, agent
            views) is never affected by this toggle. Currently off per
            request &mdash; flip it back on here whenever you&apos;re
            ready.
          </p>
        </div>
      </div>

      {configQuery.isError && (
        <div className="mt-4">
          <Alert variant="error">
            <div className="font-medium">Couldn&apos;t load config</div>
            <div className="mt-1 text-xs">
              {(configQuery.error as Error).message}
            </div>
          </Alert>
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background gap-2">
        <div>
          <p className="text-sm font-medium">Show recording links to clients</p>
          <p className="text-xs text-muted-foreground">
            {enabled
              ? 'On — clients can listen to call recordings from Slack, email, and their dashboard.'
              : 'Off — clients see no recording links anywhere. Internal playback still works.'}
          </p>
        </div>
        <button
          type="button"
          disabled={configQuery.isLoading || updateMutation.isPending}
          onClick={() => handleToggle(!enabled)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50',
            enabled
              ? 'bg-success/15 text-success hover:bg-success/15 text-success'
              : 'bg-muted text-foreground/85 hover:bg-muted bg-surface-muted text-foreground/85',
          )}
        >
          {updateMutation.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : enabled ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              Enabled
            </>
          ) : (
            'Disabled'
          )}
        </button>
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/*  Client Alerts (SMS to clients on new appointments)                 */
/* ------------------------------------------------------------------ */

type ClientAlertsConfigShape = {
  enabled: boolean
  vaultEntryName: string
  senderPhone: string | null
}

// Exported so the dedicated /settings/client-alerts route can render
// just this section in isolation (per Alex 2026-05-11 — the orange
// "Client SMS" button on /clients should land you on a focused view,
// not the full Settings page). Other sections still live as inline
// components in this file; only this one needs the external entry point.
export function ClientAlertsSection() {
  const qc = useQueryClient()

  const configQuery = useQuery<{ config: ClientAlertsConfigShape }>({
    queryKey: ['client-alerts-config'],
    queryFn: async () => {
      const res = await fetch('/api/admin/client-alerts/config')
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to load Client Alerts config')
      }
      return res.json()
    },
  })

  const clientsQuery = useQuery<{ clients: ClientForRouting[] }>({
    queryKey: ['clients-for-routing'],
    queryFn: async () => {
      const res = await fetch('/api/clients?include=routable')
      if (!res.ok) throw new Error('Failed to load clients')
      return res.json()
    },
  })

  const config = configQuery.data?.config
  const clients = clientsQuery.data?.clients ?? []
  const enabled = !!config?.enabled

  const [senderDraft, setSenderDraft] = useState<string>('')
  // Sync the local draft from the server config exactly once after the
  // first successful fetch — subsequent server-driven re-renders
  // shouldn't stomp the user's in-progress edits.
  const syncedRef = useRef(false)
  useEffect(() => {
    if (config && !syncedRef.current) {
      setSenderDraft(config.senderPhone ?? '')
      syncedRef.current = true
    }
  }, [config])

  const senderDirty = (config?.senderPhone ?? '') !== senderDraft.trim()

  const updateMutation = useMutation({
    mutationFn: async (
      payload: Partial<ClientAlertsConfigShape>,
    ): Promise<{
      config: ClientAlertsConfigShape
      backfill: { client: string; recorded: number }[] | null
    }> => {
      const res = await fetch('/api/admin/client-alerts/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Update failed')
      return data
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['client-alerts-config'] })
      if (data.backfill) {
        const total = data.backfill.reduce((s, b) => s + b.recorded, 0)
        window.alert(
          `Client Alerts enabled. Backfilled ${total} historical row${total === 1 ? '' : 's'} as 'already-handled' so the next cron tick won't blast clients with SMS for past bookings. New appointments going forward will fire normally.`,
        )
      }
    },
    onError: (err) => {
      window.alert(`Couldn't save Client Alerts config: ${(err as Error).message}`)
    },
  })

  function handleToggle(next: boolean) {
    if (next && clients.every((c) => !c.contactPhone)) {
      if (
        !window.confirm(
          `No client has a contactPhone configured yet — the cron will run but nothing will send. Enable anyway?`,
        )
      ) {
        return
      }
    }
    if (next) {
      const ok = window.confirm(
        `Enable Client Alerts? This will SMS each client's contactPhone whenever a new appointment lands in the master sheet for them. On first-enable, every existing sheet row is marked 'already-handled' so historical bookings won't fire. Proceed?`,
      )
      if (!ok) return
    }
    updateMutation.mutate({ enabled: next })
  }

  function handleSaveSender() {
    const trimmed = senderDraft.trim()
    updateMutation.mutate({ senderPhone: trimmed.length > 0 ? trimmed : null })
  }

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-muted p-2 bg-muted">
          <PhoneIcon className="h-5 w-5 text-foreground/80" />
        </div>
        <div className="flex-1">
          <h3 className="text-base font-semibold">Client Alerts (SMS)</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Sends each client an SMS with the same details that go to
            their Slack channel, whenever a new appointment lands in
            the master sheet for them. Recipient is taken from each
            client&apos;s <code>contactPhone</code> — set on{' '}
            <a href="/clients" className="underline">/clients</a>. Cron
            ticks every 5 minutes; first-enable backfills historical
            rows as &quot;already-handled&quot; so existing bookings
            won&apos;t fire.
          </p>
        </div>
      </div>

      {configQuery.isError && (
        <div className="mt-4">
          <Alert variant="error">
            <div className="font-medium">Couldn&apos;t load config</div>
            <div className="mt-1 text-xs">
              {(configQuery.error as Error).message}
            </div>
          </Alert>
        </div>
      )}

      {/* Master toggle */}
      <div className="mt-5 flex flex-wrap items-center justify-between rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background gap-2">
        <div>
          <p className="text-sm font-medium">Master enable</p>
          <p className="text-xs text-muted-foreground">
            {enabled
              ? 'Cron is sending SMS to clients with a contactPhone configured.'
              : 'Off — cron logs the heartbeat but sends nothing.'}
          </p>
        </div>
        <button
          type="button"
          disabled={configQuery.isLoading || updateMutation.isPending}
          onClick={() => handleToggle(!enabled)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50',
            enabled
              ? 'bg-success/15 text-success hover:bg-success/15 text-success'
              : 'bg-muted text-foreground/85 hover:bg-muted bg-surface-muted text-foreground/85',
          )}
        >
          {updateMutation.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : enabled ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              Enabled
            </>
          ) : (
            'Disabled'
          )}
        </button>
      </div>

      {/* Sender phone */}
      <div className="mt-4 rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background">
        <label className="text-sm font-medium">
          Sender phone (optional)
        </label>
        <p className="mt-0.5 text-xs text-muted-foreground">
          E.164 format (e.g. <code>+16038034828</code>). Leave blank to
          fall back to the GHL location&apos;s default. Make sure the
          number is provisioned on the GHL sub-account that the{' '}
          <code>{config?.vaultEntryName ?? 'GHL Genisys Token'}</code>{' '}
          vault entry points to.
        </p>
        <div className="mt-2 flex items-center gap-2">
          <input
            type="text"
            value={senderDraft}
            onChange={(e) => setSenderDraft(e.target.value)}
            placeholder="+16038034828"
            className="flex-1 rounded-md border border-border bg-card px-3 py-1.5 text-sm focus:border-purple-500 focus:outline-none border-border bg-card"
          />
          <button
            type="button"
            disabled={!senderDirty || updateMutation.isPending}
            onClick={handleSaveSender}
            className="rounded-md bg-foreground/80 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-purple-700 disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </div>

      {/* Direct-test send — fire a sample SMS to any number without
          needing to set up a client first. Useful for "make sure my
          GHL config actually works" smoke tests against your own
          phone before flipping the master toggle on. */}
      <DirectTestSendRow />

      {/* Recent activity — answers "did the alert for that booking
          actually go out?" Shows the last 20 ClientAlertDelivery
          rows with their status pill + key context. Lets admin
          tell at a glance whether a missing SMS is in the buffer,
          failed, or was backfilled at first-enable. */}
      <ClientAlertsRecentActivity />

      {/* Per-client status + test buttons */}
      <div className="mt-5">
        <p className="mb-2 eyebrow text-muted-foreground">
          Per-client status
        </p>
        {clientsQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading clients…</p>
        ) : clients.length === 0 ? (
          <p className="text-sm text-muted-foreground">No active clients yet.</p>
        ) : (
          <div className="space-y-2">
            {clients.map((c) => (
              <ClientAlertRow key={c.id} client={c} />
            ))}
          </div>
        )}
      </div>
    </section>
  )
}

/* ------------------------------------------------------------------ */
/*  Recent client-alert deliveries — answers "did it actually fire?"   */
/* ------------------------------------------------------------------ */

type ClientAlertRecentRow = {
  id: string
  status: string
  clientId: string | null
  clientName: string | null
  recipientPhone: string
  customerPhone: string | null
  apptDateTime: string | null
  scheduledFor: string | null
  deliveredAt: string | null
  errorMessage: string | null
  sourceKey: string
  createdAt: string
}

function ClientAlertsRecentActivity() {
  const qc = useQueryClient()
  const query = useQuery<{ rows: ClientAlertRecentRow[] }>({
    queryKey: ['client-alerts-recent'],
    queryFn: async () => {
      const res = await fetch('/api/admin/client-alerts/recent?limit=20')
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to load recent activity')
      }
      return res.json()
    },
    // Refresh every 30s so admin watching the card sees pending → delivered
    // transitions without a manual refresh.
    refetchInterval: 30_000,
  })

  const rows = query.data?.rows ?? []

  const cancelMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/admin/client-alerts/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'cancel' }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to cancel')
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['client-alerts-recent'] })
    },
    onError: (err) => {
      window.alert(`Couldn't cancel: ${(err as Error).message}`)
    },
  })

  // Retry mutation — re-fires a failed alert. Same endpoint as cancel
  // but with action='retry'. Server is admin-gated; the UI also gates
  // by status='failed' so the button only appears on rows where it
  // makes sense.
  const retryMutation = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/admin/client-alerts/${id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'retry' }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Failed to retry')
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['client-alerts-recent'] })
    },
    onError: (err) => {
      window.alert(`Couldn't retry: ${(err as Error).message}`)
    },
  })

  return (
    <div className="mt-5 rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-sm font-medium">Recent activity</p>
          <p className="text-xs text-muted-foreground">
            Last 20 alert attempts. Pending = waiting out the 30-minute
            buffer; delivered = SMS was sent; failed = GHL errored;
            backfilled = pre-existing row marked &quot;already-handled&quot;
            when the master toggle was first flipped on.
          </p>
        </div>
        <button
          type="button"
          onClick={() => query.refetch()}
          disabled={query.isFetching}
          className="inline-flex items-center gap-1 rounded-md border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted disabled:opacity-50 border-border bg-card text-foreground/85 hover:bg-muted"
        >
          {query.isFetching ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <RefreshCw className="h-3 w-3" />
          )}
          Refresh
        </button>
      </div>

      {query.isError && (
        <p className="mt-2 text-xs text-destructive">
          Couldn&apos;t load recent activity:{' '}
          {(query.error as Error).message}
        </p>
      )}

      {query.isLoading ? (
        <div className="mt-3 flex items-center gap-2 text-xs text-muted-foreground">
          <Loader2 className="h-3 w-3 animate-spin" />
          Loading…
        </div>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-xs text-muted-foreground">
          No alert deliveries yet. The first booking after enabling the
          master toggle will show up here.
        </p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {rows.map((r) => (
            <li
              key={r.id}
              className="flex flex-col gap-1 rounded-md border border-border bg-card px-3 py-2 text-xs border-border bg-card sm:flex-row sm:items-center sm:gap-3"
            >
              <ClientAlertStatusPill status={r.status} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="font-medium">
                    {r.clientName ?? '(unrouted)'}
                  </span>
                  <span className="text-muted-foreground/70">·</span>
                  <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                    {r.recipientPhone || '—'}
                  </span>
                </div>
                <div className="text-[11px] text-muted-foreground">
                  {r.apptDateTime
                    ? `Appt ${formatShortDateTime(r.apptDateTime)}`
                    : 'No appt time'}
                  {r.status === 'pending' && r.scheduledFor && (
                    <>
                      {' · '}fires {formatShortDateTime(r.scheduledFor)}
                    </>
                  )}
                  {r.status === 'delivered' && r.deliveredAt && (
                    <>
                      {' · '}sent {formatShortDateTime(r.deliveredAt)}
                    </>
                  )}
                  {r.errorMessage && (
                    <>
                      {' · '}
                      <span className="text-destructive">
                        {r.errorMessage}
                      </span>
                    </>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {r.status === 'pending' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (
                        window.confirm(
                          `Cancel this pending alert to ${r.clientName ?? 'the client'} at ${r.recipientPhone}? It will not fire.`,
                        )
                      ) {
                        cancelMutation.mutate(r.id)
                      }
                    }}
                    disabled={cancelMutation.isPending}
                    className="inline-flex items-center gap-1 rounded-md border border-destructive/30 bg-card px-2 py-1 text-[10px] font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50 border-destructive/30 bg-card text-destructive hover:bg-destructive/10"
                  >
                    Cancel
                  </button>
                )}
                {/* Retry: always available except on rows currently
                    mid-send (status='sending'). Force-fires the SMS
                    regardless of the row's current state — the most
                    common use is unsticking a `pending` row whose
                    scheduledFor has passed but the dispatcher hasn't
                    picked up yet. The confirm copy adapts to the
                    current status so admin knows what they're doing. */}
                {r.status !== 'sending' && (
                  <button
                    type="button"
                    onClick={() => {
                      const verb =
                        r.status === 'pending'
                          ? 'Force-fire this pending alert NOW'
                          : r.status === 'delivered'
                            ? 'Re-send this delivered alert (creates a duplicate SMS)'
                            : r.status === 'failed'
                              ? 'Retry this failed alert'
                              : r.status === 'cancelled'
                                ? 'Override the cancel and fire this alert'
                                : r.status === 'skipped'
                                  ? 'Override the skip and fire this alert'
                                  : r.status === 'backfilled'
                                    ? 'Send this backfilled alert (it was previously marked already-handled)'
                                    : 'Force-fire this alert'
                      if (
                        window.confirm(
                          `${verb} to ${r.clientName ?? 'the client'} at ${r.recipientPhone}?`,
                        )
                      ) {
                        retryMutation.mutate(r.id)
                      }
                    }}
                    disabled={
                      retryMutation.isPending && retryMutation.variables === r.id
                    }
                    className="inline-flex items-center gap-1 rounded-md bg-foreground/80 px-2 py-1 text-[10px] font-semibold text-white hover:bg-purple-700 disabled:opacity-50"
                    title={
                      r.status === 'pending'
                        ? "Force-fire this pending alert now (skips the buffer wait + dispatcher tick)."
                        : r.status === 'failed'
                          ? 'Retry the SMS. Re-fetches appointment data first.'
                          : r.status === 'delivered'
                            ? 'Send this SMS again. Will create a duplicate at the carrier.'
                            : 'Force-fire this alert regardless of current status.'
                    }
                  >
                    {retryMutation.isPending && retryMutation.variables === r.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <RefreshCw className="h-3 w-3" />
                    )}
                    {r.status === 'pending' ? 'Fire now' : 'Retry'}
                  </button>
                )}
                <div className="text-[10px] text-muted-foreground/70">
                  logged {formatShortDateTime(r.createdAt)}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function ClientAlertStatusPill({ status }: { status: string }) {
  // Single source of truth for tone-by-status. Mirrors the
  // statuses defined on ClientAlertDelivery in schema.prisma.
  const tone = (() => {
    switch (status) {
      case 'delivered':
        return 'bg-success/15 text-success bg-success/10 text-success'
      case 'pending':
        return 'bg-warning/15 text-warning bg-warning/10 text-warning'
      case 'failed':
        return 'bg-destructive/10 text-destructive bg-destructive/10 text-destructive'
      case 'cancelled':
        return 'bg-muted text-muted-foreground line-through bg-surface-muted text-muted-foreground/70'
      case 'backfilled':
        return 'bg-muted text-muted-foreground bg-surface-muted text-muted-foreground'
      default:
        return 'bg-muted text-muted-foreground bg-surface-muted text-muted-foreground'
    }
  })()
  return (
    <span
      className={cn(
        'inline-flex flex-shrink-0 items-center justify-center rounded-lg px-2 py-0.5 eyebrow',
        tone,
      )}
    >
      {status}
    </span>
  )
}

function formatShortDateTime(iso: string): string {
  const d = new Date(iso)
  if (isNaN(d.getTime())) return iso
  const now = new Date()
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  if (sameDay) {
    return d.toLocaleTimeString(undefined, {
      hour: 'numeric',
      minute: '2-digit',
    })
  }
  const sameYear = d.getFullYear() === now.getFullYear()
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    year: sameYear ? undefined : 'numeric',
  })
}

function DirectTestSendRow() {
  const [phoneDraft, setPhoneDraft] = useState('')
  const testMutation = useMutation({
    mutationFn: async (vars: {
      recipientPhone: string
    }): Promise<{
      ok: true
      clientName: string
      recipientPhone: string
      messageId: string | null
    }> => {
      const res = await fetch('/api/admin/client-alerts/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientPhone: vars.recipientPhone,
          label: 'Test recipient',
          // Server requires explicit confirm for direct-recipient
          // mode so a stale-cookie replay can't fire SMS to attacker-
          // chosen numbers. The window.confirm() in the UI is the
          // human gate; this is the unspoofable server-side counterpart.
          confirm: true,
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Test send failed')
      return data
    },
    onSuccess: (data) => {
      window.alert(
        `Test SMS sent to ${data.recipientPhone}${data.messageId ? ` (GHL messageId: ${data.messageId})` : ''}. Should arrive within ~30 seconds.`,
      )
    },
    onError: (err) => {
      window.alert(`Test SMS failed: ${(err as Error).message}`)
    },
  })

  return (
    <div className="mt-4 rounded-lg border border-border bg-purple-50/40 px-4 py-3 dark:border-purple-900/50 dark:bg-purple-950/20">
      <label className="text-sm font-medium">Test send to a specific number</label>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Fire a sample SMS to any phone using the current GHL config —
        useful for testing against your own number before any client
        is configured. Any common US format works
        (<code>(603) 803-4828</code>, <code>603-803-4828</code>, etc.).
      </p>
      <div className="mt-2 flex items-center gap-2">
        <input
          type="tel"
          value={phoneDraft}
          onChange={(e) => setPhoneDraft(e.target.value)}
          placeholder="(603) 803-4828"
          className="flex-1 rounded-md border border-border bg-card px-3 py-1.5 text-sm focus:border-purple-500 focus:outline-none border-border bg-card"
        />
        <button
          type="button"
          disabled={!phoneDraft.trim() || testMutation.isPending}
          onClick={() => {
            const trimmed = phoneDraft.trim()
            if (!trimmed) return
            if (
              window.confirm(
                `Send a test SMS to ${trimmed} from your GHL number? This will burn one message segment.`,
              )
            ) {
              testMutation.mutate({ recipientPhone: trimmed })
            }
          }}
          className="inline-flex items-center gap-1 rounded-md bg-foreground/80 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-purple-700 disabled:opacity-50"
        >
          {testMutation.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <PhoneIcon className="h-3 w-3" />
          )}
          Send test
        </button>
      </div>
    </div>
  )
}

function ClientAlertRow({ client }: { client: ClientForRouting }) {
  const hasPhone = !!client.contactPhone?.trim()
  const testMutation = useMutation({
    mutationFn: async (): Promise<{
      ok: true
      clientName: string
      messageId: string | null
    }> => {
      const res = await fetch('/api/admin/client-alerts/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientId: client.id }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Test send failed')
      return data
    },
    onSuccess: (data) => {
      window.alert(
        `Test SMS sent to ${data.clientName}${data.messageId ? ` (GHL messageId: ${data.messageId})` : ''}. Check the phone — should arrive within ~30 seconds.`,
      )
    },
    onError: (err) => {
      window.alert(`Test SMS failed: ${(err as Error).message}`)
    },
  })

  return (
    <div className="flex flex-wrap items-center justify-between rounded-md border border-border bg-card px-3 py-2 border-border bg-card gap-2">
      <div className="flex items-center gap-3">
        <span
          className="h-2.5 w-2.5 rounded-full"
          style={{ backgroundColor: client.color }}
          aria-hidden
        />
        <div>
          <p className="text-sm font-medium">{client.name}</p>
          {hasPhone ? (
            <p className="font-mono text-xs text-muted-foreground">
              {client.contactPhone}
            </p>
          ) : (
            <p className="text-xs text-warning">
              No contactPhone — set in /clients to enable alerts
            </p>
          )}
        </div>
      </div>
      <button
        type="button"
        onClick={() => {
          if (
            window.confirm(
              `Send a test SMS to ${client.name} at ${client.contactPhone}?`,
            )
          ) {
            testMutation.mutate()
          }
        }}
        disabled={!hasPhone || testMutation.isPending}
        className="inline-flex items-center gap-1 rounded-md border border-border px-2 py-1 text-[11px] font-medium text-muted-foreground transition hover:bg-muted disabled:opacity-50 border-border text-foreground/85 hover:bg-muted"
        title={
          hasPhone
            ? 'Send a sample SMS using the current Client Alerts config.'
            : 'Add a contactPhone for this client first.'
        }
      >
        {testMutation.isPending ? (
          <Loader2 className="h-3 w-3 animate-spin" />
        ) : (
          <PhoneIcon className="h-3 w-3" />
        )}
        Send test SMS
      </button>
    </div>
  )
}

function ClientRoutingRow({
  client,
  channels,
  channelsLoading,
  onSaved,
}: {
  client: ClientForRouting
  channels: SlackChannelOption[]
  channelsLoading: boolean
  onSaved: () => void
}) {
  const [draftId, setDraftId] = useState<string>(client.slackChannelId ?? '')
  // Whether the local draft differs from what's persisted on the
  // client record. Drives the Save button's enabled state without
  // forcing every render to do array work.
  const dirty = (client.slackChannelId ?? '') !== draftId

  // Pre-suggest a channel when none is set yet — best-effort
  // fuzzy-match the client name against the channel list. Eth's three
  // channels are exact-name matches (`spring-solar` etc.) so this
  // hits on first load and the admin just confirms with Save.
  const suggestion =
    !client.slackChannelId && channels.length > 0
      ? findBestChannelMatch(client.name, channels)
      : null

  const saveMutation = useMutation({
    mutationFn: async (payload: {
      slackChannelId: string | null
      slackChannelName: string | null
    }) => {
      const res = await fetch(`/api/clients/${client.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Save failed')
      }
      return res.json()
    },
    onSuccess: () => onSaved(),
  })

  const testMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/admin/slack-delivery/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          channelId: draftId,
          clientName: client.name,
        }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Test post failed')
      }
      return res.json()
    },
  })

  const undoMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/admin/slack-delivery/undo', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ clientId: client.id, sinceHoursAgo: 24 }),
      })
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Undo failed')
      }
      return res.json() as Promise<{
        found: number
        deletedFromSlack: number
        ledgerUpdated: number
        errors: string[]
      }>
    },
  })

  function handleSave() {
    if (!draftId) {
      saveMutation.mutate({ slackChannelId: null, slackChannelName: null })
      return
    }
    const picked = channels.find((ch) => ch.id === draftId)
    saveMutation.mutate({
      slackChannelId: draftId,
      slackChannelName: picked?.name ?? null,
    })
  }

  function handleAcceptSuggestion() {
    if (suggestion) setDraftId(suggestion.id)
  }

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border px-3 py-2.5 border-border">
      <span
        className="h-2.5 w-2.5 flex-shrink-0 rounded-full"
        style={{ backgroundColor: client.color }}
        aria-hidden
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{client.name}</span>
          {client.state && (
            <span className="text-[11px] text-muted-foreground">{client.state}</span>
          )}
          {client.lifecycle !== 'active' && (
            <span
              className={cn(
                'rounded px-1.5 py-0.5 eyebrow',
                client.lifecycle === 'paused' &&
                  'bg-warning/15 text-warning bg-warning/15 text-warning',
                client.lifecycle === 'onboarding' &&
                  'bg-primary-soft text-primary bg-primary-soft text-primary'
              )}
            >
              {client.lifecycle}
            </span>
          )}
        </div>
        {client.slackChannelId && client.slackChannelName && (
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Currently routes to{' '}
            <span className="font-mono">#{client.slackChannelName}</span>
          </p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          value={draftId}
          onChange={(e) => setDraftId(e.target.value)}
          disabled={channelsLoading || channels.length === 0}
          className="rounded-md border border-border bg-card px-2.5 py-1.5 text-sm focus:border-primary/50 focus:outline-none disabled:opacity-50 border-border bg-card"
        >
          <option value="">— No delivery —</option>
          {channels.map((ch) => (
            <option key={ch.id} value={ch.id}>
              {ch.isPrivate ? '🔒 ' : '#'}
              {ch.name}
            </option>
          ))}
        </select>

        {suggestion && draftId === '' && (
          <button
            type="button"
            onClick={handleAcceptSuggestion}
            className="rounded-md border border-primary/30 bg-primary-soft px-2.5 py-1.5 text-xs font-medium text-primary transition hover:bg-primary-soft border-primary/30 bg-primary-soft text-primary"
            title={`We think this matches #${suggestion.name}`}
          >
            Use #{suggestion.name}
          </button>
        )}

        <button
          type="button"
          onClick={handleSave}
          disabled={!dirty || saveMutation.isPending}
          className={cn(
            'rounded-md px-3 py-1.5 text-xs font-semibold transition',
            dirty
              ? 'bg-foreground text-background hover:bg-foreground/90 disabled:opacity-50'
              : 'border border-border text-muted-foreground/70 border-border'
          )}
        >
          {saveMutation.isPending
            ? 'Saving…'
            : saveMutation.isSuccess && !dirty
              ? 'Saved ✓'
              : 'Save'}
        </button>

        <button
          type="button"
          onClick={() => testMutation.mutate()}
          disabled={
            !draftId ||
            dirty ||
            testMutation.isPending ||
            saveMutation.isPending
          }
          className="rounded-md border border-border px-2.5 py-1.5 text-xs text-muted-foreground transition hover:bg-muted disabled:opacity-50 border-border text-foreground/85 hover:bg-muted"
          title={
            dirty
              ? 'Save your channel choice before sending a test post'
              : 'Send a sample appointment to this channel'
          }
        >
          Test post
        </button>

        {client.slackChannelId && (
          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  `Delete every appointment post the bot sent to #${client.slackChannelName} in the past 24 hours, and re-mark those rows so they don't re-post? This is meant to recover from a misconfiguration — it can't be undone.`
                )
              ) {
                undoMutation.mutate()
              }
            }}
            disabled={undoMutation.isPending}
            className="rounded-md border border-destructive/30 px-2.5 py-1.5 text-xs text-destructive transition hover:bg-destructive/10 disabled:opacity-50 border-destructive/30 text-destructive hover:bg-destructive/10"
            title="Delete the last 24h of bot posts in this channel and re-mark those rows as backfilled"
          >
            {undoMutation.isPending ? 'Cleaning…' : 'Undo last 24h'}
          </button>
        )}
      </div>

      {saveMutation.isError && (
        <div className="basis-full text-xs text-destructive">
          Save failed: {(saveMutation.error as Error).message}
        </div>
      )}
      {testMutation.isError && (
        <div className="basis-full text-xs text-destructive">
          Test failed: {(testMutation.error as Error).message}
        </div>
      )}
      {testMutation.isSuccess && (
        <div className="basis-full text-xs text-success">
          Test post sent. Check the channel to confirm.
        </div>
      )}
      {undoMutation.isError && (
        <div className="basis-full text-xs text-destructive">
          Undo failed: {(undoMutation.error as Error).message}
        </div>
      )}
      {undoMutation.isSuccess && (
        <div className="basis-full text-xs text-success">
          Cleaned up {undoMutation.data.deletedFromSlack} of{' '}
          {undoMutation.data.found} recent posts. Future syncs will skip
          these rows.
        </div>
      )}
    </div>
  )
}

/**
 * Pick the channel whose name most closely resembles the client name.
 * Strips punctuation/whitespace from both sides and looks for either
 * an exact match (best) or substring containment (acceptable). Returns
 * null if no match is confident enough — better to leave the dropdown
 * empty than to pre-fill the wrong channel.
 */
function findBestChannelMatch(
  clientName: string,
  channels: SlackChannelOption[]
): SlackChannelOption | null {
  const normalize = (s: string) =>
    s.toLowerCase().replace(/[^a-z0-9]+/g, '')
  const target = normalize(clientName)
  if (!target) return null

  // Exact match wins.
  const exact = channels.find((ch) => normalize(ch.name) === target)
  if (exact) return exact

  // Substring match — channel name contains the client name (or vice
  // versa). Returns the longest-name match so "brighton-capital-solar"
  // wins over "brighton" if both exist.
  const candidates = channels.filter((ch) => {
    const n = normalize(ch.name)
    return n.includes(target) || target.includes(n)
  })
  if (candidates.length === 0) return null
  return candidates.reduce((a, b) =>
    a.name.length >= b.name.length ? a : b
  )
}

/* ------------------------------------------------------------------ */
/*  Solar API usage                                                    */
/*  Lightweight monthly counter so admins can spot runaway billing     */
/* ------------------------------------------------------------------ */

function SolarApiUsageSection() {
  const { data, isLoading } = useQuery<{
    calls: number
    cachedTotal: number
  }>({
    queryKey: ['solar-stats'],
    queryFn: async () => {
      const res = await fetch('/api/admin/solar/stats')
      if (!res.ok) throw new Error('failed')
      return res.json()
    },
    refetchInterval: 60_000,
  })

  // ~$0.10 / call is a conservative upper-bound for the
  // buildingInsights endpoint; actual price is tiered. We label the
  // estimate as "approx" so admins know it's a guideline, not an
  // invoice. Real billing lives in Google Cloud Console.
  const estCost = data ? data.calls * 0.1 : 0
  const monthLabel = new Date().toLocaleDateString('en-US', {
    month: 'long',
    year: 'numeric',
  })

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-warning/15 p-2 bg-warning/15">
          <Sun className="h-5 w-5 text-warning" />
        </div>
        <div className="flex-1">
          <h3 className="text-base font-semibold">Solar API usage</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Tracks Google Solar API calls (Project Sunroof) made from
            the booking form. Each unique address is a billable call;
            repeats hit local cache and cost zero.
          </p>
        </div>
      </div>

      {isLoading ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-lg border border-border px-3 py-2 border-border">
            <p className="eyebrow text-muted-foreground">
              Calls in {monthLabel}
            </p>
            <p className="mt-0.5 text-2xl font-bold tabular-nums">
              {data?.calls ?? 0}
            </p>
          </div>
          <div className="rounded-lg border border-border px-3 py-2 border-border">
            <p className="eyebrow text-muted-foreground">
              Approx cost
            </p>
            <p className="mt-0.5 text-2xl font-bold tabular-nums">
              ${estCost.toFixed(2)}
            </p>
            <p className="text-[10px] text-muted-foreground">
              ~$0.10/call estimate
            </p>
          </div>
          <div className="rounded-lg border border-border px-3 py-2 border-border">
            <p className="eyebrow text-muted-foreground">
              Cached addresses
            </p>
            <p className="mt-0.5 text-2xl font-bold tabular-nums">
              {data?.cachedTotal ?? 0}
            </p>
            <p className="text-[10px] text-muted-foreground">
              future re-checks free
            </p>
          </div>
        </div>
      )}

      <p className="mt-3 text-[11px] text-muted-foreground">
        Set a Google Cloud{' '}
        <a
          href="https://console.cloud.google.com/billing"
          target="_blank"
          rel="noreferrer"
          className="underline underline-offset-2 hover:text-primary"
        >
          billing alert
        </a>{' '}
        for the authoritative spend cap. The numbers here are derived
        from the cache table — accurate for this Hub instance, but
        Google&apos;s console is the source of truth for charges.
      </p>
    </section>
  )
}

function TwilioTestSection() {
  const [to, setTo] = useState('')
  const [body, setBody] = useState('Test from Genisys Hub — if you see this, the vault→Twilio path is working.')

  const mutation = useMutation({
    mutationFn: async (params: { to: string; body: string }) => {
      const res = await fetch('/api/sms/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(params),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Send failed')
      return data as { ok: true; sid: string; status: string; from: string }
    },
  })

  function submit(e: React.FormEvent) {
    e.preventDefault()
    mutation.mutate({ to: to.trim(), body: body.trim() })
  }

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-center gap-3 mb-1">
        <MessageSquare className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">Twilio — Send test SMS</h3>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        Uses <code className="text-xs bg-surface-muted px-1 py-0.5 rounded">Twilio Account SID</code>{' '}
        and <code className="text-xs bg-surface-muted px-1 py-0.5 rounded">Twilio Auth Token</code>{' '}
        from the vault. On the trial plan, the destination number must be verified in the Twilio console.
      </p>

      <form onSubmit={submit} className="space-y-4">
        <div>
          <label className="mb-1.5 block text-sm font-medium">To (E.164 format)</label>
          <input
            type="tel"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            placeholder="+16035026226"
            required
            className="w-full rounded-md border border-border px-3 py-2 text-sm font-mono focus:border-primary/50 focus:outline-none border-border bg-background"
          />
          <p className="mt-1 text-xs text-muted-foreground/70">
            Include the <code>+</code> and country code. Ethan: <code>+16035026226</code>. Alex: <code>+16034185315</code>.
          </p>
        </div>

        <div>
          <label className="mb-1.5 block text-sm font-medium">Message</label>
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            rows={3}
            required
            className="w-full rounded-md border border-border px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
          />
          <p className="mt-1 text-xs text-muted-foreground/70">
            {body.length} / 1600 characters. Trial messages are prefixed with &quot;Sent from your Twilio trial account -&quot;.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={mutation.isPending || !to || !body}
            className="inline-flex items-center gap-2 rounded-md bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
          >
            <Send className="h-4 w-4" />
            {mutation.isPending ? 'Sending…' : 'Send test SMS'}
          </button>
        </div>
      </form>

      {mutation.isSuccess && (
        <Alert variant="success">
          <div className="font-medium">Sent.</div>
          <div className="text-xs mt-1 space-y-0.5">
            <div>Message SID: <code className="text-xs">{mutation.data.sid}</code></div>
            <div>Status: <code className="text-xs">{mutation.data.status}</code></div>
            <div>From: <code className="text-xs">{mutation.data.from}</code></div>
          </div>
        </Alert>
      )}

      {mutation.isError && (
        <Alert variant="error">
          <div className="font-medium">Failed to send</div>
          <div className="text-xs mt-1">{(mutation.error as Error).message}</div>
        </Alert>
      )}
    </section>
  )
}

function ComingSoonSection() {
  return (
    <section className="rounded-xl border border-border bg-surface-muted p-6 border-border bg-background/50">
      <h3 className="font-semibold mb-2">Coming next</h3>
      <ul className="space-y-2 text-sm text-muted-foreground">
        <li>• Connect additional Gmail accounts (alex@, ethan@leadgenisys.com)</li>
        <li>• Register each GHL sub-account with its token mapping</li>
        <li>• Per-user morning brief schedule (time of day + what to include)</li>
        <li>• Connect Trustware Google Calendar (OAuth or iCal URL)</li>
        <li>• Team member management (roles, access)</li>
      </ul>
    </section>
  )
}

/**
 * Admin-only one-off migrations against the master appointments sheet.
 * Each migration is its own self-contained row with its own mutation +
 * result feedback so running one doesn't clobber another's status.
 */
function SheetMaintenanceSection() {
  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-center gap-3 mb-1">
        <FileSpreadsheet className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">Sheet maintenance (admin)</h3>
      </div>
      <p className="text-sm text-muted-foreground mb-4">
        One-off migrations on the master appointments spreadsheet. Safe to
        re-run — each action skips tabs that are already up to date.
      </p>

      <div className="space-y-3">
        <SheetMigrationRow
          title='Add "Client" column to every tab'
          description="Appends a Client header to each tab so new bookings record which Genisys client (Brighton / Spring / Energy Upgrade) they're for. Existing rows keep a blank cell under it until edited."
          endpoint="/api/admin/sheets/migrate-client-column"
          columnLabel="Client"
        />
        <SheetMigrationRow
          title='Add "Agent Name" + "Agent Email" columns'
          description="Adds two columns so when call-center agents start booking through the Hub CRM, their name and email get preserved on the Master Table rollup. Without these the rollup writer drops the agent fields silently."
          endpoint="/api/admin/sheets/migrate-agent-columns"
          columnLabel="Agent"
        />
        <SheetMigrationRow
          title='Add "Sitdown" column (was "Sent to Client?")'
          description='Adds the column that powers the Yes / No / Unassigned select on Master Tracker — used by admin to mark whether the client actually met with the customer (qualified appointment). The internal sheet column header is still "Sent to Client?" for backward compatibility; the canonical alias also matches "Sitdown" so admin can rename the header without breaking the sync.'
          endpoint="/api/admin/sheets/migrate-sent-to-client-column"
          columnLabel="Sitdown"
        />
        <BackfillLoggedAtRow />
        <ReconcileMissingRow />
      </div>

      <AppsScriptSnippet />
    </section>
  )
}

/**
 * Reconcile the gap between the DB Appointment table and the master
 * sheet. Surfaces the count of DB rows missing from the sheet (the
 * source of the "/clients shows 25 booked but master tracker shows
 * 21" confusion) and lets admin one-click retry the sync for all of
 * them.
 */
function ReconcileMissingRow() {
  type MissingResponse = {
    counts: {
      total: number
      neverSynced: number
      syncFailed: number
      sheetRowMissing: number
    }
    sample: Array<{
      id: string
      customerName: string
      customerPhone: string
      apptDateTime: string
      clientName: string | null
      reason: 'never-synced' | 'sync-failed' | 'sheet-row-missing'
      syncError: string | null
    }>
  }
  const qc = useQueryClient()
  const lookup = useQuery<MissingResponse>({
    queryKey: ['sheets-missing-from-sheet'],
    queryFn: async () => {
      const res = await fetch('/api/admin/sheets/missing-from-sheet')
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Lookup failed')
      return data
    },
  })

  const reconcile = useMutation({
    mutationFn: async (): Promise<{
      ok: true
      attempted: number
      succeeded: number
      failed: number
      failures: { id: string; customerName: string; error: string }[]
    }> => {
      const res = await fetch('/api/admin/sheets/reconcile-missing', {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Reconcile failed')
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['sheets-missing-from-sheet'] })
      // /clients counts feed off the same data, so refresh those too
      // — the gap should close immediately for any rows that synced.
      qc.invalidateQueries({ queryKey: ['clients-with-counts'] })
    },
  })

  const counts = lookup.data?.counts
  const total = counts?.total ?? 0

  return (
    <div>
      <div className="flex items-start justify-between gap-4 rounded-md border border-border p-4 border-border">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Wrench className="h-4 w-4 text-muted-foreground/70" />
            Reconcile DB ↔ master sheet
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Finds Appointments in the database that don&apos;t have a
            matching row in the master sheet — sync failures, never-
            synced rows, and rows that were deleted from the sheet
            directly. Re-runs the sheet sync for each one. Source of
            truth for the &quot;/clients shows 25 booked but master
            tracker shows 21&quot; gap.
          </p>
          {lookup.isLoading ? (
            <p className="mt-2 text-xs text-muted-foreground">Checking…</p>
          ) : lookup.isError ? (
            <p className="mt-2 text-xs text-destructive">
              Couldn&apos;t check: {(lookup.error as Error).message}
            </p>
          ) : counts ? (
            total === 0 ? (
              <p className="mt-2 text-xs text-success">
                ✓ No gap — every DB appointment has a matching sheet row.
              </p>
            ) : (
              <p className="mt-2 text-xs">
                <span className="font-semibold text-warning">
                  {total} DB row{total === 1 ? '' : 's'} missing from sheet
                </span>
                <span className="text-muted-foreground">
                  {' '}
                  ({counts.neverSynced} never synced, {counts.syncFailed}{' '}
                  sync failed, {counts.sheetRowMissing} sheet row deleted)
                </span>
              </p>
            )
          ) : null}
        </div>
        <button
          type="button"
          onClick={() => reconcile.mutate()}
          disabled={reconcile.isPending || total === 0}
          className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-md bg-foreground px-3 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
          title={
            total === 0
              ? 'Nothing to reconcile.'
              : `Retry the sheet sync for ${total} row${total === 1 ? '' : 's'}.`
          }
        >
          {reconcile.isPending
            ? 'Reconciling…'
            : total > 0
              ? `Reconcile ${total}`
              : 'Reconcile'}
        </button>
      </div>

      {/* Sample list — shows the first few missing rows so admin can
          eyeball what's about to be retried. Only renders when there's
          a gap. */}
      {!lookup.isLoading && counts && counts.total > 0 && lookup.data && (
        <div className="mt-2 rounded-md border border-border bg-surface-muted px-4 py-3 text-xs border-border bg-background">
          <p className="mb-2 font-medium text-muted-foreground">
            Sample (first {Math.min(lookup.data.sample.length, 25)} of {counts.total}):
          </p>
          <div className="space-y-1">
            {lookup.data.sample.map((m) => (
              <div
                key={m.id}
                className="flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1">
                  <span className="font-medium">{m.customerName}</span>
                  {m.clientName && (
                    <span className="text-muted-foreground"> · {m.clientName}</span>
                  )}
                  <span className="text-muted-foreground">
                    {' · '}
                    {new Date(m.apptDateTime).toLocaleString('en-US')}
                  </span>
                </div>
                <span
                  className={cn(
                    'rounded-md px-2 py-0.5 text-[10px] font-semibold',
                    m.reason === 'sync-failed' &&
                      'bg-destructive/10 text-destructive bg-destructive/10 text-destructive',
                    m.reason === 'never-synced' &&
                      'bg-warning/15 text-warning bg-warning/15 text-warning',
                    m.reason === 'sheet-row-missing' &&
                      'bg-muted text-foreground/85 bg-surface-muted text-foreground/85',
                  )}
                  title={m.syncError ?? undefined}
                >
                  {m.reason}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {reconcile.isSuccess && (
        <Alert
          variant={reconcile.data.failed === 0 ? 'success' : 'error'}
        >
          <div className="font-medium">
            Reconcile complete — <code>{reconcile.data.succeeded}</code> of{' '}
            <code>{reconcile.data.attempted}</code> succeeded
            {reconcile.data.failed > 0 && (
              <>
                , <code>{reconcile.data.failed}</code> still failing
              </>
            )}
            .
          </div>
          {reconcile.data.failures.length > 0 && (
            <div className="mt-1 space-y-0.5 text-xs">
              {reconcile.data.failures.slice(0, 5).map((f) => (
                <div key={f.id}>
                  {f.customerName}:{' '}
                  <span className="text-destructive">{f.error}</span>
                </div>
              ))}
              {reconcile.data.failures.length > 5 && (
                <div className="text-muted-foreground">
                  …{reconcile.data.failures.length - 5} more (check Render
                  logs for the rest)
                </div>
              )}
            </div>
          )}
        </Alert>
      )}
    </div>
  )
}

/**
 * Backfill row — separate from SheetMigrationRow because the result
 * shape is different (per-tab row counts, no header-style stuff).
 */
function BackfillLoggedAtRow() {
  const mutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/admin/sheets/backfill-logged-at', {
        method: 'POST',
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Backfill failed')
      return data as {
        ok: true
        spreadsheetId: string
        tabsBackfilled: Array<{ tab: string; rowsStamped: number }>
        tabsSkipped: Array<{ tab: string; reason: string }>
        stamp: string
      }
    },
  })

  const totalStamped =
    mutation.data?.tabsBackfilled.reduce((s, t) => s + t.rowsStamped, 0) ?? 0

  return (
    <div>
      <div className="flex items-start justify-between gap-4 rounded-md border border-border p-4 border-border">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Wrench className="h-4 w-4 text-muted-foreground/70" />
            Backfill blank &quot;Logged At&quot; cells
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Stamps every row that has a customer name but no Logged At
            value with the current timestamp. Only touches blank cells —
            existing values stay put. Honest caveat: the stamp is the
            time of the backfill, not the (unknowable) original time
            the row was added. Use the Apps Script below to auto-stamp
            future manual entries the moment they&apos;re typed.
          </p>
        </div>
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
          className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-md bg-foreground px-3 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
        >
          {mutation.isPending ? 'Running…' : 'Run'}
        </button>
      </div>

      {mutation.isSuccess && (
        <Alert variant="success">
          <div className="font-medium">
            Backfill complete — stamped <code>{totalStamped}</code> row
            {totalStamped === 1 ? '' : 's'} with{' '}
            <code className="text-xs">{mutation.data.stamp}</code>.
          </div>
          <div className="text-xs mt-1 space-y-0.5">
            {mutation.data.tabsBackfilled
              .filter((t) => t.rowsStamped > 0)
              .map((t) => (
                <div key={t.tab}>
                  {t.tab}: <code>{t.rowsStamped}</code> stamped
                </div>
              ))}
            {mutation.data.tabsSkipped.length > 0 && (
              <div className="mt-1 text-muted-foreground">
                Skipped: {mutation.data.tabsSkipped
                  .map((s) => `${s.tab} (${s.reason})`)
                  .join(', ')}
              </div>
            )}
          </div>
        </Alert>
      )}

      {mutation.isError && (
        <Alert variant="error">
          <div className="font-medium">Backfill failed</div>
          <div className="text-xs mt-1">{(mutation.error as Error).message}</div>
        </Alert>
      )}
    </div>
  )
}

/**
 * One-time setup snippet for the call center — paste this Apps
 * Script into the master spreadsheet (Extensions → Apps Script) and
 * every manual row addition / edit auto-stamps the Logged At column
 * the moment the customer name lands. After this is installed, the
 * backfill button above is only needed for legacy rows.
 */
function AppsScriptSnippet() {
  const [copied, setCopied] = useState(false)
  const SCRIPT = `/**
 * Auto-stamp "Logged At" on the master appointments sheet whenever
 * a row gets a Customer Name typed in. Idempotent: only stamps if
 * Logged At is currently blank, so editing other cells later
 * doesn't overwrite the original timestamp.
 *
 * Setup:
 *   1. In the master spreadsheet, open Extensions → Apps Script.
 *   2. Replace the contents of Code.gs with this whole block.
 *   3. Save (disk icon). The trigger registers automatically.
 *   4. (First save only) authorize the script when prompted.
 */
function onEdit(e) {
  if (!e || !e.range) return;
  var sheet = e.range.getSheet();
  var headerRow = 1;
  var headers = sheet.getRange(headerRow, 1, 1, sheet.getLastColumn())
    .getValues()[0]
    .map(function (h) { return String(h || '').toLowerCase().replace(/[^a-z0-9]/g, ''); });
  var customerNameCol = -1;
  var loggedAtCol = -1;
  headers.forEach(function (h, i) {
    if (h === 'customername' || h === 'customer' || h === 'name') customerNameCol = i + 1;
    if (h === 'loggedat' || h === 'logged' || h === 'timestamp' || h === 'createdat') loggedAtCol = i + 1;
  });
  if (customerNameCol < 0 || loggedAtCol < 0) return;
  // Stamp the row that was just edited (could be any cell on that row).
  var row = e.range.getRow();
  if (row <= headerRow) return;
  var customerName = sheet.getRange(row, customerNameCol).getValue();
  if (!customerName || String(customerName).trim() === '') return;
  var loggedCell = sheet.getRange(row, loggedAtCol);
  if (loggedCell.getValue()) return; // already stamped — leave alone
  loggedCell.setValue(new Date());
  loggedCell.setNumberFormat('M/d/yyyy h:mm:ss am/pm');
}`

  function copyScript() {
    navigator.clipboard.writeText(SCRIPT).then(
      () => {
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      },
      () => {
        // ignore — clipboard API failure is rare and the textarea
        // is selectable for manual copy as a fallback.
      }
    )
  }

  return (
    <details className="mt-4 rounded-md border border-border p-4 border-border">
      <summary className="cursor-pointer text-sm font-medium">
        Auto-stamp Logged At for manual sheet entries (Apps Script)
      </summary>
      <p className="mt-2 text-xs text-muted-foreground">
        Paste this into <em>Extensions → Apps Script</em> on the master
        spreadsheet. After saving + authorizing once, every row the call
        center types will get a Logged At timestamp the moment the
        customer name is entered. Idempotent — never overwrites an
        existing value.
      </p>
      <div className="mt-3 flex items-start gap-2">
        <textarea
          readOnly
          value={SCRIPT}
          className="flex-1 h-48 rounded-md border border-border bg-surface-muted p-3 font-mono text-[11px] border-border bg-background"
          onClick={(e) => (e.currentTarget as HTMLTextAreaElement).select()}
        />
        <button
          type="button"
          onClick={copyScript}
          className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-md border border-border bg-card px-3 py-2 text-xs font-medium hover:bg-muted border-border bg-card hover:bg-muted"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
    </details>
  )
}

type SheetMigrationResult = {
  ok: true
  spreadsheetId: string
  tabsUpdated: string[]
  tabsAlreadyHad: string[]
  tabsNoHeader: string[]
  tablesExtended: string[]
  headersStyled: string[]
}

/**
 * One row in the Sheet Maintenance card: a labeled "Run" button paired
 * with its own success/error feedback. Each instance owns its own
 * mutation hook so adjacent rows don't share status.
 */
function SheetMigrationRow({
  title,
  description,
  endpoint,
  columnLabel,
}: {
  title: string
  description: string
  endpoint: string
  /** Used in the success message ("Tables extended to include {columnLabel}"). */
  columnLabel: string
}) {
  const mutation = useMutation({
    mutationFn: async () => {
      const res = await fetch(endpoint, { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Migration failed')
      return data as SheetMigrationResult
    },
  })

  return (
    <div>
      <div className="flex items-start justify-between gap-4 rounded-md border border-border p-4 border-border">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Wrench className="h-4 w-4 text-muted-foreground/70" />
            {title}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{description}</p>
        </div>
        <button
          type="button"
          onClick={() => mutation.mutate()}
          disabled={mutation.isPending}
          className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-md bg-foreground px-3 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
        >
          {mutation.isPending ? 'Running…' : 'Run'}
        </button>
      </div>

      {mutation.isSuccess && (
        <Alert variant="success">
          <div className="font-medium">Migration complete.</div>
          <div className="text-xs mt-1 space-y-0.5">
            <div>
              Headers added on:{' '}
              <code className="text-xs">{mutation.data.tabsUpdated.length}</code>
              {mutation.data.tabsUpdated.length > 0 &&
                ` (${mutation.data.tabsUpdated.join(', ')})`}
            </div>
            <div>
              Already had the column(s):{' '}
              <code className="text-xs">{mutation.data.tabsAlreadyHad.length}</code>
            </div>
            <div>
              Tables extended to include {columnLabel}:{' '}
              <code className="text-xs">{mutation.data.tablesExtended.length}</code>
              {mutation.data.tablesExtended.length > 0 &&
                ` (${mutation.data.tablesExtended.join(', ')})`}
            </div>
            <div>
              Headers styled to match neighbors:{' '}
              <code className="text-xs">{mutation.data.headersStyled.length}</code>
              {mutation.data.headersStyled.length > 0 &&
                ` (${mutation.data.headersStyled.join(', ')})`}
            </div>
            <div>
              Skipped (no header row detected):{' '}
              <code className="text-xs">{mutation.data.tabsNoHeader.length}</code>
            </div>
          </div>
        </Alert>
      )}

      {mutation.isError && (
        <Alert variant="error">
          <div className="font-medium">Migration failed</div>
          <div className="text-xs mt-1">{(mutation.error as Error).message}</div>
        </Alert>
      )}
    </div>
  )
}

function Alert({
  variant,
  children,
}: {
  variant: 'success' | 'error'
  children: React.ReactNode
}) {
  const styles =
    variant === 'success'
      ? 'border-success/30 bg-success/15 text-success border-success/30 bg-success/15 text-success'
      : 'border-destructive/30 bg-destructive/10 text-destructive border-destructive/30 bg-destructive/10 text-destructive'

  const Icon = variant === 'success' ? Check : AlertCircle

  return (
    <div className={cn('mt-4 flex items-start gap-3 rounded-md border p-3 text-sm', styles)}>
      <Icon className="h-4 w-4 mt-0.5 flex-shrink-0" />
      <div>{children}</div>
    </div>
  )
}

/** Compact timezone label (e.g. "ET", "PT") for the schedule row. */
function shortTz(tz: string): string {
  const map: Record<string, string> = {
    'America/New_York': 'ET',
    'America/Chicago': 'CT',
    'America/Denver': 'MT',
    'America/Phoenix': 'MST',
    'America/Los_Angeles': 'PT',
    'America/Anchorage': 'AKT',
    'Pacific/Honolulu': 'HT',
    UTC: 'UTC',
  }
  return map[tz] || tz
}

// ============================================================================
// Appointment SMS reminders — master toggle, per-client templates,
// recent log. The data + cron live in lib/reminders.ts; this section
// is just the admin-facing surface to configure + observe it.
// ============================================================================

type ReminderConfig = {
  enabled: boolean
  vaultEntryName: string
  lookaheadDays: number
  quietHoursStart: string
  quietHoursEnd: string
  senderPhone: string | null
  confirmationEnabled: boolean
  updatedAt: string
}

type TemplateCell = {
  type: ReminderType
  body: string
  enabled: boolean
  source: 'client' | 'global' | 'default'
}

type TemplateRow = {
  clientId: string | null
  clientName: string
  color: string
  state: string | null
  cells: TemplateCell[]
}

type ReminderLogEntry = {
  id: string
  reminderType: string
  scheduledFor: string
  status: string
  sentAt: string | null
  errorMessage: string | null
  customerName: string
  customerPhone: string
  apptDateTime: string
  clientName: string | null
  client: { id: string; name: string; color: string } | null
  messageBody: string | null
}

/* ------------------------------------------------------------------ */
/*  Secondary Sheets — partner-call-center sheet registry              */
/* ------------------------------------------------------------------ */

type SecondarySheet = {
  id: string
  spreadsheetId: string
  tabTitle: string
  clientId: string | null
  columnMappingKey: string
  enabled: boolean
  label: string | null
  createdAt: string
  updatedAt: string
  client: { id: string; name: string } | null
}

function SecondarySheetsSection() {
  const qc = useQueryClient()
  const sheetsQuery = useQuery<{ sheets: SecondarySheet[] }>({
    queryKey: ['secondary-sheets'],
    queryFn: async () => {
      const res = await fetch('/api/admin/secondary-sheets')
      if (!res.ok) throw new Error('Failed to load partner sheets')
      return res.json()
    },
  })
  const clientsQuery = useQuery<{ clients: ClientForRouting[] }>({
    queryKey: ['clients-for-routing'],
    queryFn: async () => {
      const res = await fetch('/api/clients?include=routable')
      if (!res.ok) throw new Error('Failed to load clients')
      return res.json()
    },
  })
  const sheets = sheetsQuery.data?.sheets ?? []
  const clients = clientsQuery.data?.clients ?? []

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-muted p-2 bg-muted">
          <FileSpreadsheet className="h-5 w-5 text-foreground/80" />
        </div>
        <div className="flex-1">
          <h3 className="text-base font-semibold">Partner sheets</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Register additional Google Sheets that partner call centers
            (Yassin&apos;s team, etc.) use to log appointments. Each sheet
            is hard-attributed to a single client — every row in it gets
            treated as belonging to that client. Customer reminders,
            client SMS alerts, and Slack channel posts fire just like
            they do for the primary master sheet. Mary&apos;s Master
            Tracker hides these rows; you and Ethan see them with a
            &quot;partner&quot; badge.
          </p>
          <p className="mt-2 text-xs text-muted-foreground">
            Make sure each sheet is shared with{' '}
            <code className="rounded bg-muted px-1 bg-surface-muted">
              alex@leadgenisys.com
            </code>{' '}
            (Viewer access is enough). Tab name defaults to{' '}
            <code className="rounded bg-muted px-1 bg-surface-muted">
              Sheet1
            </code>{' '}
            — if the partner renamed it, we auto-fall-back to the first
            visible tab, so you usually don&apos;t have to touch it.
          </p>
        </div>
      </div>

      <div className="mt-5 space-y-2">
        {sheetsQuery.isLoading ? (
          <p className="text-sm text-muted-foreground">Loading registered sheets…</p>
        ) : sheets.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground border-border">
            No partner sheets registered yet. Add one below.
          </p>
        ) : (
          sheets.map((s) => (
            <SecondarySheetRow
              key={s.id}
              sheet={s}
              clients={clients}
              onChanged={() => {
                qc.invalidateQueries({ queryKey: ['secondary-sheets'] })
              }}
            />
          ))
        )}
      </div>

      <div className="mt-6 border-t border-border-soft pt-5 border-border">
        <h4 className="mb-3 text-sm font-semibold">Add a sheet</h4>
        <SecondarySheetCreateForm
          clients={clients}
          disabled={clientsQuery.isLoading}
          onCreated={() => {
            qc.invalidateQueries({ queryKey: ['secondary-sheets'] })
          }}
        />
      </div>
    </section>
  )
}

function SecondarySheetRow({
  sheet,
  clients,
  onChanged,
}: {
  sheet: SecondarySheet
  clients: ClientForRouting[]
  onChanged: () => void
}) {
  const [error, setError] = useState<string | null>(null)

  const patch = useMutation({
    mutationFn: async (data: Partial<SecondarySheet>) => {
      const res = await fetch(`/api/admin/secondary-sheets/${sheet.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(data),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Failed to update')
      return json
    },
    onSuccess: () => {
      setError(null)
      onChanged()
    },
    onError: (err) => setError((err as Error).message),
  })

  const remove = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/admin/secondary-sheets/${sheet.id}`, {
        method: 'DELETE',
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Failed to remove')
      return json
    },
    onSuccess: () => {
      setError(null)
      onChanged()
    },
    onError: (err) => setError((err as Error).message),
  })

  const sheetUrl = `https://docs.google.com/spreadsheets/d/${sheet.spreadsheetId}/edit`

  return (
    <div className="rounded-xl border border-border p-3 border-border">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <a
              href={sheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="truncate text-sm font-semibold text-primary hover:underline"
              title={sheet.spreadsheetId}
            >
              {sheet.label || 'Untitled partner sheet'}
            </a>
            {sheet.enabled ? (
              <span className="rounded-md bg-success/15 px-2 py-0.5 text-[10px] font-semibold text-success bg-success/15 text-success">
                Enabled
              </span>
            ) : (
              <span className="rounded-md bg-muted px-2 py-0.5 text-[10px] font-semibold text-muted-foreground bg-surface-muted text-foreground/85">
                Paused
              </span>
            )}
          </div>
          <p className="mt-1 truncate text-[11px] text-muted-foreground">
            <code className="rounded bg-muted px-1 bg-surface-muted">
              {sheet.spreadsheetId}
            </code>{' '}
            · tab <code className="rounded bg-muted px-1 bg-surface-muted">{sheet.tabTitle}</code>
            {' '}· mapping <code className="rounded bg-muted px-1 bg-surface-muted">{sheet.columnMappingKey}</code>
          </p>
        </div>
        <div className="flex flex-shrink-0 items-center gap-2">
          <select
            value={sheet.clientId ?? ''}
            onChange={(e) => patch.mutate({ clientId: e.target.value })}
            disabled={patch.isPending}
            className="rounded-md border border-border bg-card px-2 py-1.5 text-xs disabled:opacity-50 border-border bg-card"
          >
            <option value="" disabled>
              Pick a client…
            </option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => patch.mutate({ enabled: !sheet.enabled })}
            disabled={patch.isPending}
            className="rounded-md border border-border bg-card px-2 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-50 border-border bg-card hover:bg-muted"
            title={sheet.enabled ? 'Pause this sheet (stop ingesting)' : 'Resume ingestion for this sheet'}
          >
            {sheet.enabled ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
          </button>
          <button
            type="button"
            onClick={() => {
              if (
                window.confirm(
                  `Remove this partner sheet? Existing appointment / reminder records stay; the cron just stops reading the sheet.`,
                )
              ) {
                remove.mutate()
              }
            }}
            disabled={remove.isPending}
            className="rounded-md border border-destructive/30 bg-card px-2 py-1.5 text-xs font-medium text-destructive hover:bg-destructive/10 disabled:opacity-50 border-destructive/30 bg-card text-destructive hover:bg-destructive/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
      {error && (
        <div className="mt-2 rounded-md border border-destructive/30 bg-destructive/10 p-2 text-[11px] text-destructive border-destructive/30 bg-destructive/10 text-destructive">
          {error}
        </div>
      )}
    </div>
  )
}

function SecondarySheetCreateForm({
  clients,
  disabled,
  onCreated,
}: {
  clients: ClientForRouting[]
  disabled: boolean
  onCreated: () => void
}) {
  const [spreadsheetUrlOrId, setSpreadsheetUrlOrId] = useState('')
  const [tabTitle, setTabTitle] = useState('Sheet1')
  const [clientId, setClientId] = useState('')
  const [label, setLabel] = useState('')
  const [error, setError] = useState<string | null>(null)

  const create = useMutation({
    mutationFn: async () => {
      // Tolerate pasting a full URL — extract the spreadsheet ID from
      // the path. Saves the admin from having to manually slice it.
      const idMatch = spreadsheetUrlOrId.match(/\/d\/([a-zA-Z0-9-_]+)/)
      const spreadsheetId = idMatch ? idMatch[1] : spreadsheetUrlOrId.trim()

      const res = await fetch('/api/admin/secondary-sheets', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          spreadsheetId,
          tabTitle: tabTitle.trim() || 'Sheet1',
          clientId,
          columnMappingKey: 'yassin',
          label: label.trim() || null,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json.error || 'Failed to add sheet')
      return json
    },
    onSuccess: () => {
      setError(null)
      setSpreadsheetUrlOrId('')
      setTabTitle('Sheet1')
      setClientId('')
      setLabel('')
      onCreated()
    },
    onError: (err) => setError((err as Error).message),
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (!spreadsheetUrlOrId.trim() || !clientId) return
        create.mutate()
      }}
      className="space-y-3"
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block eyebrow text-muted-foreground">
            Spreadsheet URL or ID
          </span>
          <input
            type="text"
            value={spreadsheetUrlOrId}
            onChange={(e) => setSpreadsheetUrlOrId(e.target.value)}
            required
            placeholder="https://docs.google.com/spreadsheets/d/ABC..."
            className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
          />
        </label>
        <label className="block">
          <span className="mb-1 block eyebrow text-muted-foreground">
            Client this sheet is for
          </span>
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            required
            disabled={disabled}
            className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm disabled:opacity-50 border-border bg-background"
          >
            <option value="" disabled>
              Pick a client…
            </option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block eyebrow text-muted-foreground">
            Tab name (optional)
          </span>
          <input
            type="text"
            value={tabTitle}
            onChange={(e) => setTabTitle(e.target.value)}
            placeholder="Sheet1"
            className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
          />
        </label>
        <label className="block">
          <span className="mb-1 block eyebrow text-muted-foreground">
            Label (optional)
          </span>
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Yassin — Sunny Sky Solar"
            className="w-full rounded-md border border-border bg-card px-3 py-2 text-sm focus:border-primary/50 focus:outline-none border-border bg-background"
          />
        </label>
      </div>
      {error && (
        <div className="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-[11px] text-destructive border-destructive/30 bg-destructive/10 text-destructive">
          {error}
        </div>
      )}
      <button
        type="submit"
        disabled={
          create.isPending ||
          !spreadsheetUrlOrId.trim() ||
          !clientId
        }
        className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-4 py-2 text-sm font-semibold text-background hover:bg-foreground/90 disabled:opacity-50"
      >
        {create.isPending ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
        ) : (
          <Plus className="h-3.5 w-3.5" />
        )}
        Add sheet
      </button>
    </form>
  )
}

function AppointmentRemindersSection() {
  const qc = useQueryClient()
  const configQuery = useQuery<{ config: ReminderConfig }>({
    queryKey: ['reminders-config'],
    queryFn: async () => {
      const res = await fetch('/api/admin/reminders/config')
      if (!res.ok) throw new Error('Failed to load config')
      return res.json()
    },
  })
  const config = configQuery.data?.config

  const updateConfig = useMutation({
    mutationFn: async (
      patch: Partial<ReminderConfig>,
    ): Promise<{
      config: ReminderConfig
      backfillResult: { recorded: number; alreadyTracked: number } | null
      pendingBackfillResult: { marked: number } | null
    }> => {
      const res = await fetch('/api/admin/reminders/config', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error('Failed to save')
      return res.json()
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['reminders-config'] })
      // Surface the on-enable backfills loudly so admin sees the
      // safety net actually ran. Without these alerts a master-
      // enable could look identical to any other config save and
      // an admin wouldn't know whether the "no retroactive cascade"
      // promise was honored.
      const lines: string[] = []
      if (data.pendingBackfillResult) {
        lines.push(
          `Master enable backfill: ${data.pendingBackfillResult.marked} pre-existing pending reminders marked 'backfilled' — they will NOT fire. Future bookings queue fresh pending rows and dispatch normally.`,
        )
      }
      if (data.backfillResult) {
        lines.push(
          `Confirmation backfill: ${data.backfillResult.recorded} historical confirmation rows recorded as skipped (${data.backfillResult.alreadyTracked} were already tracked).`,
        )
      }
      if (lines.length > 0) {
        window.alert(lines.join('\n\n'))
      }
    },
  })

  const syncMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/admin/reminders/sync', { method: 'POST' })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Sync failed')
      return data as {
        ok: true
        scanned: number
        upserted: number
        skippedPast: number
        cancelled: number
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['reminders-log'] }),
  })

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="mb-1 flex items-center gap-3">
        <MessagesSquare className="h-5 w-5 text-primary" />
        <h3 className="font-semibold">Appointment SMS reminders</h3>
        {config?.enabled && (
          <span className="rounded-lg bg-success/15 px-2 py-0.5 eyebrow text-success bg-success/15 text-success">
            Live
          </span>
        )}
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        SMS reminders to customers a day before, 2 hours before, 30 minutes
        before, and at the start of every booked appointment. Pulls from the
        master tracker sheet so manual entries get reminders too. Past
        appointments are guarded — anything already-passed is marked
        &ldquo;skipped&rdquo; and never fires.
      </p>

      {/* Master toggle */}
      <div className="flex items-start justify-between gap-4 rounded-md border border-border p-4 border-border">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {config?.enabled ? 'Reminders are sending' : 'Reminders are paused'}
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Master switch — when off, the cron sync still keeps reminder rows
            up to date, but nothing actually fires. Flip on once you&apos;ve
            confirmed templates look right.
          </p>
        </div>
        <button
          type="button"
          onClick={() => updateConfig.mutate({ enabled: !config?.enabled })}
          disabled={updateConfig.isPending || !config}
          className={cn(
            'inline-flex flex-shrink-0 items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium disabled:opacity-50',
            config?.enabled
              ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90'
              : 'bg-success text-success-foreground hover:bg-success/90'
          )}
        >
          {config?.enabled ? (
            <>
              <Pause className="h-3.5 w-3.5" /> Pause
            </>
          ) : (
            <>
              <Play className="h-3.5 w-3.5" /> Enable
            </>
          )}
        </button>
      </div>

      {/* Vault key + lookahead window */}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium">
            GHL vault entry
          </label>
          <input
            type="text"
            defaultValue={config?.vaultEntryName ?? 'GHL Genisys Token'}
            onBlur={(e) => {
              const v = e.target.value.trim()
              if (v && v !== config?.vaultEntryName) {
                updateConfig.mutate({ vaultEntryName: v })
              }
            }}
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            Vault entry name holding the GHL Private Integration JWT
            (must include the location id).
          </p>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">
            Lookahead days
          </label>
          <input
            type="number"
            min={1}
            max={60}
            defaultValue={config?.lookaheadDays ?? 10}
            onBlur={(e) => {
              const n = parseInt(e.target.value, 10)
              if (Number.isFinite(n) && n > 0 && n !== config?.lookaheadDays) {
                updateConfig.mutate({ lookaheadDays: n })
              }
            }}
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          />
          <p className="mt-1 text-[11px] text-muted-foreground">
            How far ahead to schedule reminders. Re-evaluated on each
            5-minute sync.
          </p>
        </div>
      </div>

      {/* Booking confirmation toggle — separate enable from the
          rest of the reminder cascade because the operational
          impact is different (fires on every new appointment, not
          on a schedule). Backfill on first-enable is server-side
          so admins don't have to think about retroactive blasts. */}
      <div className="mt-3 rounded-lg border border-border bg-card p-3 border-border bg-background">
        <div className="flex items-start justify-between gap-3">
          <div className="flex-1">
            <p className="text-xs font-semibold">
              Booking confirmation SMS
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Fires once, right after a booking lands on the master
              sheet (whether typed manually or saved through the Hub
              form). Lands within ~1 minute of the row syncing.
              Edit the copy under the &ldquo;Booking confirmation&rdquo; column
              of the templates editor below.
            </p>
            {config?.confirmationEnabled && (
              <p className="mt-1 text-[11px] text-success">
                ✓ Active. New appointments will get the confirmation text.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              const next = !config?.confirmationEnabled
              if (
                next &&
                !window.confirm(
                  'Turn on booking confirmations? Existing appointments will be marked skipped automatically — only new bookings going forward will get the text. This is the right move for a clean rollout.',
                )
              ) {
                return
              }
              updateConfig.mutate({ confirmationEnabled: next })
            }}
            className={cn(
              'inline-flex flex-shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition',
              config?.confirmationEnabled
                ? 'bg-success/15 text-success hover:bg-success/15 text-success'
                : 'border border-border text-muted-foreground hover:bg-muted border-border text-foreground/85 hover:bg-muted',
            )}
            disabled={updateConfig.isPending}
          >
            {config?.confirmationEnabled ? 'Enabled' : 'Enable'}
          </button>
        </div>
      </div>

      {/* Outbound sender phone — applies to BOTH reminder SMS and
          morning brief SMS so the agency's dedicated line is used
          everywhere. Leave blank to fall back to the GHL location's
          default phone number. */}
      <div className="mt-3">
        <label className="mb-1 block text-xs font-medium">
          Outbound sender phone
        </label>
        <input
          type="tel"
          placeholder="+1 (603) 803-4828"
          defaultValue={config?.senderPhone ?? ''}
          onBlur={(e) => {
            const v = e.target.value.trim()
            // Empty clears (falls back to GHL default); non-empty
            // updates. Skip the call when nothing changed.
            const current = config?.senderPhone ?? ''
            if (v !== current) {
              updateConfig.mutate({ senderPhone: v || null })
            }
          }}
          className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
        />
        <p className="mt-1 text-[11px] text-muted-foreground">
          E.164 phone number SMS reminders + morning briefs are sent
          from. Must already be loaded in your GHL sub-account.
          Leave blank to use GHL&apos;s default location number.
        </p>
      </div>

      {/* Quiet hours — TCPA compliance window. Sends outside the
          window are deferred until the next allowed minute. */}
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium">
            Quiet hours start
          </label>
          <input
            type="time"
            defaultValue={config?.quietHoursStart ?? '21:00'}
            onBlur={(e) => {
              const v = e.target.value
              if (v && v !== config?.quietHoursStart) {
                updateConfig.mutate({ quietHoursStart: v })
              }
            }}
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">
            Quiet hours end
          </label>
          <input
            type="time"
            defaultValue={config?.quietHoursEnd ?? '08:00'}
            onBlur={(e) => {
              const v = e.target.value
              if (v && v !== config?.quietHoursEnd) {
                updateConfig.mutate({ quietHoursEnd: v })
              }
            }}
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          />
        </div>
      </div>
      <p className="mt-1 text-[11px] text-muted-foreground">
        TCPA compliance window — sends outside <code>{config?.quietHoursEnd}–
        {config?.quietHoursStart}</code> in the customer&apos;s local
        timezone are deferred until the window opens. Defaults
        align with the TCPA-allowed 8 AM–9 PM band.
      </p>

      {/* Manual sync */}
      <div className="mt-3 flex flex-wrap items-center justify-between rounded-md border border-border p-4 border-border gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Sync from sheet now</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Re-reads every row of the master tracker sheet and rebuilds
            the reminder queue. Idempotent — safe to run any time. The
            cron does this every 5 minutes automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => syncMutation.mutate()}
          disabled={syncMutation.isPending}
          className="inline-flex flex-shrink-0 items-center gap-1.5 rounded-md bg-foreground px-3 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
        >
          <RefreshCw
            className={cn(
              'h-3.5 w-3.5',
              syncMutation.isPending && 'animate-spin'
            )}
          />
          {syncMutation.isPending ? 'Syncing…' : 'Sync now'}
        </button>
      </div>
      {syncMutation.isSuccess && (
        <Alert variant="success">
          <div className="font-medium">
            Synced {syncMutation.data.scanned} appointment
            {syncMutation.data.scanned === 1 ? '' : 's'}.
          </div>
          <div className="mt-1 text-xs">
            New: <code>{syncMutation.data.upserted}</code> · Past
            (skipped): <code>{syncMutation.data.skippedPast}</code> ·
            Cancelled: <code>{syncMutation.data.cancelled}</code>
          </div>
        </Alert>
      )}
      {syncMutation.isError && (
        <Alert variant="error">
          <div className="font-medium">Sync failed</div>
          <div className="mt-1 text-xs">
            {(syncMutation.error as Error).message}
          </div>
        </Alert>
      )}

      {/* Test send — fires a one-off SMS using the template machinery
          so admins can verify GHL config + preview rendered copy
          before flipping the master enable on. */}
      <ReminderTestSendBlock />

      {/* Templates editor */}
      <div className="mt-6">
        <h4 className="mb-1 text-sm font-semibold">Message templates</h4>
        <p className="mb-3 text-xs text-muted-foreground">
          Click any variable chip below the editor to insert it at
          the cursor. The live preview shows what the customer will
          actually see. Cells marked{' '}
          <span className="font-mono text-[11px]">default</span> are
          using the built-in fallback — saving any edit creates a
          per-client (or global) override.
        </p>
        <ReminderTemplatesGrid />
      </div>

      {/* Recent log */}
      <div className="mt-6">
        <h4 className="mb-2 text-sm font-semibold">Recent reminders</h4>
        <ReminderRecentLog />
      </div>
    </section>
  )
}

function ReminderTemplatesGrid() {
  const qc = useQueryClient()
  const query = useQuery<{ rows: TemplateRow[] }>({
    queryKey: ['reminders-templates'],
    queryFn: async () => {
      const res = await fetch('/api/admin/reminders/templates')
      if (!res.ok) throw new Error('Failed to load templates')
      return res.json()
    },
  })

  const saveMutation = useMutation({
    mutationFn: async (patch: {
      clientId: string | null
      reminderType: ReminderType
      body: string
      enabled: boolean
    }) => {
      const res = await fetch('/api/admin/reminders/templates', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      })
      if (!res.ok) throw new Error('Save failed')
      return res.json()
    },
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ['reminders-templates'] }),
  })

  const resetMutation = useMutation({
    mutationFn: async (params: {
      clientId: string | null
      reminderType: ReminderType
    }) => {
      const sp = new URLSearchParams()
      if (params.clientId) sp.set('clientId', params.clientId)
      sp.set('reminderType', params.reminderType)
      const res = await fetch(`/api/admin/reminders/templates?${sp}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('Reset failed')
      return res.json()
    },
    onSuccess: () =>
      qc.invalidateQueries({ queryKey: ['reminders-templates'] }),
  })

  if (query.isLoading)
    return <p className="text-xs text-muted-foreground">Loading templates…</p>
  if (query.isError)
    return <p className="text-xs text-destructive">Couldn&apos;t load templates.</p>
  if (!query.data) return null

  return (
    <div className="space-y-4">
      {query.data.rows.map((row) => {
        // Count how many of this row's cells have a per-client
        // override vs are using the global / default. Used in the
        // section header so admin sees "All using global default"
        // at a glance instead of having to expand + scan each chip.
        const overrideCount = row.cells.filter(
          (c) => c.source === 'client',
        ).length
        const total = row.cells.length
        const isGlobalSection = row.clientId === null
        return (
        <details
          key={row.clientId ?? 'global'}
          open={isGlobalSection}
          className="rounded-md border border-border"
        >
          <summary className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-medium">
            <span
              className="h-2.5 w-2.5 rounded-full"
              style={{ backgroundColor: row.color }}
              aria-hidden
            />
            {row.clientName}
            {row.state && (
              <span className="text-xs font-normal text-muted-foreground">
                · {row.state}
              </span>
            )}
            {/* Per-client section gets a status pill summarizing
                whether it has any custom overrides. Global section
                is the templates everyone falls back to, no pill
                needed. */}
            {!isGlobalSection && (
              <span
                className={cn(
                  'ml-auto rounded-md px-2 py-0.5 text-[10px] font-semibold',
                  overrideCount === 0
                    ? 'bg-muted text-muted-foreground bg-surface-muted text-muted-foreground'
                    : 'bg-primary-soft text-primary bg-primary-soft text-primary',
                )}
                title={
                  overrideCount === 0
                    ? 'This client uses the global default copy for all 4 reminder types — no custom overrides set.'
                    : `${overrideCount} of ${total} reminder types have custom copy for this client; the rest fall through to the global default.`
                }
              >
                {overrideCount === 0
                  ? 'All using global default'
                  : `${overrideCount}/${total} customized`}
              </span>
            )}
          </summary>
          <div className="space-y-3 border-t border-border p-3 border-border">
            {row.cells.map((cell) => (
              <TemplateCellEditor
                key={`${row.clientId ?? 'g'}:${cell.type}`}
                clientId={row.clientId}
                cell={cell}
                onSave={(body, enabled) =>
                  saveMutation.mutate({
                    clientId: row.clientId,
                    reminderType: cell.type,
                    body,
                    enabled,
                  })
                }
                onReset={() =>
                  resetMutation.mutate({
                    clientId: row.clientId,
                    reminderType: cell.type,
                  })
                }
              />
            ))}
          </div>
        </details>
        )
      })}
    </div>
  )
}

function TemplateCellEditor({
  cell,
  onSave,
  onReset,
}: {
  clientId: string | null
  cell: TemplateCell
  onSave: (body: string, enabled: boolean) => void
  onReset: () => void
}) {
  const [body, setBody] = useState(cell.body)
  const [enabled, setEnabled] = useState(cell.enabled)
  const [dirty, setDirty] = useState(false)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  // Re-sync local draft when the upstream changes (e.g. after the
  // reset round-trip clears the override).
  useEffect(() => {
    setBody(cell.body)
    setEnabled(cell.enabled)
    setDirty(false)
  }, [cell.body, cell.enabled])

  function update(next: { body?: string; enabled?: boolean }) {
    if (next.body !== undefined) setBody(next.body)
    if (next.enabled !== undefined) setEnabled(next.enabled)
    setDirty(true)
  }

  /**
   * Insert a `{placeholder}` at the current cursor position. If the
   * textarea isn't focused (e.g. user just clicked a chip without
   * touching the textarea first), fall back to appending. After
   * insertion we restore focus + place the caret immediately after
   * the inserted variable so admins can keep typing without losing
   * their place.
   */
  function insertVariable(placeholder: string) {
    const ta = textareaRef.current
    if (!ta) {
      update({ body: body + placeholder })
      return
    }
    const start = ta.selectionStart
    const end = ta.selectionEnd
    const next = body.slice(0, start) + placeholder + body.slice(end)
    update({ body: next })
    requestAnimationFrame(() => {
      ta.focus()
      const cursor = start + placeholder.length
      ta.setSelectionRange(cursor, cursor)
    })
  }

  // Detect any `{xyz}` token in the body whose key isn't in our
  // allow-list — typo guard. The dispatcher passes unknown keys
  // through verbatim (so the customer would literally see
  // "{customername}"), which we want admins to catch BEFORE save.
  const unknownVariables = Array.from(
    new Set(
      Array.from(body.matchAll(/\{(\w+)\}/g))
        .map((m) => m[1])
        .filter((key) => !VALID_PLACEHOLDER_KEYS.has(key))
    )
  )

  // Active variables — used to highlight chips that the body
  // currently uses, so admins see at a glance "I've referenced
  // these three" without scanning the textarea.
  const activeVariableKeys = new Set(
    Array.from(body.matchAll(/\{(\w+)\}/g)).map((m) => m[1])
  )

  return (
    <div className="rounded-md border border-border-soft p-3 border-border">
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="eyebrow">
            {REMINDER_LABELS[cell.type]}
          </span>
          {/* Spelled-out source label instead of the cryptic
              "client / global / default" one-word chip. Tells the
              admin exactly what copy will go out for this cell, so
              "the per-client toggle is checked" doesn't read as
              "this client has its own copy" when it's actually
              just inheriting the global. */}
          <span
            className={cn(
              'rounded-md px-2 py-0.5 text-[10px] font-semibold whitespace-nowrap',
              cell.source === 'client' &&
                'bg-primary-soft text-primary bg-primary-soft text-primary',
              cell.source === 'global' &&
                'bg-warning/15 text-warning bg-warning/15 text-warning',
              cell.source === 'default' &&
                'bg-muted text-muted-foreground bg-surface-muted text-muted-foreground',
            )}
            title={
              cell.source === 'client'
                ? 'This client has its own custom copy. The Enabled checkbox + textarea below reflect THAT override, not the global default.'
                : cell.source === 'global'
                  ? 'No per-client override; this cell is using the global default copy. Saving an edit creates a per-client override.'
                  : 'No global override either; this cell is using the built-in fallback copy. Saving an edit creates a global override.'
            }
          >
            {cell.source === 'client'
              ? 'Custom override'
              : cell.source === 'global'
                ? 'Using global default'
                : 'Using built-in default'}
          </span>
        </div>
        <label
          className="flex items-center gap-1.5 text-xs whitespace-nowrap"
          title={
            cell.source === 'client'
              ? 'Toggles whether this per-client override fires. Unchecking + saving disables this reminder for THIS client only.'
              : 'Reflects whether the global / default copy is enabled. Saving an edit creates a per-client override locked to whatever value you set here.'
          }
        >
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => update({ enabled: e.target.checked })}
            className="h-3.5 w-3.5"
          />
          Enabled
        </label>
      </div>

      <textarea
        ref={textareaRef}
        value={body}
        onChange={(e) => update({ body: e.target.value })}
        rows={3}
        className="w-full resize-y rounded-md border border-border px-3 py-2 text-xs font-mono border-border bg-background"
      />
      <SmsLengthHint body={body} />

      {/* Click-to-insert variable chips. Active chips (already
          referenced in the body) get a blue tint so the admin sees
          which variables the template currently uses. */}
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <span className="eyebrow text-muted-foreground">
          Insert:
        </span>
        {TEMPLATE_VARIABLES.map((v) => {
          const active = activeVariableKeys.has(v.key)
          return (
            <button
              key={v.key}
              type="button"
              onClick={() => insertVariable(v.placeholder)}
              title={`${v.description}\n\nExample: "${v.sample}"`}
              className={cn(
                'inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium transition',
                active
                  ? 'border-primary/30 bg-primary-soft text-primary border-primary/30 bg-primary-soft text-primary'
                  : 'border-border bg-card text-muted-foreground hover:bg-muted border-border bg-card text-foreground/85 hover:bg-muted'
              )}
            >
              <Plus className="h-2.5 w-2.5" />
              {v.label}
            </button>
          )
        })}
      </div>

      {unknownVariables.length > 0 && (
        <div className="mt-2 rounded-md border border-destructive/30 bg-destructive/10 px-2.5 py-1.5 text-[11px] text-destructive border-destructive/30 bg-destructive/10 text-destructive">
          <strong>Unknown variable{unknownVariables.length === 1 ? '' : 's'}:</strong>{' '}
          {unknownVariables.map((k, i) => (
            <span key={k}>
              <code className="font-mono">{`{${k}}`}</code>
              {i < unknownVariables.length - 1 ? ', ' : ''}
            </span>
          ))}{' '}
          — these will appear literally in the SMS. Pick a chip above
          or fix the typo.
        </div>
      )}

      <TemplatePreview body={body} />

      <div className="mt-2 flex items-center justify-end gap-2">
        {cell.source !== 'default' && (
          <button
            type="button"
            onClick={onReset}
            className="rounded-md px-2.5 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted"
            title="Remove this override and fall back to the next layer"
          >
            Reset
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            onSave(body, enabled)
            setDirty(false)
          }}
          disabled={!dirty || !body.trim()}
          className="rounded-md bg-foreground px-2.5 py-1 text-[11px] font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
        >
          Save
        </button>
      </div>
    </div>
  )
}

/**
 * Render the template body with realistic sample fills so admins
 * see exactly what the customer will read. Mirrors the dispatcher's
 * substitution logic — unknown keys pass through as `{foo}` so
 * typos surface visually here too.
 */
function TemplatePreview({ body }: { body: string }) {
  const rendered = body.replace(/\{(\w+)\}/g, (_, key) =>
    SAMPLE_FILLS[key] !== undefined ? SAMPLE_FILLS[key] : `{${key}}`
  )
  return (
    <div className="mt-2 rounded-md border border-primary/30 bg-primary-soft/60 px-3 py-2 border-primary/30 bg-primary-soft/20">
      <p className="mb-0.5 eyebrow text-primary">
        Preview · what the customer will see
      </p>
      <p className="whitespace-pre-wrap text-xs leading-relaxed text-foreground/90">
        {rendered || (
          <span className="text-muted-foreground/70">
            (empty — pick a chip above to start)
          </span>
        )}
      </p>
    </div>
  )
}

/**
 * Live SMS-length hint under each template textarea. Counts chars
 * AFTER stripping `{placeholder}` tokens (which are usually shorter
 * once filled — "TONY UGAS" → "Tony" is the worst case, not the
 * average). Warns at the segment boundary (160 / 306 / 459) so
 * authors notice multi-segment cost + ordering risk before saving.
 */
function SmsLengthHint({ body }: { body: string }) {
  // Use the shared SAMPLE_FILLS map so the length hint and the
  // preview pane agree exactly on what the rendered message looks
  // like. Unknown keys pass through as {foo} so they get counted
  // (intentional — those characters WILL go out if not fixed).
  const stripped = body.replace(/\{(\w+)\}/g, (_, key) =>
    SAMPLE_FILLS[key] !== undefined ? SAMPLE_FILLS[key] : `{${key}}`
  )
  const chars = stripped.length
  const segments =
    chars === 0 ? 0 : chars <= 160 ? 1 : Math.ceil((chars - 160) / 153) + 1
  const tone =
    segments === 0
      ? 'text-muted-foreground/70'
      : segments === 1
        ? 'text-success'
        : segments === 2
          ? 'text-warning'
          : 'text-destructive'
  return (
    <p className={cn('mt-1 text-[10px] tabular-nums', tone)}>
      ~{chars} chars · {segments} SMS segment{segments === 1 ? '' : 's'}
      {segments > 1 && (
        <span className="ml-2 text-muted-foreground">
          (long messages cost more + may arrive out of order)
        </span>
      )}
    </p>
  )
}

function ReminderRecentLog() {
  const qc = useQueryClient()
  const query = useQuery<{ reminders: ReminderLogEntry[] }>({
    queryKey: ['reminders-log'],
    queryFn: async () => {
      const res = await fetch('/api/admin/reminders?limit=20')
      if (!res.ok) throw new Error('Failed to load')
      return res.json()
    },
    refetchInterval: 30_000,
  })

  // Pause/resume mutation. Single endpoint with action: 'cancel' or
  // 'resume' — server validates the status transition (e.g. you
  // can't resume a row whose scheduledFor has passed) and surfaces
  // a 400 with an explanatory message we forward to a window.alert.
  const toggleMutation = useMutation({
    mutationFn: async (vars: {
      id: string
      action: 'cancel' | 'resume'
    }): Promise<{ reminder: ReminderLogEntry }> => {
      const res = await fetch(`/api/admin/reminders/${vars.id}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: vars.action }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Action failed')
      return data
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['reminders-log'] })
    },
    onError: (err) => {
      window.alert((err as Error).message)
    },
  })

  if (query.isLoading)
    return <p className="text-xs text-muted-foreground">Loading log…</p>
  if (query.isError)
    return <p className="text-xs text-destructive">Couldn&apos;t load log.</p>

  const reminders = query.data?.reminders ?? []
  if (reminders.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border p-3 text-xs text-muted-foreground border-border">
        No reminder activity yet. Click &ldquo;Sync now&rdquo; above once your
        master sheet has at least one upcoming appointment.
      </p>
    )
  }

  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-xs">
        <thead className="bg-card">
          <tr className="text-left eyebrow text-muted-foreground">
            <th className="px-3 py-2">Status</th>
            <th className="px-3 py-2">Window</th>
            <th className="px-3 py-2">Customer</th>
            <th className="px-3 py-2">Client</th>
            <th className="px-3 py-2">Scheduled</th>
            <th className="px-3 py-2">Sent</th>
            <th className="px-3 py-2 text-right">Action</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border-soft">
          {reminders.map((r) => (
            <tr key={r.id} className="hover:bg-muted hover:bg-muted/40">
              <td className="px-3 py-2">
                <span
                  className={cn(
                    'inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold',
                    r.status === 'sent' &&
                      'bg-success/15 text-success bg-success/15 text-success',
                    r.status === 'pending' &&
                      'bg-primary-soft text-primary bg-primary-soft text-primary',
                    r.status === 'failed' &&
                      'bg-destructive/10 text-destructive bg-destructive/10 text-destructive',
                    r.status === 'skipped' &&
                      'bg-muted text-muted-foreground bg-surface-muted text-muted-foreground',
                    r.status === 'cancelled' &&
                      'bg-muted text-muted-foreground bg-surface-muted text-muted-foreground'
                  )}
                  title={r.errorMessage || ''}
                >
                  {r.status}
                </span>
              </td>
              <td className="px-3 py-2 font-medium">
                {REMINDER_LABELS[r.reminderType as ReminderType] ??
                  r.reminderType}
              </td>
              <td className="px-3 py-2">
                <div className="font-medium">{r.customerName}</div>
                <div className="text-[10px] text-muted-foreground">
                  {r.customerPhone}
                </div>
              </td>
              <td className="px-3 py-2">{r.clientName ?? '—'}</td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">
                {new Date(r.scheduledFor).toLocaleString('en-US', {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                  hour12: true,
                })}
              </td>
              <td className="px-3 py-2 tabular-nums text-muted-foreground">
                {r.sentAt
                  ? new Date(r.sentAt).toLocaleString('en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: 'numeric',
                      minute: '2-digit',
                      hour12: true,
                    })
                  : '—'}
              </td>
              <td className="px-3 py-2 text-right">
                <ReminderRowAction
                  reminder={r}
                  pending={
                    toggleMutation.isPending &&
                    toggleMutation.variables?.id === r.id
                  }
                  onToggle={(action) =>
                    toggleMutation.mutate({ id: r.id, action })
                  }
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Per-row Pause / Resume affordance for the recent reminders log.
 * Shape adapts to status:
 *   - pending                       → "Pause" button (red-ish)
 *   - cancelled / backfilled        → "Resume" button (blue, only
 *                                     when scheduledFor > now since
 *                                     resuming a past row would
 *                                     immediately fire on the next
 *                                     dispatch tick — server enforces
 *                                     the same gate, but disabling
 *                                     the button is friendlier UX)
 *   - sent / sending / failed       → no action (disabled state info)
 */
function ReminderRowAction({
  reminder,
  pending,
  onToggle,
}: {
  reminder: ReminderLogEntry
  pending: boolean
  onToggle: (action: 'cancel' | 'resume') => void
}) {
  const status = reminder.status
  const futureScheduled =
    new Date(reminder.scheduledFor).getTime() > Date.now()

  if (status === 'pending') {
    return (
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (
            window.confirm(
              `Pause this ${REMINDER_LABELS[reminder.reminderType as ReminderType] ?? reminder.reminderType} reminder for ${reminder.customerName}? It won't fire. Resume from here later if you change your mind.`,
            )
          ) {
            onToggle('cancel')
          }
        }}
        className="inline-flex items-center gap-1 rounded-md border border-destructive/30 px-2 py-0.5 text-[10px] font-medium text-destructive transition hover:bg-destructive/10 disabled:opacity-50 border-destructive/30 text-destructive hover:bg-destructive/10"
        title="Cancel this pending reminder so it doesn't fire."
      >
        {pending ? '…' : 'Pause'}
      </button>
    )
  }

  if (
    (status === 'cancelled' || status === 'backfilled' || status === 'skipped') &&
    futureScheduled
  ) {
    return (
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          if (
            window.confirm(
              `Resume this ${REMINDER_LABELS[reminder.reminderType as ReminderType] ?? reminder.reminderType} reminder for ${reminder.customerName}? It will fire at its scheduled time.`,
            )
          ) {
            onToggle('resume')
          }
        }}
        className="inline-flex items-center gap-1 rounded-md border border-primary/30 px-2 py-0.5 text-[10px] font-medium text-primary transition hover:bg-primary-soft disabled:opacity-50 border-primary/30 text-primary hover:bg-primary-soft/40"
        title="Flip back to pending — the dispatcher will pick it up at scheduledFor."
      >
        {pending ? '…' : 'Resume'}
      </button>
    )
  }

  // Past-due cancelled/backfilled, or terminal (sent/sending/failed)
  // — no action. Faded em-dash keeps the column visually consistent.
  return <span className="text-[10px] text-muted-foreground/70">—</span>
}

/**
 * Test-send block — admin enters a phone + picks a template + (optional)
 * client + customer name, server renders the body via the same path
 * the cron uses, and dispatches via GHL. Doesn't write an
 * AppointmentReminder row; great for verifying GHL config + previewing
 * copy before flipping the master enable.
 */
type SimpleClient = { id: string; name: string }
type TestResult =
  | { ok: true; messageBody: string; normalizedPhone?: string }
  | { ok: false; error: string; messageBody?: string }

function ReminderTestSendBlock() {
  const [phone, setPhone] = useState('')
  const [reminderType, setReminderType] = useState<ReminderType>('1day')
  const [clientId, setClientId] = useState<string>('')
  const [customerName, setCustomerName] = useState('Test Customer')
  const [address, setAddress] = useState('')
  const [result, setResult] = useState<TestResult | null>(null)

  const clientsQuery = useQuery<{ clients: SimpleClient[] }>({
    queryKey: ['clients'],
    queryFn: async () => {
      const res = await fetch('/api/clients')
      if (!res.ok) return { clients: [] }
      return res.json()
    },
  })

  const sendMutation = useMutation({
    mutationFn: async () => {
      setResult(null)
      const res = await fetch('/api/admin/reminders/test', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          phone: phone.trim(),
          reminderType,
          clientId: clientId || null,
          customerName: customerName.trim() || undefined,
          address: address.trim() || undefined,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        return {
          ok: false as const,
          error: data.error || 'Test send failed',
          messageBody: data.messageBody,
        }
      }
      return {
        ok: true as const,
        messageBody: data.messageBody,
        normalizedPhone: data.normalizedPhone,
      }
    },
    onSuccess: (data) => setResult(data),
    onError: (err: Error) =>
      setResult({ ok: false, error: err.message }),
  })

  return (
    <div className="mt-6 rounded-md border border-border p-4 border-border">
      <h4 className="mb-1 text-sm font-semibold">Send a test message</h4>
      <p className="mb-3 text-xs text-muted-foreground">
        Renders the active template and fires a one-off SMS via GHL.
        Doesn&apos;t create a reminder row in the log. Use this to
        verify your vault token, preview the customer-facing copy, or
        sanity-check before enabling.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium">Phone</label>
          <input
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            placeholder="(555) 123-4567"
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">Reminder type</label>
          <select
            value={reminderType}
            onChange={(e) => setReminderType(e.target.value as ReminderType)}
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          >
            {REMINDER_TYPES.map((t) => (
              <option key={t} value={t}>
                {REMINDER_LABELS[t]}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">Client (optional)</label>
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          >
            <option value="">Use default / global template</option>
            {(clientsQuery.data?.clients ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium">Customer name</label>
          <input
            type="text"
            value={customerName}
            onChange={(e) => setCustomerName(e.target.value)}
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-medium">
            Address (optional — used to derive customer timezone)
          </label>
          <input
            type="text"
            value={address}
            onChange={(e) => setAddress(e.target.value)}
            placeholder="e.g. 1533 218th ST TORRANCE CA 90501"
            className="w-full rounded-md border border-border px-3 py-2 text-sm border-border bg-background"
          />
        </div>
      </div>
      <div className="mt-3 flex items-center justify-end">
        <button
          type="button"
          onClick={() => sendMutation.mutate()}
          disabled={sendMutation.isPending || !phone.trim()}
          className="inline-flex items-center gap-1.5 rounded-md bg-foreground px-3 py-2 text-sm font-medium text-background hover:bg-foreground/90 disabled:opacity-50"
        >
          {sendMutation.isPending ? 'Sending…' : 'Send test'}
        </button>
      </div>
      {result?.ok && (
        <Alert variant="success">
          <div className="font-medium">
            Test sent
            {result.normalizedPhone && (
              <>
                {' '}
                to <code>{result.normalizedPhone}</code>
              </>
            )}
            .
          </div>
          {result.messageBody && (
            <div className="mt-2 whitespace-pre-wrap rounded-md border border-success/30 bg-card/60 p-2 font-mono text-xs border-success/30 bg-card/60">
              {result.messageBody}
            </div>
          )}
        </Alert>
      )}
      {result && !result.ok && (
        <Alert variant="error">
          <div className="font-medium">Test send failed</div>
          <div className="mt-1 text-xs">{result.error}</div>
          {result.messageBody && (
            <>
              <div className="mt-2 text-[11px] text-muted-foreground">
                Rendered body (would have been sent):
              </div>
              <div className="mt-1 whitespace-pre-wrap rounded-md border border-destructive/30 bg-card/60 p-2 font-mono text-xs border-destructive/30 bg-card/60">
                {result.messageBody}
              </div>
            </>
          )}
        </Alert>
      )}
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/*  Client Email Alerts                                                       */
/* -------------------------------------------------------------------------- */

type ClientEmailAlertsConfigShape = {
  enabled: boolean
  fromGmailAccount: string | null
  senderName: string | null
}

type ClientForEmailRow = {
  id: string
  name: string
  state: string | null
  color: string
  contactEmail: string | null
  emailAlertsEnabled: boolean
}

type EmailDeliveryRow = {
  id: string
  sourceKey: string
  recipientEmail: string
  status: string
  messageId: string | null
  errorMessage: string | null
  scheduledFor: string | null
  deliveredAt: string | null
  createdAt: string
  apptDateTime: string | null
  client: { id: string; name: string; color: string } | null
}

type GmailAccountOption = {
  id: string
  email: string
}

/**
 * "Email Client Alerts" settings section — parallel to the SMS section
 * (ClientAlertsSection) but for the email channel. Per Alex's
 * 2026-05-20 launch spec: master enable on, only Spring Solar opted
 * in, everyone else off. Admin can flip the per-client toggle from
 * here without touching SQL.
 */
function ClientEmailAlertsSection() {
  const qc = useQueryClient()

  const configQuery = useQuery<{ config: ClientEmailAlertsConfigShape }>({
    queryKey: ['client-email-alerts-config'],
    queryFn: async () => {
      const res = await fetch('/api/admin/client-email-alerts/config')
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to load Email Alerts config')
      }
      return res.json()
    },
  })

  const clientsQuery = useQuery<{ clients: ClientForEmailRow[] }>({
    queryKey: ['client-email-alerts-clients'],
    queryFn: async () => {
      const res = await fetch('/api/admin/client-email-alerts/clients')
      if (!res.ok) throw new Error('Failed to load clients')
      return res.json()
    },
  })

  const accountsQuery = useQuery<{ accounts: GmailAccountOption[] }>({
    queryKey: ['gmail-accounts'],
    queryFn: async () => {
      const res = await fetch('/api/gmail/accounts')
      if (!res.ok) throw new Error('Failed to load Gmail accounts')
      return res.json()
    },
  })

  const config = configQuery.data?.config
  const clients = clientsQuery.data?.clients ?? []
  const accounts = accountsQuery.data?.accounts ?? []
  const enabled = !!config?.enabled

  // Local drafts for the From: configuration so the user can edit
  // without each keystroke firing a PATCH. Synced from the server
  // once on first load.
  const [fromDraft, setFromDraft] = useState<string>('')
  const [senderNameDraft, setSenderNameDraft] = useState<string>('')
  const syncedRef = useRef(false)
  useEffect(() => {
    if (config && !syncedRef.current) {
      setFromDraft(config.fromGmailAccount ?? '')
      setSenderNameDraft(config.senderName ?? '')
      syncedRef.current = true
    }
  }, [config])
  const fromDirty = (config?.fromGmailAccount ?? '') !== (fromDraft || '')
  const senderNameDirty =
    (config?.senderName ?? '') !== (senderNameDraft.trim() || '')

  const updateMutation = useMutation({
    mutationFn: async (
      payload: Partial<ClientEmailAlertsConfigShape>,
    ): Promise<{
      config: ClientEmailAlertsConfigShape
      backfill: { client: string; recorded: number }[] | null
    }> => {
      const res = await fetch('/api/admin/client-email-alerts/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Update failed')
      return data
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['client-email-alerts-config'] })
      if (data.backfill && data.backfill.length > 0) {
        const total = data.backfill.reduce((s, b) => s + b.recorded, 0)
        window.alert(
          `Email Alerts enabled. Backfilled ${total} historical row${total === 1 ? '' : 's'} as 'already-handled' so the next cron tick won't blast clients with email for past bookings. New appointments going forward will fire normally.`,
        )
      }
    },
    onError: (err) => {
      window.alert(`Couldn't save Email Alerts config: ${(err as Error).message}`)
    },
  })

  const toggleClientMutation = useMutation({
    mutationFn: async (payload: { clientId: string; enabled: boolean }) => {
      const res = await fetch('/api/admin/client-email-alerts/clients', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Toggle failed')
      return data as {
        client: ClientForEmailRow
        backfill: { recorded: number; alreadyTracked: number } | null
        warning?: string
      }
    },
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['client-email-alerts-clients'] })
      if (data.warning) window.alert(data.warning)
      if (data.backfill && data.backfill.recorded > 0) {
        window.alert(
          `${data.client.name} turned on. Backfilled ${data.backfill.recorded} historical row${data.backfill.recorded === 1 ? '' : 's'} as 'already-handled' so they won't blast on the next cron tick.`,
        )
      }
    },
    onError: (err) => {
      window.alert(`Couldn't toggle: ${(err as Error).message}`)
    },
  })

  function handleMasterToggle(next: boolean) {
    if (next) {
      const optedIn = clients.filter((c) => c.emailAlertsEnabled)
      if (optedIn.length === 0) {
        if (
          !window.confirm(
            `No client has emailAlertsEnabled=true yet. Enabling the master toggle without any client opted in is a no-op. Enable anyway?`,
          )
        ) {
          return
        }
      }
      const ok = window.confirm(
        `Enable Email Alerts? On first-enable, every existing sheet row for opted-in clients is marked 'already-handled' so historical bookings don't fire. Proceed?`,
      )
      if (!ok) return
    }
    updateMutation.mutate({ enabled: next })
  }

  function handleSaveFrom() {
    const trimmed = fromDraft.trim().toLowerCase()
    updateMutation.mutate({ fromGmailAccount: trimmed.length > 0 ? trimmed : null })
  }

  function handleSaveSenderName() {
    const trimmed = senderNameDraft.trim()
    updateMutation.mutate({ senderName: trimmed.length > 0 ? trimmed : null })
  }

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-destructive/10 p-2 bg-destructive/10">
          <Mail className="h-5 w-5 text-destructive" />
        </div>
        <div className="flex-1">
          <h3 className="text-base font-semibold">Client Alerts (Email)</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Third client-alert channel parallel to Slack + SMS. Sends an
            HTML-formatted appointment summary to each opted-in client&apos;s{' '}
            <code>contactEmail</code> when a new booking lands. Per-client
            opt-in below — flip on only the clients who&apos;ve asked for
            email. Spring Solar is the only seeded opt-in at launch.
          </p>
        </div>
      </div>

      {configQuery.isError && (
        <div className="mt-4">
          <Alert variant="error">
            <div className="font-medium">Couldn&apos;t load config</div>
            <div className="mt-1 text-xs">
              {(configQuery.error as Error).message}
            </div>
          </Alert>
        </div>
      )}

      {/* Master toggle */}
      <div className="mt-5 flex flex-wrap items-center justify-between rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background gap-2">
        <div>
          <p className="text-sm font-medium">Master enable</p>
          <p className="text-xs text-muted-foreground">
            {enabled
              ? 'Cron is sending email to clients with the per-client toggle ON below.'
              : 'Off — cron logs the heartbeat but sends nothing.'}
          </p>
        </div>
        <button
          type="button"
          disabled={configQuery.isLoading || updateMutation.isPending}
          onClick={() => handleMasterToggle(!enabled)}
          className={cn(
            'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition disabled:opacity-50',
            enabled
              ? 'bg-success/15 text-success hover:bg-success/15 text-success'
              : 'bg-muted text-foreground/85 hover:bg-muted bg-surface-muted text-foreground/85',
          )}
        >
          {updateMutation.isPending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : enabled ? (
            <>
              <CheckCircle2 className="h-3 w-3" />
              Enabled
            </>
          ) : (
            'Disabled'
          )}
        </button>
      </div>

      {/* From-account picker */}
      <div className="mt-4 rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background">
        <label className="text-sm font-medium">From: Gmail account</label>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Which connected Gmail account sends the alert. Defaults to{' '}
          <code>alex@leadgenisys.com</code> when blank.
        </p>
        <div className="mt-2 flex items-center gap-2">
          <select
            value={fromDraft}
            onChange={(e) => setFromDraft(e.target.value)}
            className="flex-1 rounded-md border border-border bg-card px-3 py-1.5 text-sm focus:border-destructive/60 focus:outline-none border-border bg-card"
          >
            <option value="">— Use default (alex@leadgenisys.com) —</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.email}>
                {a.email}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!fromDirty || updateMutation.isPending}
            onClick={handleSaveFrom}
            className="rounded-md bg-destructive px-3 py-1.5 text-xs font-semibold text-destructive-foreground transition hover:bg-destructive/90 disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </div>

      {/* Sender display name */}
      <div className="mt-4 rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background">
        <label className="text-sm font-medium">From: display name</label>
        <p className="mt-0.5 text-xs text-muted-foreground">
          What appears in the recipient&apos;s inbox (e.g. &quot;Genisys
          Hub&quot;). Falls back to <code>Genisys Hub</code> when blank.
        </p>
        <div className="mt-2 flex items-center gap-2">
          <input
            type="text"
            value={senderNameDraft}
            onChange={(e) => setSenderNameDraft(e.target.value)}
            placeholder="Genisys Hub"
            className="flex-1 rounded-md border border-border bg-card px-3 py-1.5 text-sm focus:border-destructive/60 focus:outline-none border-border bg-card"
          />
          <button
            type="button"
            disabled={!senderNameDirty || updateMutation.isPending}
            onClick={handleSaveSenderName}
            className="rounded-md bg-destructive px-3 py-1.5 text-xs font-semibold text-destructive-foreground transition hover:bg-destructive/90 disabled:opacity-50"
          >
            Save
          </button>
        </div>
      </div>

      {/* Per-client toggle list */}
      <div className="mt-5">
        <p className="mb-2 eyebrow text-muted-foreground">
          Per-client opt-in
        </p>
        {clientsQuery.isLoading ? (
          <p className="text-xs text-muted-foreground">Loading clients…</p>
        ) : clients.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            No active clients on the roster yet.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {clients.map((c) => {
              const hasEmail = !!c.contactEmail?.trim()
              return (
                <li
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card px-3 py-2 border-border bg-background"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className="h-2.5 w-2.5 flex-shrink-0 rounded-full"
                      style={{ backgroundColor: c.color }}
                      aria-hidden
                    />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{c.name}</p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {c.contactEmail || (
                          <span className="text-warning">
                            no contact email set
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={
                      toggleClientMutation.isPending ||
                      (!c.emailAlertsEnabled && !hasEmail)
                    }
                    title={
                      !c.emailAlertsEnabled && !hasEmail
                        ? 'Set a contact email on this client first (under Clients) before enabling email alerts.'
                        : undefined
                    }
                    onClick={() =>
                      toggleClientMutation.mutate({
                        clientId: c.id,
                        enabled: !c.emailAlertsEnabled,
                      })
                    }
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold transition disabled:opacity-50',
                      c.emailAlertsEnabled
                        ? 'bg-success/15 text-success hover:bg-success/15 text-success'
                        : 'bg-muted text-foreground/85 hover:bg-muted bg-surface-muted text-foreground/85',
                    )}
                  >
                    {c.emailAlertsEnabled ? (
                      <>
                        <CheckCircle2 className="h-3 w-3" />
                        On
                      </>
                    ) : (
                      'Off'
                    )}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {/* Test send */}
      <EmailAlertsTestSendRow />

      {/* Recent activity */}
      <EmailAlertsRecentActivity />
    </section>
  )
}

function EmailAlertsTestSendRow() {
  const [recipient, setRecipient] = useState('')
  const [clientName, setClientName] = useState('Sample Client')
  const [sending, setSending] = useState(false)
  const [result, setResult] = useState<
    { ok: true; messageId: string | null } | { ok: false; error: string } | null
  >(null)

  async function send() {
    if (!recipient.trim() || !recipient.includes('@')) {
      setResult({ ok: false, error: 'Enter a valid email address.' })
      return
    }
    setSending(true)
    setResult(null)
    try {
      const res = await fetch('/api/admin/client-email-alerts/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipientEmail: recipient.trim(),
          clientName: clientName.trim() || 'Sample Client',
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setResult({ ok: false, error: data.error || 'send failed' })
      } else {
        setResult({ ok: true, messageId: data.messageId ?? null })
      }
    } catch (err) {
      setResult({
        ok: false,
        error: err instanceof Error ? err.message : 'send failed',
      })
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-background">
      <p className="text-sm font-medium">Send a test email</p>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Fires a sample alert to any address using a fake appointment. Use it
        to verify rendering + From: header before flipping a client on.
      </p>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-[2fr_1fr_auto]">
        <input
          type="email"
          value={recipient}
          onChange={(e) => setRecipient(e.target.value)}
          placeholder="you@yourdomain.com"
          className="rounded-md border border-border bg-card px-3 py-1.5 text-sm focus:border-destructive/60 focus:outline-none border-border bg-card"
        />
        <input
          type="text"
          value={clientName}
          onChange={(e) => setClientName(e.target.value)}
          placeholder="Client name in sample"
          className="rounded-md border border-border bg-card px-3 py-1.5 text-sm focus:border-destructive/60 focus:outline-none border-border bg-card"
        />
        <button
          type="button"
          disabled={sending || !recipient.trim()}
          onClick={send}
          className="inline-flex items-center justify-center gap-1.5 rounded-md bg-destructive px-3 py-1.5 text-xs font-semibold text-destructive-foreground transition hover:bg-destructive/90 disabled:opacity-50"
        >
          {sending ? (
            <Loader2 className="h-3 w-3 animate-spin" />
          ) : (
            <Send className="h-3 w-3" />
          )}
          {sending ? 'Sending…' : 'Send'}
        </button>
      </div>
      {result && (
        <div
          className={cn(
            'mt-2 rounded-md px-3 py-1.5 text-xs',
            result.ok
              ? 'bg-success/15 text-success bg-success/15 text-success'
              : 'bg-destructive/10 text-destructive bg-destructive/10 text-destructive',
          )}
        >
          {result.ok ? (
            <>
              ✓ Sent. {result.messageId ? `Gmail id: ${result.messageId}` : ''}
            </>
          ) : (
            <>✗ {result.error}</>
          )}
        </div>
      )}
    </div>
  )
}

function EmailAlertsRecentActivity() {
  const query = useQuery<{ deliveries: EmailDeliveryRow[] }>({
    queryKey: ['client-email-alerts-recent'],
    queryFn: async () => {
      const res = await fetch('/api/admin/client-email-alerts/recent?limit=20')
      if (!res.ok) throw new Error('Failed to load recent activity')
      return res.json()
    },
    // Short stale so the panel stays fresh as new deliveries land
    // during testing, without polling too hard.
    staleTime: 15_000,
  })

  const deliveries = query.data?.deliveries ?? []

  function statusTone(status: string): string {
    if (status === 'delivered') {
      return 'bg-success/15 text-success bg-success/15 text-success'
    }
    if (status === 'failed') {
      return 'bg-destructive/10 text-destructive bg-destructive/10 text-destructive'
    }
    if (status === 'pending' || status === 'sending') {
      return 'bg-primary-soft text-primary bg-primary-soft text-primary'
    }
    if (status === 'backfilled') {
      return 'bg-muted text-foreground/85 bg-surface-muted text-foreground/85'
    }
    if (status === 'skipped') {
      return 'bg-warning/15 text-warning bg-warning/15 text-warning'
    }
    return 'bg-muted text-foreground/85 bg-surface-muted text-foreground/85'
  }

  return (
    <div className="mt-5">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <p className="eyebrow text-muted-foreground">
          Recent activity (last 20)
        </p>
        <button
          type="button"
          onClick={() => query.refetch()}
          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground"
        >
          <RefreshCw className="h-3 w-3" />
          Refresh
        </button>
      </div>
      {query.isLoading ? (
        <p className="text-xs text-muted-foreground">Loading…</p>
      ) : deliveries.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No deliveries yet. Send a test email above or wait for an
          appointment to fire.
        </p>
      ) : (
        <ul className="space-y-1.5">
          {deliveries.map((d) => (
            <li
              key={d.id}
              className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-card px-3 py-2 border-border bg-background"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                {d.client && (
                  <span
                    className="h-2 w-2 flex-shrink-0 rounded-full"
                    style={{ backgroundColor: d.client.color }}
                    aria-hidden
                  />
                )}
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {d.client?.name ?? 'Unattached'}
                    <span className="font-normal text-muted-foreground"> · {d.recipientEmail}</span>
                  </p>
                  <p className="truncate text-[11px] text-muted-foreground">
                    {d.errorMessage ? (
                      <span className="text-destructive">{d.errorMessage}</span>
                    ) : d.scheduledFor && d.status === 'pending' ? (
                      `Fires ${new Date(d.scheduledFor).toLocaleString()}`
                    ) : d.deliveredAt ? (
                      `Delivered ${new Date(d.deliveredAt).toLocaleString()}`
                    ) : (
                      `Created ${new Date(d.createdAt).toLocaleString()}`
                    )}
                  </p>
                </div>
              </div>
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-semibold',
                  statusTone(d.status),
                )}
              >
                {d.status}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/* ------------------------------------------------------------------ */
/*  PPA invoicing — daily cron toggle                                  */
/*  Backs by AppSetting 'ppaInvoicing.enabled'. Env var                */
/*  PPA_INVOICING_DISABLED still wins (hard kill for incidents).       */
/* ------------------------------------------------------------------ */

function PpaInvoicingSection() {
  const qc = useQueryClient()
  const settingsQuery = useQuery<{ enabled: boolean; envOverride: boolean }>({
    queryKey: ['ppa-invoicing-settings'],
    queryFn: async () => {
      const res = await fetch('/api/admin/ppa-invoicing/settings')
      if (!res.ok) {
        const d = await res.json().catch(() => ({}))
        throw new Error(d.error || 'Failed to load settings')
      }
      return res.json()
    },
  })

  const mutation = useMutation({
    mutationFn: async (enabled: boolean) => {
      const res = await fetch('/api/admin/ppa-invoicing/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Failed to save')
      return d
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ppa-invoicing-settings'] })
    },
  })

  const enabled = settingsQuery.data?.enabled ?? true
  const envOverride = settingsQuery.data?.envOverride ?? false
  const effectivelyEnabled = enabled && !envOverride

  return (
    <section className="rounded-xl border border-border bg-card p-6 border-border bg-card">
      <div className="flex items-start gap-3">
        <div className="rounded-lg bg-warning/15 p-2 bg-warning/15">
          <Receipt className="h-5 w-5 text-warning" />
        </div>
        <div className="flex-1">
          <h3 className="text-base font-semibold">PPA bi-weekly invoicing</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Once every 14 days from each PPA client&apos;s service-start date, the
            Hub tallies their qualified appointments (showed / won / lost
            updates from you, Ethan, or the client themselves) and sends an
            invoice with a QuickBooks payment link. Mary&apos;s status marks
            never trigger billing. Cycles with 0 qualified appointments
            advance silently; cycles with 5+ pause for manual handling and
            ping #genisys-alerts.
          </p>
        </div>
      </div>

      {settingsQuery.isLoading ? (
        <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          Loading…
        </div>
      ) : settingsQuery.isError ? (
        <div className="mt-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive border-destructive/30 bg-destructive/10 text-destructive">
          {(settingsQuery.error as Error).message}
        </div>
      ) : (
        <div className="mt-5 space-y-3">
          {envOverride && (
            <div className="rounded-md border border-warning/30 bg-warning/15 p-3 text-xs text-warning border-warning/30 bg-warning/15 text-warning">
              <strong>Force-disabled via env var.</strong>{' '}
              <code>PPA_INVOICING_DISABLED=true</code> is set on Render — the
              toggle below is ignored until that env var is removed. Use this
              path for active incidents.
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-surface-muted px-4 py-3 border-border bg-surface-muted">
            <div>
              <p className="text-sm font-medium">
                Daily automation:{' '}
                <span
                  className={cn(
                    'font-semibold',
                    effectivelyEnabled
                      ? 'text-success'
                      : 'text-muted-foreground/70',
                  )}
                >
                  {effectivelyEnabled ? 'Enabled' : 'Paused'}
                </span>
              </p>
              <p className="mt-0.5 text-[11px] text-muted-foreground">
                Runs once per day around 10 AM EDT. Toggling here takes
                effect on the next cron tick — no deploy needed.
              </p>
            </div>
            <button
              type="button"
              onClick={() => mutation.mutate(!enabled)}
              disabled={mutation.isPending || envOverride}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition disabled:opacity-50',
                enabled
                  ? 'border-destructive/30 bg-destructive/10 text-destructive hover:bg-destructive/10 border-destructive/30 bg-destructive/10 text-destructive'
                  : 'border-success/30 bg-success/15 text-success hover:bg-success/15 border-success/30 bg-success/15 text-success',
              )}
            >
              {mutation.isPending ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : enabled ? (
                <Pause className="h-3 w-3" />
              ) : (
                <Play className="h-3 w-3" />
              )}
              {enabled ? 'Pause automation' : 'Resume automation'}
            </button>
          </div>
          {mutation.isError && (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-xs text-destructive border-destructive/30 bg-destructive/10 text-destructive">
              {(mutation.error as Error).message}
            </div>
          )}
        </div>
      )}
    </section>
  )
}

