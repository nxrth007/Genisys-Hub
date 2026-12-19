// Video 5: putting Genisys OS on the home screen (iPhone: Safari's Share → Add to Home Screen; Android: Install),
// then turning on notifications. The Genisys OS screens are recorded; the phone and browser around them are drawn.
import React from 'react'
import { AbsoluteFill } from 'remotion'
import { lookAt, OVERVIEW } from '../kit/camera'
import { box, grow, mid, shift, ShotImage, Shots, type CapturedSpec } from '../kit/captured'
import type { CaptureManifest } from '../kit/timeline'
import type { SceneDef } from '../kit/walkthrough'
import { CF, ChromeFrame, HomeScreen, HS, NB, NotificationBanner, OpenFromIcon, PermissionPrompt, PP, SafariFrame, SF } from './install/screens'

const c01 = (v: number) => Math.min(1, Math.max(0, v))
const iconArea = grow(HS.icon, 70, 50)

const scenes = (cap: CaptureManifest): SceneDef[] => {
  const b = (shot: string, key: string) => box(cap, shot, key)
  const iosHint = shift(b('iphone-dashboard', 'hint'), SF.top)
  const iosCard = shift(b('iphone-dashboard', 'card'), SF.top)
  const install = shift(b('android-dashboard', 'install'), CF.top)
  const androidCard = shift(b('android-dashboard', 'card'), CF.top)
  const turnOn = b('installed', 'turnOn')
  const menuButton = b('allowed', 'menu')
  const toggle = b('menu', 'toggle')
  const notifyRow = { x: 12, y: toggle.y - 26, w: 366, h: 72 }

  return [
    {
      id: 'intro',
      label: 'Genisys OS, like an app',
      screen: (t, s) => <HomeScreen icon={c01((t - s.cue('home') + 0.1) / 0.5)} />,
      marks: (s) => [{ from: s.cue('app') - 0.3, to: s.length, box: grow(HS.icon, 4), radius: 18 }],
      camera: (s) => [{ at: 0, ...OVERVIEW }, lookAt(s.cue('home') - 0.5, iconArea, { max: 2.0, dur: 1.0 })],
    },
    {
      id: 'iphone',
      step: 'iPhone',
      label: 'Safari: Share, then Add to Home Screen',
      hold: 1.1,
      screen: (t, s) => {
        const share = s.cue('Share')
        const addHome = s.cue('Add to Home Screen')
        const add = s.cue('Add', 2)
        const safari = (
          <SafariFrame
            page={<ShotImage cap={cap} shot="iphone-dashboard" />}
            sheet={c01((t - share - 0.15) / 0.35) * (1 - c01((t - addHome - 0.2) / 0.3))}
            dialog={c01((t - addHome - 0.25) / 0.35)}
          />
        )
        const out = c01((t - add - 0.3) / 0.35)
        if (out <= 0) return safari
        return (
          <AbsoluteFill>
            <HomeScreen icon={c01((t - add - 0.6) / 0.5)} />
            <AbsoluteFill style={{ opacity: 1 - out, transform: `scale(${1 - out * 0.08})` }}>{safari}</AbsoluteFill>
          </AbsoluteFill>
        )
      },
      taps: (s) => [
        { at: s.cue('Share'), ...mid(SF.share) },
        { at: s.cue('Add to Home Screen'), ...mid(SF.addHome) },
        { at: s.cue('Add', 2), ...mid(SF.add) },
      ],
      marks: (s) => [
        { from: s.cue('Safari') - 0.2, to: s.cue('Tap') - 0.3, box: grow(iosCard, -2), radius: 14 },
        { from: s.cue('Tap') - 0.2, to: s.cue('Share') + 0.2, box: SF.share, radius: 12 },
        { from: s.cue('Add to Home Screen') - 0.45, to: s.cue('Add to Home Screen') + 0.2, box: SF.addHome, radius: 12 },
        { from: s.cue('Add', 2) - 0.4, to: s.cue('Add', 2) + 0.2, box: SF.add, radius: 10 },
        { from: s.cue('Add', 2) + 1.0, to: s.length, box: grow(HS.icon, 4), radius: 18, tone: 'green' },
      ],
      notes: (s) => [{ from: s.cue('Safari') + 0.2, to: s.cue('Tap') - 0.3, point: { x: mid(iosHint).x, y: iosCard.y + iosCard.h + 4 }, text: 'Use Safari on an iPhone', tone: 'amber', side: 'below' }],
      camera: (s) => [
        lookAt(0, grow(iosCard, 0, 20), { max: 2.0 }),
        lookAt(s.cue('Tap') - 0.6, { x: 0, y: 720, w: 390, h: 124 }, { max: 1.8 }),
        lookAt(s.cue('Share') + 0.3, { x: 0, y: 470, w: 390, h: 340 }, { max: 1.45 }),
        lookAt(s.cue('Add to Home Screen') + 0.3, SF.dialog, { max: 1.7 }),
        lookAt(s.cue('Add', 2) + 0.5, iconArea, { max: 2.0 }),
      ],
    },
    {
      id: 'android',
      step: 'Android',
      label: 'Chrome: tap Install',
      hold: 0.8,
      screen: (t, s) => (
        <ChromeFrame
          page={<ShotImage cap={cap} shot="android-dashboard" />}
          dialog={c01((t - s.cue('Install') - 0.2) / 0.3) * (1 - c01((t - s.cue('or') + 0.1) / 0.25))}
          menu={c01((t - s.cue('menu') - 0.15) / 0.25)}
        />
      ),
      taps: (s) => [
        { at: s.cue('Install'), ...mid(install) },
        { at: s.cue('menu'), ...mid(CF.dots) },
        { at: s.cue('Add to Home'), ...mid(CF.addHome) },
      ],
      marks: (s) => [
        { from: s.cue('Tap') - 0.3, to: s.cue('Install') + 0.2, box: grow(install, 4), radius: 10 },
        { from: s.cue('Install') + 0.5, to: s.cue('or') - 0.1, box: CF.dialogInstall, radius: 10, tone: 'green' },
        { from: s.cue('menu') - 0.4, to: s.cue('menu') + 0.2, box: CF.dots, radius: 10 },
        { from: s.cue('Add to Home') - 0.4, to: s.length, box: CF.addHome, radius: 8 },
      ],
      camera: (s) => [
        lookAt(0, grow(androidCard, 0, 20), { max: 2.0 }),
        lookAt(s.cue('Install') + 0.25, CF.dialog, { max: 1.7 }),
        lookAt(s.cue('menu') - 0.5, { x: 150, y: 40, w: 240, h: 470 }, { max: 1.5 }),
      ],
    },
    {
      id: 'notify',
      label: 'Turn on notifications',
      hold: 1.3,
      screen: (t, s) => {
        const allow = s.cue('Allow')
        const app = <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'installed' }, { at: allow + 0.3, shot: 'allowed', fade: 0.3 }]} />
        return (
          <AbsoluteFill>
            <OpenFromIcon t={t} at={s.cue('icon') + 0.15} home={<HomeScreen press={c01(1 - Math.abs(t - s.cue('icon')) / 0.15)} />} app={app} />
            <PermissionPrompt p={c01((t - s.cue('Turn') - 0.3) / 0.3) * (1 - c01((t - allow - 0.2) / 0.25))} />
            <NotificationBanner p={c01((t - s.cue('moment') + 0.1) / 0.4)} title="Sarah Mitchell" body="Hi! After the storm last night there’s a leak over my kitchen." />
          </AbsoluteFill>
        )
      },
      taps: (s) => [
        { at: s.cue('icon'), ...mid(HS.icon) },
        { at: s.cue('Turn'), ...mid(turnOn) },
        { at: s.cue('Allow'), ...mid(PP.allow) },
      ],
      marks: (s) => [
        { from: s.cue('Tap') - 0.3, to: s.cue('Turn') + 0.2, box: grow(turnOn, 3), radius: 10 },
        { from: s.cue('Allow') - 0.45, to: s.cue('Allow') + 0.2, box: PP.allow, radius: 24 },
      ],
      camera: (s) => [
        lookAt(0, iconArea, { max: 2.0 }),
        lookAt(s.cue('icon') + 0.35, { x: 0, y: 40, w: 390, h: 220 }, { max: 1.7 }),
        lookAt(s.cue('Turn') + 0.3, PP.card, { max: 1.6 }),
        lookAt(s.cue('Allow') + 0.4, grow(NB.banner, 0, 40), { max: 1.8 }),
      ],
    },
    {
      id: 'menu',
      label: 'On or off, any time',
      hold: 0.6,
      screen: (t) => <Shots cap={cap} t={t} steps={[{ at: -99, shot: 'allowed' }, { at: 0.75, shot: 'menu', fade: 0.3 }]} />,
      taps: () => [{ at: 0.45, ...mid(menuButton) }],
      marks: (s) => [{ from: s.cue('Notifications') - 0.3, to: s.length, box: notifyRow, radius: 12, tone: 'green' }],
      camera: (s) => [lookAt(0, { x: 0, y: 0, w: 390, h: 200 }, { max: 1.6, dur: 0.5 }), lookAt(1.0, { x: 0, y: 60, w: 390, h: 420 }, { max: 1.3 }), lookAt(s.cue('Notifications') - 0.6, grow(notifyRow, 0, 30), { max: 2.1 })],
    },
  ]
}

export const INSTALL_APP: CapturedSpec = {
  scenes,
  endTitle: 'Genisys OS is on your phone',
  endText: 'Open it from the icon, like any app.',
}
