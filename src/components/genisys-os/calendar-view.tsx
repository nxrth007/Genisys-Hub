'use client'

import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { Ban, CalendarPlus, ChevronLeft, ChevronRight, Copy, Plus, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { asCalendarSettings, durationsOf, recurringLabel, recurringOf } from '@/lib/hl/calendar-shared'
import { cant, changeChoice, reminderAhead, textChoice, type TextChoice } from '@/lib/hl/own-calendar-plan'
import type { StaffRow } from '@/lib/hl/staff'
import { contactLabel, useAccount, type PhoneNumberRow } from './bits'
import { useHlViewer } from './viewer'
import { confirmAction } from './confirm'
import { CancelAppointment, OwnHours, SetupCard, TextBox } from './own-calendar'
import { usePhoneWidth } from './phone-app'
import { Badge, Button, ErrorNote, Field, Input, Modal, Select, Spinner, Tabs, Textarea, copyText, hlFetch } from './ui'

/**
 * GHL's Calendar View: day, week and month, filtered by calendar and team
 * member, in the user's timezone (My preference) or the business's. Click a
 * time to book it, or block it off; click an appointment to change it.
 */

export type Appt = {
  id: string
  title: string
  startTime: string
  endTime: string
  status: string
  assignedTo: string | null
  assignedUserId: string | null
  address: string | null
  notes: string | null
  source: string | null
  token: string | null
  calendarId: string | null
  meta: unknown
  contact: { id: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; smsConsent: boolean; dnd: boolean } | null
  calendar: { id: string; name: string } | null
}
export type Cal = { id: string; name: string; kind: string | null; isActive: boolean; settings: unknown }
/** Busy on a team member's connected Google Calendar. */
export type Outside = { start: string; end: string; member: string | null }
export type RangeData = { calendars: Cal[]; appointments: Appt[]; staff: StaffRow[]; timezone: string; outside?: Outside[] }

export const STATUS_COLOR: Record<string, 'green' | 'blue' | 'red' | 'gray' | 'amber'> = { confirmed: 'blue', showed: 'green', noshow: 'red', cancelled: 'gray', new: 'amber', invalid: 'gray' }
const STATUS_LABEL: Record<string, string> = { confirmed: 'Confirmed', showed: 'Showed', noshow: 'No-show', cancelled: 'Cancelled', new: 'Unconfirmed', invalid: 'Invalid' }
const HOUR_PX = 48
const DAY_MS = 86_400_000

/** "2026-10-26" + n days. */
const addDays = (date: string, n: number) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d) + n * DAY_MS).toISOString().slice(0, 10)
}
const weekdayOf = (date: string) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}
const dateLabel = (date: string, o: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { ...o, timeZone: 'UTC' })
const startOfDay = (date: string, tz: string) => fromZonedTime(`${date}T00:00:00`, tz)
const timeIn = (iso: string | Date, tz: string) => formatInTimeZone(new Date(iso), tz, 'h:mm a')
const lengthLabel = (m: number) => (m % 60 === 0 ? `${m / 60} hr` : m > 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m} min`)
const membersOf = (a: Appt): string[] => {
  const m = (a.meta as { members?: unknown } | null)?.members
  return Array.isArray(m) ? m.filter((x): x is string => typeof x === 'string') : a.assignedUserId ? [a.assignedUserId] : []
}
const colorOf = (a: Appt, cals: Cal[]) => {
  const c = cals.find((x) => x.id === a.calendarId)
  const color = asCalendarSettings(c?.settings).eventColor
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : '#155EEF'
}

export function useRange(accountId: string, from: Date, to: Date, enabled = true) {
  return useQuery<RangeData>({
    queryKey: ['hl', 'appointments', accountId, from.toISOString(), to.toISOString()],
    queryFn: () => hlFetch(`/api/hl/accounts/${accountId}/appointments?from=${from.toISOString()}&to=${to.toISOString()}`),
    enabled,
  })
}

/** Can the business text customers yet? The number texts go out from (messages.ts sendingNumber) has to be approved. */
const textingOf = (numbers: PhoneNumberRow[] | undefined): 'live' | 'pending' | 'none' => {
  const active = (numbers ?? []).filter((n) => n.status === 'active')
  const from = active.find((n) => n.isDefault) ?? active[0]
  return !from ? 'none' : from.verificationStatus === 'approved' ? 'live' : 'pending'
}

type Prefs = { prefs: { weekStartsOn: number }; me: { timezone?: string } }

export function CalendarView({ accountId }: { accountId: string }) {
  const prefs = useQuery<Prefs>({ queryKey: ['hl', 'calendar-prefs', accountId], queryFn: () => hlFetch(`/api/hl/accounts/${accountId}/calendar-preferences`) })
  // A phone opens on the day (a week's seven columns don't fit); the view picked stays picked.
  const phone = usePhoneWidth()
  const [picked, setView] = useState<'day' | 'week' | 'month' | null>(null)
  const view = picked ?? (phone ? 'day' : 'week')
  const [anchor, setAnchor] = useState<string | null>(null)
  const [calFilter, setCalFilter] = useState('')
  const [userFilter, setUserFilter] = useState('')
  const [creating, setCreating] = useState<{ kind: 'appointment' | 'block'; date?: string; time?: string } | null>(null)
  const [open, setOpen] = useState<Appt | null>(null)
  const account = useAccount(accountId)
  const weekStart = prefs.data?.prefs.weekStartsOn ?? 0
  // The user's own timezone (My preference), else the business's.
  const tz = prefs.data?.me.timezone || account.data?.account.timezone || 'America/New_York'
  const today = formatInTimeZone(new Date(), tz, 'yyyy-MM-dd')
  const at = anchor ?? today
  const dates = useMemo(() => {
    if (view === 'day') return [at]
    if (view === 'week') {
      const first = addDays(at, -((weekdayOf(at) - weekStart + 7) % 7))
      return Array.from({ length: 7 }, (_, i) => addDays(first, i))
    }
    const monthStart = `${at.slice(0, 7)}-01`
    const first = addDays(monthStart, -((weekdayOf(monthStart) - weekStart + 7) % 7))
    return Array.from({ length: 42 }, (_, i) => addDays(first, i))
  }, [view, at, weekStart])
  const from = startOfDay(dates[0], tz)
  const to = startOfDay(addDays(dates[dates.length - 1], 1), tz)
  const q = useRange(accountId, from, to, !!prefs.data && !!account.data)
  const cals = q.data?.calendars ?? []
  // Nothing can be booked or blocked without a calendar, so the buttons wait for one: the client makes it here (own-calendar.tsx).
  const noCalendars = !!q.data && cals.length === 0
  const { admin } = useHlViewer()
  const texting = textingOf(account.data?.numbers)
  // Their hours are kept in the business's timezone, whatever this viewer's own is.
  const businessTz = account.data?.account.timezone ?? tz
  const staff = q.data?.staff ?? []
  const shown = (q.data?.appointments ?? []).filter((a) => (!calFilter || a.calendarId === calFilter) && (!userFilter || membersOf(a).includes(userFilter)))
  // Google busy times: the filtered user's, else the filtered calendar's team's, else everyone's.
  const calTeam = calFilter ? teamFor(cals.find((c) => c.id === calFilter), staff).map((m) => m.key) : null
  const outside = (q.data?.outside ?? []).filter((b) => !!b.member && (userFilter ? b.member === userFilter : !calTeam || calTeam.includes(b.member)))
  const step = (dir: number) => setAnchor(view === 'day' ? addDays(at, dir) : view === 'week' ? addDays(at, 7 * dir) : (() => {
    const [y, m] = at.split('-').map(Number)
    const d = new Date(Date.UTC(y, m - 1 + dir, 1))
    return d.toISOString().slice(0, 10)
  })())
  const title =
    view === 'day'
      ? dateLabel(at, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
      : view === 'week'
        ? `${dateLabel(dates[0], { month: 'short', day: 'numeric' })} – ${dateLabel(dates[6], { month: 'short', day: 'numeric', year: 'numeric' })}`
        : dateLabel(`${at.slice(0, 7)}-15`, { month: 'long', year: 'numeric' })
  // The same, short enough for a phone's toolbar.
  const shortTitle =
    view === 'day'
      ? dateLabel(at, { weekday: 'short', month: 'short', day: 'numeric' })
      : view === 'week'
        ? `${dateLabel(dates[0], { month: 'short', day: 'numeric' })} – ${dateLabel(dates[6], { month: 'short', day: 'numeric' })}`
        : dateLabel(`${at.slice(0, 7)}-15`, { month: 'short', year: 'numeric' })

  return (
    <div className="flex flex-col gap-3 px-3 py-3 sm:gap-4 sm:px-6 sm:py-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => setAnchor(null)}>
          Today
        </Button>
        <Button size="sm" aria-label="Previous" onClick={() => step(-1)}>
          <ChevronLeft className="h-4 w-4" />
        </Button>
        <Button size="sm" aria-label="Next" onClick={() => step(1)}>
          <ChevronRight className="h-4 w-4" />
        </Button>
        <h1 className="gos-title ml-1 min-w-0 truncate pt-[0.08em] text-[19px] sm:text-[25px]">
          <span className="sm:hidden">{shortTitle}</span>
          <span className="hidden sm:inline">{title}</span>
        </h1>
        <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline">{tz.replace(/_/g, ' ')}</span>
        <div className="flex w-full flex-wrap items-center gap-2 sm:ml-auto sm:w-auto">
          {!noCalendars && (
          <>
          {/* On a phone a filter with nothing to choose between (one calendar, one person) gives its row back. */}
          <Select className={cn('h-8 w-auto text-[12.5px]', cals.length < 2 && !calFilter && 'hidden sm:block')} value={calFilter} onChange={(e) => setCalFilter(e.target.value)}>
            <option value="">All calendars</option>
            {cals.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name.trim()}
              </option>
            ))}
          </Select>
          <Select className={cn('h-8 w-auto text-[12.5px]', staff.length < 2 && !userFilter && 'hidden sm:block')} value={userFilter} onChange={(e) => setUserFilter(e.target.value)}>
            <option value="">All users</option>
            {staff.map((s) => (
              <option key={s.id} value={s.ghlId ?? s.id}>
                {s.name}
              </option>
            ))}
          </Select>
          </>
          )}
          <div className="flex rounded-md border border-border p-0.5">
            {(['day', 'week', 'month'] as const).map((v) => (
              <button key={v} type="button" onClick={() => setView(v)} className={cn('rounded-md px-3 py-1 text-[12.5px] font-medium capitalize transition', view === v ? 'bg-foreground/[0.12] text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                {v}
              </button>
            ))}
          </div>
          {!noCalendars && (
            <>
              <Button size="sm" icon={<Ban className="h-3.5 w-3.5" />} onClick={() => setCreating({ kind: 'block', date: view === 'month' ? today : at })} aria-label="Block time">
                <span className="hidden sm:inline">Block time</span>
                <span className="sm:hidden">Block</span>
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon={<Plus className="h-3.5 w-3.5" />}
                onClick={() => setCreating({ kind: 'appointment', date: view === 'month' ? today : at })}
                aria-label="New appointment"
                className="ml-auto sm:ml-0"
              >
                <span className="hidden sm:inline">New appointment</span>
                <span className="sm:hidden">New</span>
              </Button>
            </>
          )}
        </div>
      </div>
      {noCalendars ? <SetupCard accountId={accountId} tz={businessTz} texting={texting} admin={admin} /> : <OwnHours accountId={accountId} calendars={cals} tz={businessTz} texting={texting} />}
      {q.isLoading || !prefs.data || !account.data ? (
        <div className="flex justify-center py-16">
          <Spinner />
        </div>
      ) : view === 'month' ? (
        <MonthGrid
          dates={dates}
          month={at.slice(0, 7)}
          today={today}
          tz={tz}
          appts={shown}
          cals={cals}
          onOpen={setOpen}
          onDay={(d) => {
            setAnchor(d)
            setView('day')
          }}
        />
      ) : (
        <TimeGrid dates={dates} today={today} tz={tz} appts={shown} cals={cals} outside={outside} staff={staff} onOpen={setOpen} onPick={noCalendars ? undefined : (date, time) => setCreating({ kind: 'appointment', date, time })} />
      )}
      <ErrorNote error={q.error || prefs.error} />
      {creating && q.data && (
        <NewAppointment
          accountId={accountId}
          data={q.data}
          tz={tz}
          texting={texting}
          initial={creating}
          calendarId={calFilter}
          userId={userFilter}
          onClose={() => setCreating(null)}
        />
      )}
      {open && q.data && <AppointmentDrawer accountId={accountId} a={open} data={q.data} tz={tz} onClose={() => setOpen(null)} />}
    </div>
  )
}

function MonthGrid({ dates, month, today, tz, appts, cals, onOpen, onDay }: { dates: string[]; month: string; today: string; tz: string; appts: Appt[]; cals: Cal[]; onOpen: (a: Appt) => void; onDay: (d: string) => void }) {
  const byDay = new Map<string, Appt[]>()
  for (const a of appts) {
    const k = formatInTimeZone(new Date(a.startTime), tz, 'yyyy-MM-dd')
    byDay.set(k, [...(byDay.get(k) ?? []), a])
  }
  return (
    <div className="overflow-hidden gos-slab rounded-md border border-border">
      <div className="grid grid-cols-7 border-b border-border">
        {dates.slice(0, 7).map((d) => (
          <p key={d} className="eyebrow px-2 py-2 text-muted-foreground">
            {dateLabel(d, { weekday: 'short' })}
          </p>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {dates.map((d) => {
          const list = byDay.get(d) ?? []
          return (
            <div key={d} className={cn('min-h-[58px] border-b border-r border-border-soft p-1 sm:min-h-[110px] sm:p-1.5 [&:nth-child(7n)]:border-r-0', !d.startsWith(month) && 'bg-surface-muted/40')}>
              <button type="button" onClick={() => onDay(d)} className={cn('mb-1 w-fit rounded px-1.5 font-mono text-[11px] hover:bg-muted', d === today ? 'bg-primary text-primary-foreground hover:bg-primary' : d.startsWith(month) ? 'text-foreground/80' : 'text-muted-foreground/50')}>
                {Number(d.slice(8))}
              </button>
              {/* A phone: a dot per booking (a day's seventh of the screen has no room for names); the day opens on a tap. */}
              {list.length > 0 && (
                <button type="button" onClick={() => onDay(d)} aria-label={`${list.length} on ${dateLabel(d, { month: 'long', day: 'numeric' })}`} className="flex w-full flex-wrap items-center gap-[3px] px-1 py-0.5 sm:hidden">
                  {list.slice(0, 4).map((a) => (
                    <span key={a.id} className="h-1.5 w-1.5" style={{ background: a.source === 'block' ? '#98A2B3' : colorOf(a, cals), opacity: a.status === 'cancelled' ? 0.4 : 1 }} />
                  ))}
                  {list.length > 4 && <span className="font-mono text-[9.5px] leading-none text-muted-foreground">+{list.length - 4}</span>}
                </button>
              )}
              <div className="hidden flex-col gap-0.5 sm:flex">
                {list.slice(0, 3).map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onOpen(a)}
                    className={cn('flex items-center gap-1 truncate rounded px-1.5 py-0.5 text-left text-[11px] transition hover:bg-muted', a.status === 'cancelled' && 'text-muted-foreground line-through')}
                  >
                    <span className="h-1.5 w-1.5 shrink-0" style={{ background: a.source === 'block' ? '#98A2B3' : colorOf(a, cals) }} />
                    <span className="truncate">
                      {timeIn(a.startTime, tz)} {a.source === 'block' ? a.title : a.contact ? contactLabel(a.contact) : a.title}
                    </span>
                  </button>
                ))}
                {list.length > 3 && (
                  <button type="button" onClick={() => onDay(d)} className="px-1.5 text-left font-mono text-[10.5px] text-muted-foreground hover:text-foreground">
                    +{list.length - 3} more
                  </button>
                )}
              </div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** Overlapping appointments side by side: a column each, as wide as their overlap allows. */
function layout(items: { a: Appt; start: number; end: number }[]) {
  const sorted = [...items].sort((x, y) => x.start - y.start || y.end - x.end)
  const placed: { a: Appt; start: number; end: number; col: number; cols: number }[] = []
  let cluster: typeof placed = []
  let clusterEnd = -Infinity
  const close = () => {
    const cols = Math.max(1, ...cluster.map((c) => c.col + 1))
    for (const c of cluster) c.cols = cols
    cluster = []
  }
  for (const it of sorted) {
    if (it.start >= clusterEnd) {
      close()
      clusterEnd = -Infinity
    }
    const used = cluster.filter((c) => c.end > it.start).map((c) => c.col)
    let col = 0
    while (used.includes(col)) col++
    const p = { ...it, col, cols: 1 }
    cluster.push(p)
    placed.push(p)
    clusterEnd = Math.max(clusterEnd, it.end)
  }
  close()
  return placed
}

/** Busy times that overlap, run together, with whose they are. */
function mergeBusy(items: { start: number; end: number; name: string }[]) {
  const out: { start: number; end: number; names: string[] }[] = []
  for (const it of [...items].sort((x, y) => x.start - y.start)) {
    const last = out[out.length - 1]
    if (last && it.start < last.end) {
      last.end = Math.max(last.end, it.end)
      if (!last.names.includes(it.name)) last.names.push(it.name)
    } else out.push({ start: it.start, end: it.end, names: [it.name] })
  }
  return out
}

function TimeGrid({
  dates,
  today,
  tz,
  appts,
  cals,
  outside,
  staff,
  onOpen,
  onPick,
}: {
  dates: string[]
  today: string
  tz: string
  appts: Appt[]
  cals: Cal[]
  outside: Outside[]
  staff: StaffRow[]
  onOpen: (a: Appt) => void
  /** Clicking an empty time books there; none while there's no calendar to book on. */
  onPick?: (date: string, time: string) => void
}) {
  const scroller = useRef<HTMLDivElement>(null)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    // Start the day at 7 AM, like GHL.
    if (scroller.current) scroller.current.scrollTop = 7 * HOUR_PX
    const t = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])
  const columns = dates.map((d) => {
    const start = startOfDay(d, tz).getTime()
    const end = startOfDay(addDays(d, 1), tz).getTime()
    const items = appts
      .map((a) => ({ a, start: Math.max(new Date(a.startTime).getTime(), start), end: Math.min(new Date(a.endTime).getTime(), end) }))
      .filter((x) => x.end > x.start)
    const busy = mergeBusy(
      outside
        .map((b) => ({ start: Math.max(new Date(b.start).getTime(), start), end: Math.min(new Date(b.end).getTime(), end), name: staff.find((s) => s.id === b.member || s.ghlId === b.member)?.name ?? 'Team member' }))
        .filter((x) => x.end > x.start),
    )
    return { date: d, start, end, placed: layout(items), busy }
  })
  const pxPerMs = HOUR_PX / 3_600_000
  return (
    // A week on a phone keeps readable columns and scrolls sideways; a day fits as it is.
    <div className="overflow-hidden gos-slab rounded-md border border-border">
      <div className="overflow-x-auto">
      <div className={cn(dates.length > 1 && 'min-w-[620px] sm:min-w-0')}>
      <div className="grid border-b border-border" style={{ gridTemplateColumns: `56px repeat(${dates.length}, minmax(0, 1fr))` }}>
        <span />
        {dates.map((d) => (
          <p key={d} className={cn('px-2 py-2 text-center text-[12px]', d === today ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
            {dateLabel(d, { weekday: 'short' })} <span className={cn('tabular-nums', d === today && 'ml-0.5 bg-foreground px-1.5 py-0.5 text-background')}>{Number(d.slice(8))}</span>
          </p>
        ))}
      </div>
      <div ref={scroller} className="relative max-h-[62dvh] overflow-y-auto overscroll-contain sm:max-h-[640px]">
        <div className="grid" style={{ gridTemplateColumns: `56px repeat(${dates.length}, minmax(0, 1fr))`, height: 24 * HOUR_PX }}>
          <div className="relative">
            {Array.from({ length: 24 }, (_, h) => (
              <p key={h} className="absolute right-2 -translate-y-1/2 font-mono text-[10.5px] text-muted-foreground" style={{ top: h * HOUR_PX }}>
                {h === 0 ? '' : `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`}
              </p>
            ))}
          </div>
          {columns.map((col) => (
            <div
              key={col.date}
              className={cn('relative border-l border-border-soft', onPick && 'cursor-pointer')}
              onClick={(e) => {
                if (!onPick || e.target !== e.currentTarget) return
                const y = e.nativeEvent.offsetY
                const minutes = Math.max(0, Math.min(24 * 60 - 15, Math.floor((y / HOUR_PX) * 4) * 15))
                onPick(col.date, `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`)
              }}
            >
              {Array.from({ length: 24 }, (_, h) => (
                <span key={h} className="pointer-events-none absolute inset-x-0 border-t border-border-soft" style={{ top: h * HOUR_PX }} />
              ))}
              {col.busy.map((b) => (
                <span
                  key={b.start}
                  title={`Busy in Google Calendar: ${b.names.join(', ')} · ${timeIn(new Date(b.start), tz)}–${timeIn(new Date(b.end), tz)}`}
                  className="pointer-events-none absolute inset-x-0 overflow-hidden border-y border-border-soft px-1.5 py-0.5 text-[10.5px] leading-tight text-muted-foreground"
                  style={{ top: (b.start - col.start) * pxPerMs, height: Math.max(12, (b.end - b.start) * pxPerMs), background: 'repeating-linear-gradient(-45deg, rgba(152,162,179,.12), rgba(152,162,179,.12) 4px, transparent 4px, transparent 9px)' }}
                >
                  {(b.end - b.start) * pxPerMs > 18 && <span className="block truncate">Busy · {b.names.join(', ')}</span>}
                </span>
              ))}
              {col.date === today && now >= col.start && now < col.end && <span className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-destructive" style={{ top: (now - col.start) * pxPerMs }} />}
              {col.placed.map(({ a, start, end, col: c, cols }) => {
                const block = a.source === 'block'
                const color = block ? '#98A2B3' : colorOf(a, cals)
                const height = Math.max(20, (end - start) * pxPerMs - 2)
                return (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => onOpen(a)}
                    title={`${a.title} · ${timeIn(a.startTime, tz)}–${timeIn(a.endTime, tz)}`}
                    className={cn('absolute flex flex-col overflow-hidden rounded-md border border-foreground/20 px-2 py-1 text-left text-[11px] leading-tight shadow-sm transition hover:border-foreground/60', a.status === 'cancelled' && 'opacity-50 line-through')}
                    style={{
                      top: (start - col.start) * pxPerMs + 1,
                      height,
                      left: `calc(${(c / cols) * 100}% + 2px)`,
                      width: `calc(${100 / cols}% - 4px)`,
                      // Steel, with the calendar's own colour down its left edge.
                      background: block ? 'repeating-linear-gradient(45deg, #1d1d1d, #1d1d1d 6px, #141414 6px, #141414 12px)' : 'linear-gradient(180deg, #262626, #1a1a1a)',
                      borderLeft: `3px solid color-mix(in oklab, ${color} 60%, #c4c4c4)`,
                    }}
                  >
                    <span className="block truncate font-semibold text-foreground">{block ? a.title : a.contact ? contactLabel(a.contact) : a.title}</span>
                    {height > 32 && (
                      <span className="block truncate text-muted-foreground">
                        {timeIn(a.startTime, tz)} · {block ? (a.assignedTo ?? a.calendar?.name ?? 'Blocked') : (a.calendar?.name ?? a.title)}
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      </div>
      </div>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------------------
// New appointment / blocked-off time
// ---------------------------------------------------------------------------

type ContactHit = { id: string; firstName: string | null; lastName: string | null; phone: string | null; email: string | null; smsConsent: boolean; dnd: boolean }

function teamFor(cal: Cal | undefined, staff: StaffRow[]) {
  const members = asCalendarSettings(cal?.settings).teamMembers ?? []
  return members
    .filter((m) => m.selected !== false)
    .map((m) => ({ key: m.userId, name: staff.find((s) => s.id === m.userId || s.ghlId === m.userId)?.name ?? 'Team member' }))
}

function NewAppointment({
  accountId,
  data,
  tz,
  texting,
  initial,
  calendarId,
  userId,
  onClose,
}: {
  accountId: string
  data: RangeData
  tz: string
  texting: 'live' | 'pending' | 'none'
  initial: { kind: 'appointment' | 'block'; date?: string; time?: string }
  calendarId: string
  userId: string
  onClose: () => void
}) {
  const qc = useQueryClient()
  const { admin } = useHlViewer()
  const usable = data.calendars.filter((c) => c.isActive).concat(data.calendars.filter((c) => !c.isActive))
  const [kind, setKind] = useState(initial.kind)
  const [calId, setCalId] = useState(calendarId || usable[0]?.id || '')
  const cal = data.calendars.find((c) => c.id === calId)
  const lengths = durationsOf(asCalendarSettings(cal?.settings))
  const [member, setMember] = useState(userId)
  const [date, setDate] = useState(initial.date ?? formatInTimeZone(new Date(), tz, 'yyyy-MM-dd'))
  const [time, setTime] = useState(initial.time ?? '09:00')
  const [endTime, setEndTime] = useState(() => {
    const [h, m] = (initial.time ?? '09:00').split(':').map(Number)
    const end = Math.min(24 * 60 - 1, h * 60 + m + 60)
    return `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`
  })
  const [length, setLength] = useState<number>(lengths[0] ?? 30)
  const [search, setSearch] = useState('')
  const [contact, setContact] = useState<ContactHit | null>(null)
  const [fresh, setFresh] = useState<{ firstName: string; lastName: string; phone: string; email: string } | null>(null)
  const [title, setTitle] = useState('')
  const [address, setAddress] = useState('')
  const [notes, setNotes] = useState('')
  const [status, setStatus] = useState<'confirmed' | 'new'>('confirmed')
  const [anyway, setAnyway] = useState(false)
  const [once, setOnce] = useState(false)
  /** The "text them" box, once touched. */
  const [texts, setTexts] = useState<boolean | null>(null)
  /** When the form opened: what "a day before" and "already passed" are measured from. */
  const [now] = useState(() => new Date())
  const team = teamFor(cal, data.staff)
  const repeats = recurringOf(asCalendarSettings(cal?.settings))
  const hits = useQuery<{ contacts: ContactHit[] }>({
    queryKey: ['hl', 'contact-search', accountId, search],
    queryFn: () => hlFetch(`/api/hl/accounts/${accountId}/contacts?q=${encodeURIComponent(search)}`),
    enabled: kind === 'appointment' && !contact && !fresh && search.trim().length >= 2,
    staleTime: 30_000,
  })
  const iso = (d: string, t: string) => fromZonedTime(`${d}T${t}:00`, tz).toISOString()
  // On the calendar the client set up, the form says which texts go and lets them say no. Calendars Genisys made text as they're set up to.
  const who = contact ?? (fresh ? { phone: fresh.phone, smsConsent: false, dnd: false } : null)
  const choice =
    kind === 'appointment' && who && date && time && asCalendarSettings(cal?.settings).ownSetup === true
      ? textChoice({ texting, phone: who.phone, agreed: who.smsConsent, stopped: who.dnd, start: fromZonedTime(`${date}T${time}:00`, tz), now, unconfirmed: status === 'new' })
      : null
  const textThem = !!choice?.can && (texts ?? choice.on)
  const save = useMutation({
    mutationFn: () =>
      hlFetch(`/api/hl/accounts/${accountId}/appointments`, {
        method: 'POST',
        json:
          kind === 'block'
            ? { kind, calendarId: calId || null, assignedUserId: member || null, start: iso(date, time), end: iso(date, endTime), title: title || 'Blocked off', notes }
            : {
                kind,
                calendarId: calId,
                contactId: contact?.id,
                contact: contact ? undefined : fresh,
                start: iso(date, time),
                duration: length,
                assignedUserId: member || null,
                title: title || undefined,
                address: address || undefined,
                notes,
                status,
                ignoreAvailability: anyway,
                once,
                ...(choice ? { textThem, agreedToTexts: textThem && choice.records } : {}),
              },
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['hl', 'appointments', accountId] })
      onClose()
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={kind === 'block' ? 'Block off time' : 'New appointment'}
      description={`Times are in ${tz.replace(/_/g, ' ')}.`}
      width="max-w-xl"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={kind === 'appointment' ? !calId || (!contact && !fresh?.firstName) : !calId && !member} onClick={() => save.mutate()}>
            {kind === 'block' ? 'Block it off' : 'Book appointment'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <Tabs
          value={kind}
          onChange={setKind}
          tabs={[
            { key: 'appointment', label: 'Appointment' },
            { key: 'block', label: 'Blocked off time' },
          ]}
        />
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Calendar">
            <Select
              value={calId}
              onChange={(e) => {
                setCalId(e.target.value)
                setMember('')
                setLength(durationsOf(asCalendarSettings(data.calendars.find((c) => c.id === e.target.value)?.settings))[0] ?? 30)
              }}
            >
              {kind === 'block' && <option value="">No calendar (just the team member)</option>}
              {usable.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name.trim()}
                  {c.isActive ? '' : ' (off)'}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Team member">
            <Select value={member} onChange={(e) => setMember(e.target.value)}>
              <option value="">{kind === 'block' ? (calId ? 'The whole calendar' : 'Pick someone') : team.length ? 'Whoever is free (round robin)' : 'No one in particular'}</option>
              {(kind === 'block' ? data.staff.map((s) => ({ key: s.ghlId ?? s.id, name: s.name })) : team).map((m) => (
                <option key={m.key} value={m.key}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>

        {kind === 'appointment' && (
          <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
            <p className="text-[12.5px] font-medium text-muted-foreground">Contact</p>
            {contact ? (
              <div className="flex items-center justify-between gap-2 text-[13.5px]">
                <span className="text-foreground">
                  {contactLabel(contact)}
                  <span className="ml-2 font-mono text-[11.5px] text-muted-foreground">{contact.phone ?? contact.email ?? ''}</span>
                </span>
                <button type="button" className="text-[12.5px] text-primary hover:underline" onClick={() => { setContact(null); setTexts(null) }}>
                  Change
                </button>
              </div>
            ) : fresh ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <Input placeholder="First name" value={fresh.firstName} onChange={(e) => setFresh({ ...fresh, firstName: e.target.value })} />
                <Input placeholder="Last name" value={fresh.lastName} onChange={(e) => setFresh({ ...fresh, lastName: e.target.value })} />
                <Input placeholder="Mobile phone" value={fresh.phone} onChange={(e) => setFresh({ ...fresh, phone: e.target.value })} />
                <Input placeholder="Email" value={fresh.email} onChange={(e) => setFresh({ ...fresh, email: e.target.value })} />
                <button type="button" className="w-fit text-[12.5px] text-primary hover:underline" onClick={() => { setFresh(null); setTexts(null) }}>
                  Search contacts instead
                </button>
              </div>
            ) : (
              <>
                <Input placeholder="First or last name, phone or email" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
                {hits.isFetching && <Spinner />}
                {(hits.data?.contacts ?? []).slice(0, 6).map((c) => (
                  <button key={c.id} type="button" onClick={() => setContact(c)} className="flex items-center justify-between rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-muted">
                    <span className="text-foreground">{contactLabel(c)}</span>
                    <span className="font-mono text-[11.5px] text-muted-foreground">{c.phone ?? c.email ?? ''}</span>
                  </button>
                ))}
                <button type="button" className="w-fit text-[12.5px] text-primary hover:underline" onClick={() => setFresh({ firstName: search.trim().split(' ')[0] ?? '', lastName: search.trim().split(' ').slice(1).join(' '), phone: '', email: '' })}>
                  + New contact
                </button>
              </>
            )}
          </div>
        )}

        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label={kind === 'block' ? 'From' : 'Starts'}>
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          {kind === 'block' ? (
            <Field label="Until">
              <Input type="time" value={endTime} onChange={(e) => setEndTime(e.target.value)} />
            </Field>
          ) : (
            <Field label="Length">
              <Select value={length} onChange={(e) => setLength(Number(e.target.value))}>
                {[...new Set([...lengths, 15, 30, 45, 60, 90, 120])].sort((a, b) => a - b).map((m) => (
                  <option key={m} value={m}>
                    {lengthLabel(m)}
                  </option>
                ))}
              </Select>
            </Field>
          )}
        </div>
        <Field label="Title" hint={kind === 'block' ? undefined : 'Blank: the calendar’s appointment title'}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={kind === 'block' ? 'Blocked off' : ''} />
        </Field>
        {kind === 'appointment' && (
          <Field label="Location" hint="Blank: the calendar’s meeting location">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
        )}
        <Field label="Notes">
          <Textarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {kind === 'appointment' && (
          <div className="flex flex-wrap items-center gap-4 text-[13px] text-foreground/90">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={status === 'new'} onChange={(e) => setStatus(e.target.checked ? 'new' : 'confirmed')} /> Unconfirmed
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} /> Book anyway (outside its hours or over other bookings)
            </label>
          </div>
        )}
        {kind === 'appointment' && repeats && (
          <div className="flex flex-wrap items-center gap-3 rounded-md border border-border bg-muted/30 px-3 py-2 text-[13px] text-foreground/90">
            <span>{recurringLabel(repeats)}: the rest of the series is booked with this one.</span>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={once} onChange={(e) => setOnce(e.target.checked)} /> Just this one
            </label>
          </div>
        )}
        {choice && <TextBox choice={choice} checked={textThem} onChange={setTexts} />}
        {kind === 'appointment' && admin && <p className="text-[12px] text-muted-foreground">Booking fires the calendar’s “Appointment booked” automations, like a booking from the page.</p>}
        <ErrorNote error={save.error || hits.error} />
      </div>
    </Modal>
  )
}

// ---------------------------------------------------------------------------
// The appointment drawer
// ---------------------------------------------------------------------------

const ACTIONS: { status: string; label: string }[] = [
  { status: 'confirmed', label: 'Confirmed' },
  { status: 'showed', label: 'Showed' },
  { status: 'noshow', label: 'No-show' },
  { status: 'cancelled', label: 'Cancel' },
]

export function AppointmentDrawer({ accountId, a, data, tz, onClose }: { accountId: string; a: Appt; data: RangeData; tz: string; onClose: () => void }) {
  const qc = useQueryClient()
  const { admin } = useHlViewer()
  const block = a.source === 'block'
  const cal = data.calendars.find((c) => c.id === a.calendarId)
  const rules = asCalendarSettings(cal?.settings)
  const team = teamFor(cal, data.staff)
  const length0 = Math.round((new Date(a.endTime).getTime() - new Date(a.startTime).getTime()) / 60_000)
  const [date, setDate] = useState(formatInTimeZone(new Date(a.startTime), tz, 'yyyy-MM-dd'))
  const [time, setTime] = useState(formatInTimeZone(new Date(a.startTime), tz, 'HH:mm'))
  const [length, setLength] = useState(length0)
  const [member, setMember] = useState(a.assignedUserId ?? '')
  const [title, setTitle] = useState(a.title)
  const [address, setAddress] = useState(a.address ?? '')
  const [notes, setNotes] = useState(a.notes ?? '')
  const [anyway, setAnyway] = useState(false)
  const [status, setStatus] = useState(a.status)
  const refresh = () => qc.invalidateQueries({ queryKey: ['hl', 'appointments', accountId] })
  const start = fromZonedTime(`${date}T${time}:00`, tz).toISOString()
  const newTime = new Date(start).getTime() !== new Date(a.startTime).getTime()
  const moved = newTime || length !== length0
  // On a calendar they set up, a move or a cancellation is texted to the customer only if they tick the box, every time.
  const account = useAccount(accountId)
  const [now] = useState(() => new Date())
  const [texts, setTexts] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  const own = !block && rules.ownSetup === true
  // Until we know whether the business can text, Save and Cancel wait: nobody should miss the box on a slow phone.
  const checking = own && !!a.contact && account.isPending
  const choiceFor = (change: 'moved' | 'cancelled', at: string): TextChoice | null => {
    if (!own || !a.contact) return null
    if (!account.data) return cant(account.isError ? 'We couldn’t check whether texts can go out. Call them to let them know.' : 'Checking whether we can text them…')
    return changeChoice({ change, texting: textingOf(account.data.numbers), phone: a.contact.phone, agreed: a.contact.smsConsent, stopped: a.contact.dnd, start: new Date(at), now })
  }
  const moveChoice = newTime && !['cancelled', 'invalid'].includes(status) ? choiceFor('moved', start) : null
  const cancelChoice = cancelling ? choiceFor('cancelled', a.startTime) : null
  const textMove = texts && !!moveChoice?.can
  const save = useMutation({
    mutationFn: (extra: Record<string, unknown> = {}) =>
      hlFetch(`/api/hl/accounts/${accountId}/appointments/${a.id}`, {
        method: 'PATCH',
        json: {
          title,
          notes,
          ...(block ? {} : { address }),
          ...(member !== (a.assignedUserId ?? '') ? { assignedUserId: member || null } : {}),
          // Cancelling on their own calendar cancels the time the customer knows, not one typed here and never saved.
          ...(moved && !(own && extra.status === 'cancelled') ? { start, duration: length, ignoreAvailability: anyway, ...(moveChoice ? { textThem: textMove, agreedToTexts: textMove && moveChoice.records } : {}) } : {}),
          ...extra,
        },
      }),
    onSuccess: (_d, extra) => {
      if (extra && typeof extra.status === 'string') setStatus(extra.status)
      setCancelling(false)
      refresh()
      if (!extra || !extra.status) onClose()
    },
  })
  const remove = useMutation({
    mutationFn: () => hlFetch(`/api/hl/accounts/${accountId}/appointments/${a.id}`, { method: 'DELETE' }),
    onSuccess: () => {
      refresh()
      onClose()
    },
  })
  const manage = a.token ? `${typeof window === 'undefined' ? '' : window.location.origin}/hl/a/${a.token}` : null
  const series = (a.meta as { series?: { id?: string; index?: number; count?: number } } | null)?.series
  const who = a.contact ? contactLabel(a.contact) : a.title
  if (cancelling)
    return (
      <CancelAppointment
        who={who}
        when={formatInTimeZone(new Date(a.startTime), tz, 'EEE, MMM d · h:mm a')}
        choice={cancelChoice}
        saving={save.isPending}
        waiting={checking}
        error={save.error}
        onKeep={() => setCancelling(false)}
        onCancel={(textThem) => save.mutate({ status: 'cancelled', textThem, agreedToTexts: textThem && !!cancelChoice?.records })}
      />
    )
  return (
    <Modal
      open
      onClose={onClose}
      title={block ? 'Blocked off time' : who}
      description={`${formatInTimeZone(new Date(a.startTime), tz, 'EEE, MMM d · h:mm a')} – ${timeIn(a.endTime, tz)}${a.calendar ? ` · ${a.calendar.name.trim()}` : ''}`}
      width="max-w-xl"
      footer={
        <div className="flex w-full flex-wrap items-center gap-2">
          {block ? (
            <Button variant="ghost" className="text-destructive" icon={<Trash2 className="h-3.5 w-3.5" />} loading={remove.isPending} onClick={() => void confirmAction('Delete this blocked-off time?', 'Delete', { danger: true }).then((ok) => ok && remove.mutate())}>
              Delete
            </Button>
          ) : (
            ACTIONS.map((x) => (
              <Button
                key={x.status}
                size="sm"
                variant={status === x.status ? 'primary' : 'ghost'}
                className={x.status === 'cancelled' && status !== 'cancelled' ? 'text-destructive' : undefined}
                disabled={status === x.status || save.isPending || (newTime && checking)}
                onClick={() => x.status === 'cancelled' && own ? setCancelling(true) : void (x.status !== 'cancelled' ? Promise.resolve(true) : confirmAction(admin ? 'Cancel this appointment? Its “Appointment status: cancelled” automations run, and its reminders stop.' : 'Cancel this appointment? Its reminders stop.', 'Cancel appointment')).then((ok) => ok && save.mutate({ status: x.status }))}
              >
                {x.label}
              </Button>
            ))
          )}
          {!block && series?.id && (series.index ?? 0) + 1 < (series.count ?? 0) && (
            <Button
              size="sm"
              variant="ghost"
              className="text-destructive"
              disabled={save.isPending}
              onClick={() =>
                void confirmAction('Cancel this one and the rest of its series? This one’s “Appointment status: cancelled” automations run (once), and every one’s reminders stop.', 'Cancel the series').then((ok) => ok && save.mutate({ status: 'cancelled', series: 'following' }))
              }
            >
              Cancel the rest of the series
            </Button>
          )}
          {/* Together at the right, also when a phone wraps them onto their own row. */}
          <span className="ml-auto flex gap-2">
            <Button onClick={onClose}>Close</Button>
            <Button variant="primary" loading={save.isPending} disabled={newTime && checking} onClick={() => save.mutate({})}>
              Save
            </Button>
          </span>
        </div>
      }
    >
      <div className="flex flex-col gap-3">
        {!block && (
          <div className="flex flex-wrap items-center gap-2 text-[13px]">
            <Badge color={STATUS_COLOR[status] ?? 'gray'}>{STATUS_LABEL[status] ?? status}</Badge>
            {a.source === 'booking' && <span className="text-muted-foreground">Booked online</span>}
            {a.source === 'manual' && <span className="text-muted-foreground">Booked by staff</span>}
            {series?.count && <span className="text-muted-foreground">{`Series: ${(series.index ?? 0) + 1} of ${series.count}`}</span>}
            {a.contact && (
              <Link href={`/genisys-os/${accountId}/conversations?contact=${a.contact.id}`} className="ml-auto text-primary hover:underline">
                Open conversation
              </Link>
            )}
          </div>
        )}
        {a.contact && (
          <p className="font-mono text-[12px] text-muted-foreground">
            {[a.contact.phone, a.contact.email].filter(Boolean).join(' · ')}
          </p>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Date">
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </Field>
          <Field label="Starts">
            <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </Field>
          <Field label="Length">
            <Select value={length} onChange={(e) => setLength(Number(e.target.value))}>
              {[...new Set([length0, ...durationsOf(asCalendarSettings(cal?.settings)), 15, 30, 45, 60, 90, 120, 240])].sort((x, y) => x - y).map((m) => (
                <option key={m} value={m}>
                  {lengthLabel(m)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Team member">
            <Select value={member} onChange={(e) => setMember(e.target.value)}>
              <option value="">{block ? (a.calendarId ? 'The whole calendar' : '—') : 'No one in particular'}</option>
              {(block || !team.length ? data.staff.map((s) => ({ key: s.ghlId ?? s.id, name: s.name })) : team).map((m) => (
                <option key={m.key} value={m.key}>
                  {m.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Title">
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </Field>
        </div>
        {!block && (
          <Field label="Location">
            <Input value={address} onChange={(e) => setAddress(e.target.value)} />
          </Field>
        )}
        <Field label="Notes">
          <Textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        {moved && !block && (
          <label className="flex items-center gap-2 text-[13px] text-foreground/90">
            <input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} /> Move it anyway (outside the calendar’s hours or over other bookings)
          </label>
        )}
        {moveChoice && <TextBox choice={moveChoice} checked={textMove} onChange={setTexts} empty={`Left empty, we don’t text them about the change, so let them know.${reminderAhead(rules, a.meta, new Date(start), now) && a.contact?.smsConsent ? ' Their reminder still goes out before the new time.' : ''}`} />}
        {manage && !(rules.allowReschedule === false && rules.allowCancellation === false) && (
          <button type="button" className="flex w-fit items-center gap-1.5 text-[12.5px] text-primary hover:underline" onClick={() => copyText(manage)}>
            <Copy className="h-3.5 w-3.5" /> Copy their reschedule / cancel link
          </button>
        )}
        {!a.calendarId && !block && (
          <p className="flex items-center gap-1.5 text-[12px] text-muted-foreground">
            <CalendarPlus className="h-3.5 w-3.5" /> Not on a calendar (its calendar was deleted, or it came from GoHighLevel without one).
          </p>
        )}
        <ErrorNote error={save.error || remove.error} />
      </div>
    </Modal>
  )
}

