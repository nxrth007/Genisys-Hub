// Video 4: Contacts, then moving a job along the Pipeline (Opportunities) board, on the real screens.
import React from 'react'
import { lookAt, OVERVIEW } from '../kit/camera'
import { box, grow, mid, Shots, typing, type CapturedSpec } from '../kit/captured'
import type { Box, CaptureManifest } from '../kit/timeline'
import type { SceneDef } from '../kit/walkthrough'

/** The board scrolls sideways under a fixed header and tab bar. */
const BOARD = { top: 152, bottom: 786 }

const scenes = (cap: CaptureManifest): SceneDef[] => {
  const b = (shot: string, key: string) => box(cap, shot, key)
  // A job's card around its name (the recording measures the name).
  const card = (name: Box): Box => ({ x: name.x - 13, y: name.y - 12, w: 274, h: 99 })
  const header = (col: Box): Box => ({ x: col.x - 10, y: col.y - 8, w: 274, h: 46 })
  const search = b('contacts', 'search')
  const contactsTab = b('contacts', 'contactsTab')
  const linda = b('search-3', 'linda')
  const pipelineTab = b('board', 'pipelineTab')
  const sarahNew = b('board-new', 'sarah')
  const newColumn = b('board-new', 'column')
  const stage = b('edit', 'stage')
  const save = b('edit', 'save')
  const sarahMoved = b('moved', 'sarah')
  const robert = b('completed', 'robert')
  const doneColumn = b('completed', 'column')
  const searchField: Box = grow(search, 46, 12)

  return [
    {
      id: 'contacts',
      label: 'Everyone who reached out',
      screen: () => <Shots cap={cap} t={0} steps={[{ at: 0, shot: 'contacts' }]} />,
      marks: (s) => [
        { from: 0.2, to: s.cue('lists') + 0.3, box: grow(contactsTab, -4), radius: 16 },
        { from: s.cue('called') - 0.2, to: s.length, box: { x: 278, y: 296, w: 92, h: 440 }, radius: 12 },
      ],
      notes: (s) => [{ from: s.cue('texted') - 0.1, to: s.length - 0.1, point: { x: 324, y: 296 }, text: 'How each one found you', tone: 'amber', side: 'above' }],
      camera: (s) => [{ at: 0, ...OVERVIEW }, lookAt(s.cue('called') - 0.6, { x: 0, y: 280, w: 390, h: 300 }, { max: 1.6 })],
    },
    {
      id: 'search',
      label: 'Find anyone fast',
      hold: 0.7,
      screen: (t, s) => {
        const from = s.cue('Search') + 0.35
        return <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'contacts' }, ...typing(from, from + 0.9, ['search-1', 'search-2', 'search-3']), { at: s.cue('tap') + 0.3, shot: 'linda' }]} />
      },
      taps: (s) => [
        { at: s.cue('Search'), ...mid(search) },
        { at: s.cue('tap'), x: 200, y: mid(linda).y },
      ],
      marks: (s) => [
        { from: s.cue('Search') - 0.2, to: s.cue('tap') - 0.6, box: searchField, radius: 12 },
        { from: s.cue('tap') - 0.6, to: s.cue('tap') + 0.2, box: { x: 12, y: linda.y - 14, w: 366, h: 52 }, radius: 12 },
      ],
      camera: (s) => [lookAt(0, { x: 0, y: 170, w: 390, h: 200 }, { max: 2.0 }), lookAt(s.cue('tap') + 0.45, { x: 0, y: 60, w: 390, h: 320 }, { max: 1.6 })],
    },
    {
      id: 'board',
      label: 'Pipeline: your jobs board',
      screen: (t, s) => (
        <Shots
          cap={cap}
          t={t}
          steps={[
            { at: -99, shot: 'linda' },
            { at: s.cue('Pipeline') + 0.3, shot: 'board' },
            { at: s.cue('column') + 0.1, shot: 'board-new', slide: { dx: 300, top: BOARD.top, bottom: BOARD.bottom } },
          ]}
        />
      ),
      taps: (s) => [{ at: s.cue('Pipeline'), ...mid(pipelineTab) }],
      marks: (s) => [{ from: s.cue('stage') - 0.1, to: s.length, box: header(newColumn), radius: 12 }],
      camera: (s) => [lookAt(0, { x: 0, y: 640, w: 390, h: 200 }, { max: 1.6, dur: 0.5 }), lookAt(s.cue('Pipeline') + 0.45, { x: 0, y: 100, w: 390, h: 360 }, { max: 1.7 })],
    },
    {
      id: 'move',
      label: 'Move a job forward',
      hold: 1.2,
      screen: (t, s) => (
        <Shots
          cap={cap}
          t={t}
          steps={[
            { at: -99, shot: 'board-new' },
            { at: s.cue('card') + 0.3, shot: 'edit' },
            { at: s.cue('stage') + 0.3, shot: 'edit-stage', fade: 0 },
            { at: s.cue('Save') + 0.35, shot: 'moved', fade: 0.3 },
          ]}
        />
      ),
      taps: (s) => [
        { at: s.cue('card'), ...mid(card(sarahNew)) },
        { at: s.cue('pick'), ...mid(stage) },
        { at: s.cue('Save'), ...mid(save) },
      ],
      marks: (s) => [
        { from: s.cue('tap') - 0.3, to: s.cue('card') + 0.25, box: card(sarahNew), radius: 14 },
        { from: s.cue('pick') - 0.2, to: s.cue('tap', 2) - 0.1, box: stage, radius: 10 },
        { from: s.cue('tap', 2) - 0.1, to: s.cue('Save') + 0.3, box: save, radius: 10 },
        { from: s.cue('Save') + 0.6, to: s.length, box: card(sarahMoved), radius: 14, tone: 'green' },
      ],
      notes: (s) => [{ from: s.cue('Save') + 0.7, to: s.length - 0.05, point: { x: 150, y: card(sarahMoved).y + card(sarahMoved).h + 2 }, text: 'Now in Quote Given', tone: 'green', side: 'below' }],
      camera: (s) => [
        lookAt(0, card(sarahNew), { max: 2.0 }),
        lookAt(s.cue('card') + 0.4, { x: 0, y: 660, w: 390, h: 180 }, { max: 1.9 }),
        lookAt(s.cue('Save') + 0.5, { x: 0, y: 190, w: 390, h: 200 }, { max: 1.7 }),
      ],
    },
    {
      id: 'review',
      label: 'Finished jobs get a review request',
      hold: 0.7,
      screen: (t) => <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'moved' }, { at: 0.3, shot: 'completed', slide: { dx: 380, top: BOARD.top, bottom: BOARD.bottom } }]} />,
      marks: (s) => [
        { from: 1.0, to: s.cue('asks') - 0.1, box: header(doneColumn), radius: 12 },
        { from: s.cue('asks') - 0.2, to: s.length, box: card(robert), radius: 14, tone: 'green' },
      ],
      notes: (s) => [{ from: s.cue('review') - 0.3, to: s.length - 0.05, point: { x: robert.x + 120, y: robert.y + 90 }, text: 'Genisys texts them for a review', tone: 'green', side: 'below' }],
      camera: () => [lookAt(0.5, { x: 70, y: 190, w: 320, h: 200 }, { max: 1.8, dur: 1.0 })],
    },
  ]
}

export const CONTACTS_PIPELINE: CapturedSpec = {
  scenes,
  endTitle: 'Your jobs, at a glance',
  endText: 'Press and hold a card to drag it to a new stage, too.',
}
