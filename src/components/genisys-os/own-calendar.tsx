'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, Check } from 'lucide-react'
import { cn } from '@/lib/utils'
import { asCalendarSettings } from '@/lib/hl/calendar-shared'
import { checkOwnCalendar, daysPicked, OWN_CALENDAR_START, ownHoursLabel, readOwnCalendar, VISIT_LENGTHS, type OwnCalendar, type TextChoice } from '@/lib/hl/own-calendar-plan'
import type { Cal } from './calendar-view'
import { Button, ErrorNote, Field, Input, Modal, Select, hlFetch } from './ui'

/**
 * A client sets up their own calendar (Alex, 2027-01-01): the days they work, their hours, how long an
 * estimate takes. The card shows until there's a calendar; after that, one line with a way to change the hours.
 */

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const lengthLabel = (m: number) => (m < 60 ? `${m} minutes` : m === 60 ? '1 hour' : `${m / 60} hours`)

/** "Eastern Time" */
function zoneName(tz: string): string {
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')
    return part?.value ?? tz.replace(/_/g, ' ')
  } catch {
    return tz.replace(/_/g, ' ')
  }
}

/** The "text them" box, or why no text can go. `empty`: what an unticked box means, under it. */
export function TextBox({ choice, checked, onChange, empty }: { choice: TextChoice; checked: boolean; onChange: (on: boolean) => void; empty?: string }) {
  if (!choice.can) return <p className="rounded-md border border-border px-3 py-2.5 text-[13px] text-muted-foreground">{choice.why}</p>
  return (
    <label className="flex items-start gap-2 rounded-md border border-border px-3 py-2.5 text-[13px] text-foreground/90">
      <input type="checkbox" className="mt-[3px]" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {choice.label}
        {empty && !checked && <span className="mt-0.5 block text-[12.5px] text-muted-foreground">{empty}</span>}
      </span>
    </label>
  )
}

/** Cancelling an appointment on their own calendar: the question, with the box for telling the customer. */
export function CancelAppointment({ who, when, choice, saving, waiting, error, onKeep, onCancel }: { who: string; when: string; choice: TextChoice | null; saving: boolean; waiting: boolean; error: unknown; onKeep: () => void; onCancel: (textThem: boolean) => void }) {
  const [texts, setTexts] = useState(false)
  const textThem = texts && !!choice?.can
  return (
    <Modal
      open
      onClose={onKeep}
      title="Cancel this appointment?"
      description={`${who} · ${when}`}
      footer={
        <>
          <Button onClick={onKeep}>Keep it</Button>
          <Button variant="danger" loading={saving} disabled={waiting} onClick={() => onCancel(textThem)}>
            Cancel appointment
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-[13.5px] text-muted-foreground">It stays on your calendar as cancelled, and no reminder goes out.</p>
        {choice && <TextBox choice={choice} checked={textThem} onChange={setTexts} empty="Left empty, we don’t text them, so let them know." />}
        <ErrorNote error={error} />
      </div>
    </Modal>
  )
}

/** No calendar yet: the button that makes one. */
export function SetupCard({ accountId, tz, texting, admin }: { accountId: string; tz: string; texting: 'live' | 'pending' | 'none'; admin: boolean }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="gos-slab flex flex-col gap-4 rounded-md border border-border bg-surface p-5 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3.5">
        <CalendarDays className="mt-0.5 h-5 w-5 shrink-0 text-foreground/80" />
        <div className="min-w-0">
          <p className="text-[16px] font-semibold tracking-tight text-foreground">Set up your calendar</p>
          <p className="mt-1 max-w-xl text-[13.5px] text-muted-foreground">
            Pick the days and hours you work. Then you can book customers in, block off time, and have us text them a reminder the day before.
            {admin && (
              <>
                {' '}
                For online booking or more than one calendar, use{' '}
                <Link href={`/genisys-os/${accountId}/calendars?tab=settings`} className="font-medium text-primary hover:underline">
                  Calendar Settings
                </Link>
                .
              </>
            )}
          </p>
        </div>
      </div>
      <Button variant="primary" className="shrink-0" onClick={() => setOpen(true)}>
        Set up my calendar
      </Button>
      {open && <OwnCalendarForm accountId={accountId} tz={tz} texting={texting} onClose={() => setOpen(false)} />}
    </div>
  )
}

/** Their days and hours in one line, with Change hours. Nothing for a calendar Genisys made. */
export function OwnHours({ accountId, calendars, tz, texting }: { accountId: string; calendars: Cal[]; tz: string; texting: 'live' | 'pending' | 'none' }) {
  const [open, setOpen] = useState(false)
  const own = calendars.map((c) => readOwnCalendar(asCalendarSettings(c.settings))).find((c) => c !== null)
  if (!own) return null
  return (
    <div className="text-[12.5px] text-muted-foreground">
      Your hours: {ownHoursLabel(own)}.{' '}
      <button type="button" className="font-medium text-primary hover:underline" onClick={() => setOpen(true)}>
        Change hours
      </button>
      {open && <OwnCalendarForm accountId={accountId} tz={tz} texting={texting} current={own} onClose={() => setOpen(false)} />}
    </div>
  )
}

function OwnCalendarForm({ accountId, tz, texting, current, onClose }: { accountId: string; tz: string; texting: 'live' | 'pending' | 'none'; current?: OwnCalendar; onClose: () => void }) {
  const qc = useQueryClient()
  const start = current ?? OWN_CALENDAR_START
  const first = start.days[0]
  const [on, setOn] = useState<number[]>(start.days.map((d) => d.day))
  const [same, setSame] = useState(start.days.every((d) => d.from === first.from && d.to === first.to))
  const [all, setAll] = useState({ from: first.from, to: first.to })
  /** Every day's own hours, kept while the day is off so turning it back on brings them back. */
  const [each, setEach] = useState(() => DAYS.map((_, day) => start.days.find((d) => d.day === day) ?? { day, from: first.from, to: first.to }))
  const [minutes, setMinutes] = useState(start.minutes)
  const [tried, setTried] = useState(false)
  const picked: OwnCalendar = { days: on.map((day) => (same ? { day, ...all } : { day, from: each[day].from, to: each[day].to })), minutes }
  const checked = checkOwnCalendar(picked)
  const save = useMutation({
    mutationFn: () => hlFetch(`/api/hl/accounts/${accountId}/calendar-setup`, { method: 'POST', json: picked }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['hl', 'appointments', accountId] })
      onClose()
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={current ? 'Change your hours' : 'Set up your calendar'}
      description={`Times are in ${zoneName(tz)}.`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            loading={save.isPending}
            onClick={() => {
              setTried(true)
              if ('value' in checked) save.mutate()
            }}
          >
            {current ? 'Save hours' : 'Set up my calendar'}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <p className="text-[13px] font-medium text-foreground/90">Which days do you work?</p>
          <div className="grid grid-cols-7 gap-1.5">
            {DAYS.map((name, day) => {
              const yes = on.includes(day)
              return (
                <button
                  key={day}
                  type="button"
                  aria-pressed={yes}
                  aria-label={name}
                  onClick={() => setOn(yes ? on.filter((d) => d !== day) : [...on, day].sort((a, b) => a - b))}
                  className={cn('flex h-[52px] flex-col items-center justify-center gap-0.5 rounded-md border text-[13px] font-medium', yes ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-muted-foreground hover:text-foreground')}
                >
                  {name.slice(0, 3)}
                  {/* Colour alone can be read backwards, so a working day is ticked and the others say Off. */}
                  <span className="flex h-4 items-center text-[11px] font-normal leading-none">{yes ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : 'Off'}</span>
                </button>
              )
            })}
          </div>
          <p aria-live="polite" className="text-[13px] text-foreground/90">
            {daysPicked(on)}
          </p>
        </div>

        <div className="flex flex-col gap-2">
          {same ? (
            <div className="grid grid-cols-2 gap-3">
              <Field label="From">
                <Input type="time" value={all.from} onChange={(e) => setAll({ ...all, from: e.target.value })} />
              </Field>
              <Field label="Until">
                <Input type="time" value={all.to} onChange={(e) => setAll({ ...all, to: e.target.value })} />
              </Field>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              {on.map((day) => (
                <div key={day} className="grid grid-cols-[34px_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2">
                  <span className="text-[13px] text-foreground/90">{DAYS[day].slice(0, 3)}</span>
                  <Input type="time" aria-label={`${DAYS[day]} from`} value={each[day].from} onChange={(e) => setEach(each.map((x) => (x.day === day ? { ...x, from: e.target.value } : x)))} />
                  <Input type="time" aria-label={`${DAYS[day]} until`} value={each[day].to} onChange={(e) => setEach(each.map((x) => (x.day === day ? { ...x, to: e.target.value } : x)))} />
                </div>
              ))}
            </div>
          )}
          <button
            type="button"
            className="w-fit text-[12.5px] font-medium text-primary hover:underline"
            onClick={() => {
              if (same) setEach(each.map((x) => ({ ...x, ...all })))
              else if (on.length) setAll({ from: each[on[0]].from, to: each[on[0]].to })
              setSame(!same)
            }}
          >
            {same ? 'Different hours on some days' : 'Same hours every day'}
          </button>
        </div>

        <Field label="How long does an estimate take?">
          <Select value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {VISIT_LENGTHS.map((m) => (
              <option key={m} value={m}>
                {lengthLabel(m)}
              </option>
            ))}
          </Select>
        </Field>

        {!current && (
          <p className="text-[12.5px] text-muted-foreground">
            Only you book here; customers can’t book themselves. When you book someone who’s OK with texts, they get a confirmation and a reminder the day before.
            {texting !== 'live' && ' Those texts start once your business number is approved for texting.'}
          </p>
        )}
        <ErrorNote error={(tried && 'error' in checked ? checked.error : null) || save.error} />
      </div>
    </Modal>
  )
}
