// Video 3: answering a new lead in Messages (Conversations), on the real screens. The reply in the recording
// never left the browser: the capture answers the send request itself.
import React from 'react'
import { lookAt, OVERVIEW } from '../kit/camera'
import { box, grow, mid, Shots, typing, type CapturedSpec } from '../kit/captured'
import type { CaptureManifest } from '../kit/timeline'
import type { SceneDef } from '../kit/walkthrough'

const scenes = (cap: CaptureManifest): SceneDef[] => {
  const b = (shot: string, key: string) => box(cap, shot, key)
  const sarah = b('list', 'sarah')
  const james = b('list', 'james')
  const messagesTab = b('list', 'messagesTab')
  const latest = b('thread', 'latest')
  const form = b('thread', 'form')
  const composer = b('thread', 'composer')
  const send = b('thread', 'send')
  const reply = b('sent', 'reply')
  const delivered = b('sent', 'delivered')
  const from = b('sent', 'from')

  return [
    {
      id: 'open',
      label: 'Every lead, in one place',
      screen: () => <Shots cap={cap} t={0} steps={[{ at: 0, shot: 'list' }]} />,
      marks: (s) => [{ from: s.cue('Messages') - 0.25, to: s.length, box: grow(messagesTab, -4), radius: 16 }],
      camera: (s) => [{ at: 0, ...OVERVIEW }, lookAt(0.4, { x: 0, y: 140, w: 390, h: 420 }, { max: 1.5 }), lookAt(s.cue('Messages') - 0.6, { x: 0, y: 600, w: 390, h: 244 }, { max: 1.7 })],
    },
    {
      id: 'unread',
      label: 'New ones have a blue dot',
      hold: 0.4,
      screen: (t, s) => <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'list' }, { at: s.cue('Tap') + 0.3, shot: 'thread' }]} />,
      taps: (s) => [{ at: s.cue('Tap'), x: 200, y: mid(sarah).y }],
      marks: (s) => [
        { from: s.cue('bold') - 0.2, to: s.cue('Tap') + 0.2, box: grow(sarah, -4, -2), radius: 12 },
        { from: s.cue('bold') - 0.2, to: s.cue('Tap') - 0.3, box: grow(james, -4, -2), radius: 12 },
      ],
      notes: (s) => [{ from: s.cue('blue') - 0.1, to: s.cue('Tap') - 0.2, point: { x: 357, y: james.y + james.h - 6 }, text: 'Blue dot = not read yet', tone: 'amber', side: 'below' }],
      camera: (s) => [lookAt(0, { x: 0, y: 150, w: 390, h: 150 }, { max: 2.0 }), lookAt(s.cue('Tap') + 0.45, { x: 0, y: 120, w: 390, h: 300 }, { max: 1.6 })],
    },
    {
      id: 'read',
      label: 'Read what they sent',
      hold: 0.3,
      screen: () => <Shots cap={cap} t={0} steps={[{ at: 0, shot: 'thread' }]} />,
      marks: (s) => [
        { from: 0.2, to: s.cue('Missed') - 0.1, box: latest, radius: 18 },
        { from: s.cue('website') - 0.2, to: s.length, box: grow(form, 10, 10), radius: 12, tone: 'green' },
      ],
      camera: (s) => [lookAt(0, grow(latest, 10, 30), { max: 2.2 }), lookAt(s.cue('Missed') - 0.4, grow(form, 10, 40), { max: 2.0 })],
    },
    {
      id: 'reply',
      label: 'Reply at the bottom',
      hold: 0.9,
      screen: (t, s) => {
        const start = s.cue('Type') + 0.35
        const done = s.cue('Send') - 0.35
        return <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'thread' }, ...typing(start, done, ['typing-1', 'typing-2', 'typing-3', 'typing-4']), { at: s.cue('Send') + 0.35, shot: 'sent' }]} />
      },
      taps: (s) => [
        { at: s.cue('Type'), ...mid(composer) },
        { at: s.cue('Send'), ...mid(send) },
      ],
      marks: (s) => [
        { from: s.cue('box') - 0.2, to: s.cue('tap') - 0.1, box: composer, radius: 12 },
        { from: s.cue('tap') - 0.1, to: s.cue('Send') + 0.3, box: send, radius: 10 },
      ],
      camera: (s) => [lookAt(0, { x: 0, y: 690, w: 390, h: 150 }, { max: 2.1 }), lookAt(s.cue('Send') + 0.45, grow(reply, 20, 40), { max: 2.0 })],
    },
    {
      id: 'sent',
      label: 'Sent from your business number',
      hold: 0.7,
      screen: () => <Shots cap={cap} t={0} steps={[{ at: 0, shot: 'sent' }]} />,
      marks: (s) => [
        { from: s.cue('business') - 0.2, to: s.cue('see') - 0.1, box: grow(from, 6, 4), radius: 8 },
        { from: s.cue('Delivered') - 0.3, to: s.length, box: grow(delivered, 6, 4), radius: 8, tone: 'green' },
      ],
      camera: (s) => [lookAt(0, { x: 0, y: 700, w: 390, h: 144 }, { max: 2.0 }), lookAt(s.cue('see') - 0.5, { x: 40, y: reply.y - 20, w: 350, h: delivered.y + delivered.h - reply.y + 40 }, { max: 2.0 })],
    },
  ]
}

export const CONVERSATIONS: CapturedSpec = {
  scenes,
  endTitle: 'That’s a reply sent',
  endText: 'New leads ping your phone once notifications are on.',
}
