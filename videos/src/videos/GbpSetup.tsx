// Video 1: setting up (or claiming) a Google Business Profile, the way /gbp-setup/<token> walks a contractor through it.
import React from 'react'
import { lookAt, OVERVIEW } from '../kit/camera'
import { buildTimeline, type VoiceIndex } from '../kit/timeline'
import { Walkthrough, type SceneDef } from '../kit/walkthrough'
import { TITLES } from '../narration.js'
import {
  AppSwitch,
  GenisysPage,
  GF,
  GM,
  GN,
  GoogleAreas,
  GoogleLocation,
  GoogleManaged,
  GoogleName,
  GooglePeople,
  GoogleProfile,
  GoogleSettings,
  GoogleSignIn,
  GoogleVerify,
  GP,
  GV,
  mid,
  typed,
} from './gbp/screens'

const c01 = (v: number) => Math.min(1, Math.max(0, v))
const LINK = 'https://maps.app.goo.gl/x7Rk2…'
const AREAS = ['Springfield, MA', 'Chicopee, MA', 'Holyoke, MA']

export const GBP_SCENES: SceneDef[] = [
  {
    id: 'intro',
    label: 'Keep your Genisys page open',
    screen: () => <GenisysPage step={1} />,
    camera: (s) => [{ at: 0, ...OVERVIEW }, lookAt(s.cue('Genisys'), { x: 10, y: 60, w: 370, h: 180 }, { max: 1.9 })],
    marks: (s) => [{ from: s.cue('Genisys'), to: s.length - 0.2, box: { x: 14, y: 140, w: 362, h: 62 } }],
  },
  {
    id: 'claim',
    step: 'Step 1 of 5',
    label: 'Already on Google? Claim it',
    hold: 0.5,
    screen: (t, s) => {
      const tType = s.cue('Type')
      const picked = t >= s.cue('pick') + 0.2
      return (
        <AppSwitch
          t={t}
          at={s.cue('Claim') + 0.35}
          from={<GenisysPage step={1} />}
          to={<GoogleName find value={picked ? 'Summit Ridge Roofing' : typed('Summit Ridge', t, tType + 0.1, 14)} suggest={picked ? 0 : c01((t - (tType + 0.75)) / 0.3)} />}
        />
      )
    },
    taps: (s) => [
      { at: s.cue('Claim'), ...mid(GN.claimButton) },
      { at: s.cue('pick'), ...mid(GF.suggest) },
    ],
    marks: (s) => [
      { from: 0.2, to: s.cue('Claim') + 0.3, box: GN.claimCard, radius: 18 },
      { from: s.cue('pick') - 0.7, to: s.cue('pick') + 0.2, box: GF.suggest, radius: 12 },
    ],
    camera: (s) => [
      lookAt(0, { x: 16, y: 210, w: 358, h: 170 }, { max: 2.1 }),
      { at: s.cue('Claim') + 0.4, x: 195, y: 300, zoom: 1.3 },
      lookAt(s.cue('Type') - 0.1, { x: 16, y: 96, w: 358, h: 300 }, { max: 1.9 }),
    ],
  },
  {
    id: 'taken',
    step: 'Step 1 of 5',
    label: 'Someone else has it? Request access',
    hold: 0.5,
    screen: (t, s) => <GoogleManaged requested={t >= s.cue('Request') + 0.15} />,
    taps: (s) => [{ at: s.cue('Request'), ...mid(GM.request) }],
    marks: (s) => [
      { from: 0.3, to: s.cue('Request') - 0.7, box: { x: 16, y: 96, w: 358, h: 74 }, tone: 'amber', radius: 12 },
      { from: s.cue('Request') - 0.7, to: s.cue('Request') + 0.2, box: GM.request, radius: 30 },
    ],
    notes: (s) => [{ from: s.cue('text') - 0.1, to: s.length, point: { x: 195, y: GM.request.y + GM.request.h + 8 }, side: 'below', text: 'Or text us. We’ll sort it out.', tone: 'brand' }],
    camera: (s) => [lookAt(0, { x: 16, y: 90, w: 358, h: 250 }, { max: 1.8 }), lookAt(s.cue('Request') - 0.6, { x: 16, y: 240, w: 358, h: 280 }, { max: 1.8 })],
  },
  {
    id: 'create',
    step: 'Step 1 of 5',
    label: 'Not on Google? Start a new profile',
    screen: (t, s) => <AppSwitch t={t} at={s.cue('Start') + 0.35} from={<GenisysPage step={1} />} to={<GoogleSignIn />} />,
    taps: (s) => [{ at: s.cue('Start'), ...mid(GN.newButton) }],
    marks: (s) => [
      { from: 0.2, to: s.cue('Start') + 0.3, box: GN.newCard, radius: 18 },
      { from: s.cue('own') - 0.1, to: s.length, box: { x: 16, y: 230, w: 358, h: 76 }, radius: 18 },
    ],
    camera: (s) => [lookAt(0, { x: 16, y: 360, w: 358, h: 170 }, { max: 2.1 }), { at: s.cue('Start') + 0.4, x: 195, y: 300, zoom: 1.3 }, lookAt(s.cue('own') - 0.4, { x: 16, y: 110, w: 358, h: 220 }, { max: 1.9 })],
  },
  {
    id: 'copy',
    step: 'Step 2 of 5',
    label: 'Copy in your answers',
    hold: 0.5,
    screen: (t, s) => {
      const copied = t >= s.cue('Copy') + 0.08 ? 0 : undefined
      const tPaste = s.cue('paste')
      return (
        <AppSwitch
          t={t}
          at={s.cue('switch')}
          from={<GenisysPage step={2} copied={copied} />}
          to={<GoogleName value={t >= tPaste + 0.12 ? 'Summit Ridge Roofing' : ''} paste={t >= tPaste + 0.12 ? 0 : c01((t - (tPaste - 0.7)) / 0.2)} />}
        />
      )
    },
    taps: (s) => [
      { at: s.cue('Copy'), ...mid(GN.copy(0)) },
      { at: s.cue('paste'), ...mid(GF.paste) },
    ],
    marks: (s) => [{ from: s.cue('Copy') - 0.7, to: s.cue('switch'), box: GN.copy(0), radius: 14 }],
    camera: (s) => [lookAt(0, { x: 16, y: 140, w: 358, h: 190 }, { max: 2.1 }), lookAt(s.cue('switch') + 0.3, { x: 16, y: 170, w: 358, h: 150 }, { max: 2.1 })],
  },
  {
    id: 'storefront',
    step: 'Step 2 of 5',
    label: 'The #1 mistake: tap No',
    hold: 0.4,
    screen: (t, s) => {
      const tNo = s.cue('No')
      const tThen = s.cue('Then')
      const startAreas = tThen + 0.45
      const each = (s.cue('home') - startAreas) / AREAS.length
      const done = AREAS.filter((_, i) => t >= startAreas + (i + 1) * each - 0.05)
      const cur = AREAS[done.length]
      const typing = cur ? typed(cur, t, startAreas + done.length * each, 28) : ''
      return <AppSwitch t={t} at={tThen + 0.05} dur={0.4} from={<GoogleLocation choice={t >= tNo + 0.08 ? 'no' : null} />} to={<GoogleAreas chips={done} typing={typing} />} />
    },
    taps: (s) => [
      { at: s.cue('No'), ...mid(GF.no) },
      { at: s.cue('Then') - 0.3, ...mid(GF.next) },
    ],
    marks: (s) => [
      { from: 0.3, to: s.cue('No') - 0.4, box: GF.question, tone: 'amber', radius: 12 },
      { from: s.cue('No') - 0.4, to: s.cue('Then'), box: GF.no, tone: 'amber' },
    ],
    notes: (s) => [
      { from: s.cue('tap') - 0.2, to: s.cue('Then') - 0.1, point: { x: 195, y: GF.no.y + GF.no.h + 6 }, side: 'below', text: 'You go to your customers? Tap No', tone: 'amber' },
      { from: s.cue('only') - 0.1, to: s.cue('home') - 0.15, point: { x: 195, y: 420 }, side: 'below', text: 'Only towns you drive to · up to 20', tone: 'amber' },
      { from: s.cue('home') - 0.1, to: s.length, point: { x: 195, y: 420 }, side: 'below', text: '🔒 Your home address stays private', tone: 'green' },
    ],
    camera: (s) => [
      lookAt(0, { x: 20, y: 100, w: 350, h: 200 }, { max: 1.8 }),
      lookAt(s.cue('tap') - 0.6, { x: 20, y: 300, w: 350, h: 160 }, { max: 2.0 }),
      lookAt(s.cue('Then') + 0.15, { x: 20, y: 96, w: 350, h: 280 }, { max: 1.8 }),
    ],
  },
  {
    id: 'manager',
    step: 'Step 3 of 5',
    label: 'Add Genisys as a manager',
    screen: (t, s) => {
      const tSettings = s.cue('Business')
      const tPeople = s.cue('People')
      return (
        <AppSwitch
          t={t}
          at={tPeople + 0.25}
          dur={0.4}
          from={<AppSwitch t={t} at={tSettings + 0.25} dur={0.4} from={<GoogleProfile menu={c01((t - s.cue('three') - 0.1) / 0.2)} />} to={<GoogleSettings />} />}
          to={<GooglePeople dialog={0} email="" open={false} role={false} sent={false} />}
        />
      )
    },
    taps: (s) => [
      { at: s.cue('three'), ...mid(GP.dots) },
      { at: s.cue('Business'), ...mid(GP.settingsItem) },
      { at: s.cue('People'), ...mid(GP.peopleRow) },
    ],
    camera: (s) => [
      lookAt(0, { x: 0, y: 60, w: 390, h: 260 }, { max: 1.6 }),
      lookAt(s.cue('three') - 0.6, { x: 140, y: 100, w: 240, h: 180 }, { max: 2.3 }),
      lookAt(s.cue('Business') + 0.3, { x: 0, y: 110, w: 390, h: 200 }, { max: 1.9 }),
      lookAt(s.cue('People') + 0.3, { x: 0, y: 70, w: 390, h: 200 }, { max: 1.8 }),
    ],
  },
  {
    id: 'invite',
    step: 'Step 3 of 5',
    label: 'Add Genisys as a manager',
    hold: 0.9,
    screen: (t, s) => {
      const tInvite = s.cue('Invite')
      return (
        <GooglePeople
          dialog={c01((t - s.cue('Add') - 0.1) / 0.25)}
          email={t >= s.cue('paste') + 0.1 ? 'alex@leadgenisys.com' : ''}
          open={t >= s.cue('choose') + 0.05 && t < s.cue('Manager') + 0.1}
          role={t >= s.cue('Manager') + 0.1}
          sent={t >= tInvite + 0.35}
        />
      )
    },
    taps: (s) => [
      { at: s.cue('Add'), ...mid(GP.add) },
      { at: s.cue('paste'), ...mid(GP.email) },
      { at: s.cue('choose'), ...mid(GP.access) },
      { at: s.cue('Manager'), ...mid(GP.manager) },
      { at: s.cue('Invite'), ...mid(GP.invite) },
    ],
    notes: (s) => [{ from: s.cue('paste') - 0.1, to: s.cue('choose') + 0.2, point: { x: 195, y: GP.email.y - 4 }, side: 'above', text: 'alex@leadgenisys.com', tone: 'brand' }],
    camera: (s) => [
      lookAt(0, { x: 0, y: 90, w: 390, h: 180 }, { max: 1.9 }),
      lookAt(s.cue('Add') + 0.15, { x: 14, y: 286, w: 362, h: 340 }, { max: 1.7, dur: 0.6 }),
      lookAt(s.cue('Invite') + 0.45, { x: 0, y: 150, w: 390, h: 190 }, { max: 1.9 }),
    ],
  },
  {
    id: 'verify',
    step: 'Step 4 of 5',
    label: 'Verify with Google',
    screen: (t, s) => <GoogleVerify checks={['street', 'truck', 'tools', 'prove'].reduce((n, w) => n + c01((t - s.cue(w)) / 0.25), 0)} />,
    camera: (s) => [lookAt(0, { x: 0, y: 90, w: 390, h: 300 }, { max: 1.6 }), lookAt(s.cue('street') - 0.6, GV.checks, { max: 1.9 })],
  },
  {
    id: 'finish',
    step: 'Step 5 of 5',
    label: 'Send us your profile link',
    hold: 0.6,
    screen: (t, s) => {
      const tPaste = s.cue('Paste')
      return (
        <AppSwitch
          t={t}
          at={tPaste - 0.55}
          from={<GoogleProfile sheet={c01((t - s.cue('Share') - 0.1) / 0.35)} copied={t >= s.cue('copy') + 0.1} />}
          to={<GenisysPage step={5} link={t >= tPaste + 0.15 ? LINK : ''} done={t >= s.cue('done') + 0.25} />}
        />
      )
    },
    taps: (s) => [
      { at: s.cue('Share'), ...mid(GP.share) },
      { at: s.cue('copy'), ...mid(GP.copyLink) },
      { at: s.cue('Paste'), ...mid(GN.link) },
      { at: s.cue('done'), ...mid(GN.done) },
    ],
    notes: (s) => [{ from: s.cue('Google') - 0.1, to: s.length, point: { x: 195, y: 330 }, side: 'below', text: '⏳ Google’s check can take a few days', tone: 'brand' }],
    camera: (s) => [
      lookAt(0, { x: 16, y: 240, w: 358, h: 90 }, { max: 2.0 }),
      lookAt(s.cue('Share') + 0.3, { x: 0, y: 520, w: 390, h: 230 }, { max: 1.7 }),
      lookAt(s.cue('Paste') - 0.3, { x: 16, y: 200, w: 358, h: 200 }, { max: 1.9 }),
    ],
  },
]

export const GbpSetup: React.FC<{ voice: VoiceIndex | null }> = ({ voice }) => {
  if (!voice) return null
  const timeline = buildTimeline(voice, GBP_SCENES)
  return (
    <Walkthrough
      scenes={GBP_SCENES}
      timeline={timeline}
      title={TITLES['gbp-setup']}
      kicker={`${Math.round(timeline.total)}-second walkthrough`}
      endTitle="You’re all set"
      endText="Stuck on a step? Reply to our text and we’ll help."
    />
  )
}
