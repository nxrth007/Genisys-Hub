// Video 2: booking a customer in by hand, on the real Calendar screens (Calendar tab → New → contact → time → Book).
import React from 'react'
import { lookAt, OVERVIEW } from '../kit/camera'
import { box, grow, mid, Shots, typing, type CapturedSpec } from '../kit/captured'
import type { CaptureManifest } from '../kit/timeline'
import type { SceneDef } from '../kit/walkthrough'

const scenes = (cap: CaptureManifest): SceneDef[] => {
  const b = (shot: string, key: string) => box(cap, shot, key)
  const calendarTab = b('start', 'calendarTab')
  const newButton = b('calendar', 'newButton')
  const ten = b('calendar', 'tenAm')
  const noon = b('calendar', 'noon')
  // The empty stretch of the day between 10 AM and noon.
  const emptyTime: typeof ten = { x: 72, y: ten.y + ten.h / 2, w: 303, h: noon.y - ten.y }
  const contact = b('form', 'contact')
  const result = b('search-3', 'result')
  const newContact = b('search-3', 'newContact')
  const [date, time, length, book] = ['date', 'time', 'length', 'book'].map((k) => b('picked', k))
  const appointment = b('booked', 'appointment')
  const fields = { x: 12, y: date.y - 26, w: 366, h: length.y + length.h - date.y + 32 }

  return [
    {
      id: 'open',
      label: 'Open your calendar',
      screen: (t, s) => <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'start' }, { at: s.cue('Calendar') + 0.3, shot: 'calendar' }]} />,
      taps: (s) => [{ at: s.cue('Calendar'), ...mid(calendarTab) }],
      marks: (s) => [{ from: s.cue('tap') - 0.2, to: s.cue('Calendar') + 0.25, box: grow(calendarTab, -4), radius: 16 }],
      camera: (s) => [{ at: 0, ...OVERVIEW }, lookAt(s.cue('tap') - 0.8, { x: 0, y: 640, w: 390, h: 200 }, { max: 1.8 }), lookAt(s.cue('Calendar') + 0.5, { x: 0, y: 60, w: 390, h: 520 }, { max: 1.5 })],
    },
    {
      id: 'new',
      label: 'Start a new appointment',
      hold: 0.9,
      screen: (t, s) => <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'calendar' }, { at: s.spokenEnd + 0.75, shot: 'form' }]} />,
      taps: (s) => [{ at: s.spokenEnd + 0.45, ...mid(newButton) }],
      marks: (s) => [
        { from: s.cue('New') - 0.3, to: s.cue('You') + 0.1, box: newButton, radius: 10 },
        { from: s.cue('empty') - 0.1, to: s.spokenEnd + 0.05, box: emptyTime, radius: 10, tone: 'green' },
        { from: s.spokenEnd + 0.05, to: s.spokenEnd + 0.7, box: newButton, radius: 10 },
      ],
      camera: (s) => [
        lookAt(0, { x: 190, y: 120, w: 200, h: 90 }, { max: 2.3 }),
        lookAt(s.cue('empty') - 0.6, { x: 20, y: 300, w: 360, h: 240 }, { max: 1.7 }),
        lookAt(s.spokenEnd - 0.4, { x: 190, y: 120, w: 200, h: 90 }, { max: 2.3, dur: 0.7 }),
        lookAt(s.spokenEnd + 0.8, { x: 0, y: 40, w: 390, h: 430 }, { max: 1.6 }),
      ],
    },
    {
      id: 'contact',
      label: 'Pick the customer',
      hold: 0.9,
      screen: (t, s) => {
        const from = s.cue('search') + 0.3
        return (
          <Shots
            cap={cap}
            t={t}
            steps={[{ at: -99, shot: 'form' }, ...typing(from, from + 1.0, ['search-1', 'search-2', 'search-3']), { at: s.spokenEnd + 0.75, shot: 'picked', fade: 0 }]}
          />
        )
      },
      taps: (s) => [
        { at: s.cue('search'), ...mid(contact) },
        { at: s.spokenEnd + 0.45, ...mid(result) },
      ],
      marks: (s) => [
        { from: s.cue('Contact') - 0.2, to: s.cue('search') + 1.3, box: contact, radius: 10 },
        { from: s.cue('search') + 1.4, to: s.cue('New customer') - 0.1, box: grow(result, 0, 2), radius: 10 },
        { from: s.cue('New contact') - 0.2, to: s.spokenEnd + 0.1, box: grow(newContact, 6, 4), radius: 10, tone: 'green' },
        { from: s.spokenEnd + 0.1, to: s.spokenEnd + 0.7, box: grow(result, 0, 2), radius: 10 },
      ],
      camera: () => [lookAt(0, { x: 16, y: 330, w: 358, h: 150 }, { max: 2.3 })],
    },
    {
      id: 'time',
      label: 'Set the day, time and length',
      hold: 0.6,
      screen: (t, s) => (
        <Shots
          cap={cap}
          t={t}
          steps={[
            { at: -99, shot: 'picked' },
            { at: s.cue('date') + 0.35, shot: 'date', fade: 0 },
            { at: s.cue('start') + 0.35, shot: 'time', fade: 0 },
            { at: s.cue('long') + 0.35, shot: 'length', fade: 0 },
          ]}
        />
      ),
      taps: (s) => [
        { at: s.cue('date'), ...mid(date) },
        { at: s.cue('start'), ...mid(time) },
        { at: s.cue('long'), ...mid(length) },
      ],
      marks: (s) => [
        { from: s.cue('date') - 0.25, to: s.cue('start') - 0.1, box: date, radius: 8 },
        { from: s.cue('start') - 0.1, to: s.cue('long') - 0.1, box: time, radius: 8 },
        { from: s.cue('long') - 0.1, to: s.length, box: length, radius: 8 },
      ],
      camera: () => [lookAt(0, fields, { max: 2.0 })],
    },
    {
      id: 'book',
      label: 'Book it',
      hold: 1.0,
      screen: (t, s) => <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'length' }, { at: s.cue('Book') + 0.35, shot: 'booked' }]} />,
      taps: (s) => [{ at: s.cue('Book'), ...mid(book) }],
      marks: (s) => [
        { from: 0.1, to: s.cue('Book') + 0.25, box: book, radius: 10 },
        { from: s.cue('calendar') - 0.1, to: s.length, box: appointment, radius: 8, tone: 'green' },
      ],
      notes: (s) => [{ from: s.cue('right') - 0.2, to: s.length - 0.1, point: { x: appointment.x + appointment.w / 2, y: appointment.y + appointment.h + 6 }, text: 'Booked for 11:00 AM', tone: 'green', side: 'below' }],
      camera: (s) => [lookAt(0, { x: 150, y: 700, w: 240, h: 140 }, { max: 2.1 }), lookAt(s.cue('Book') + 0.45, { x: 40, y: 330, w: 340, h: 220 }, { max: 1.8 })],
    },
  ]
}

export const MANUAL_APPOINTMENT: CapturedSpec = {
  scenes,
  endTitle: 'It’s on your calendar',
  endText: 'Tap the booking any time to change or cancel it.',
}
