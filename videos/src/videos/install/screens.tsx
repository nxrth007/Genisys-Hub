// Drawn phone pieces around the recorded Genisys OS screens: a home screen, Safari's toolbar and share sheet,
// Chrome's bar, menu and install dialog, the notification permission prompt and a notification. Plain shapes and
// words, no browser or phone-maker logos. Every box the video taps or highlights is exported.
import React from 'react'
import { AbsoluteFill, Img, staticFile } from 'remotion'
import { SCREEN } from '../../kit/camera'
import { FONT } from '../../kit/theme'
import type { Box } from '../../kit/timeline'
import { StatusBar } from '../../kit/walkthrough'

const c01 = (v: number) => Math.min(1, Math.max(0, v))
const ease = (p: number) => 1 - (1 - p) ** 3
const lerp = (a: number, b: number, p: number) => a + (b - a) * p
/** Overshoots a little, then settles: an icon landing on the home screen. */
const backOut = (p: number) => 1 + 2.70158 * (p - 1) ** 3 + 1.70158 * (p - 1) ** 2
const abs = (b: Box): React.CSSProperties => ({ position: 'absolute', left: b.x, top: b.y, width: b.w, height: b.h })

export const HUB_HOST = 'genisys-hub.onrender.com'
const ICON = 'capture/install-app/icon.png'

const AppIcon: React.FC<{ size: number; radius?: number; style?: React.CSSProperties }> = ({ size, radius = size * 0.23, style }) => (
  <Img src={staticFile(ICON)} style={{ width: size, height: size, borderRadius: radius, display: 'block', ...style }} />
)

// ---------------------------------------------------------------------------------------------------------------
// Home screen
// ---------------------------------------------------------------------------------------------------------------

const COLS = [28, 118.7, 209.3, 300]
const ROW0 = 84
const ROW = 98
const SLOT = 62
const APPS: [string, string][] = [
  ['Phone', '#2f9e5b'],
  ['Camera', '#5b6270'],
  ['Photos', '#c9792b'],
  ['Calendar', '#c4443c'],
  ['Clock', '#30343c'],
  ['Weather', '#2d6fd1'],
  ['Notes', '#c9a227'],
  ['Settings', '#545a66'],
  ['Mail', '#3a7bd5'],
  ['Maps', '#3b9c8f'],
  ['', ''], // Genisys OS goes here
  ['Files', '#4a68c9'],
]
/** Where the Genisys OS icon sits on the home screen. */
export const HS = { icon: { x: COLS[2], y: ROW0 + ROW * 2, w: SLOT, h: SLOT } }

const Glyph: React.FC<{ i: number }> = ({ i }) => {
  const s: React.CSSProperties = { position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', border: '3px solid rgba(255,255,255,0.9)' }
  const shapes: React.CSSProperties[] = [
    { width: 22, height: 22, borderRadius: 99 },
    { width: 26, height: 18, borderRadius: 5 },
    { width: 22, height: 22, borderRadius: 6, transform: 'translate(-50%, -50%) rotate(45deg)' },
    { width: 24, height: 24, borderRadius: 4 },
  ]
  return <span style={{ ...s, ...shapes[i % shapes.length] }} />
}

export const HomeScreen: React.FC<{ icon?: number; press?: number }> = ({ icon = 1, press = 0 }) => {
  const pop = icon <= 0 ? 0 : icon >= 1 ? 1 : backOut(icon)
  return (
    <AbsoluteFill style={{ fontFamily: FONT, background: 'linear-gradient(165deg, #1d3b72 0%, #2a2466 48%, #0d1526 100%)' }}>
      <StatusBar dark />
      {APPS.map(([name, color], i) => {
        const x = COLS[i % 4]
        const y = ROW0 + ROW * Math.floor(i / 4)
        if (!name) {
          return (
            <div key={i} style={{ position: 'absolute', left: x, top: y, width: SLOT, textAlign: 'center', opacity: c01(icon * 3) }}>
              <div style={{ transform: `scale(${Math.max(0, pop) * (1 - press * 0.12)})`, filter: `brightness(${1 - press * 0.35})` }}>
                <AppIcon size={SLOT} />
              </div>
              <div style={{ marginTop: 6, fontSize: 12, color: '#fff', whiteSpace: 'nowrap', marginLeft: -14, marginRight: -14 }}>Genisys OS</div>
            </div>
          )
        }
        return (
          <div key={i} style={{ position: 'absolute', left: x, top: y, width: SLOT, textAlign: 'center' }}>
            <div style={{ position: 'relative', width: SLOT, height: SLOT, borderRadius: 14, background: `linear-gradient(160deg, ${color}, ${color}cc)` }}>
              <Glyph i={i} />
            </div>
            <div style={{ marginTop: 6, fontSize: 12, color: 'rgba(255,255,255,0.92)' }}>{name}</div>
          </div>
        )
      })}
      <div style={{ position: 'absolute', left: 14, right: 14, bottom: 18, height: 92, borderRadius: 32, background: 'rgba(255,255,255,0.16)', display: 'flex', justifyContent: 'space-around', alignItems: 'center' }}>
        {['#2f9e5b', '#3a7bd5', '#c9792b', '#5b6270'].map((c, i) => (
          <div key={c} style={{ position: 'relative', width: SLOT, height: SLOT, borderRadius: 14, background: c }}>
            <Glyph i={i + 1} />
          </div>
        ))}
      </div>
    </AbsoluteFill>
  )
}

/** The app opening from its icon: the screen grows out of the icon to fill the phone. */
export const OpenFromIcon: React.FC<{ t: number; at: number; home: React.ReactNode; app: React.ReactNode; dur?: number }> = ({ t, at, home, app, dur = 0.45 }) => {
  const p = ease(c01((t - at) / dur))
  if (p <= 0) return <AbsoluteFill>{home}</AbsoluteFill>
  const s = lerp(HS.icon.w / SCREEN.w, 1, p)
  const cx = lerp(HS.icon.x + HS.icon.w / 2, SCREEN.w / 2, p)
  const cy = lerp(HS.icon.y + HS.icon.h / 2, SCREEN.h / 2, p)
  return (
    <AbsoluteFill>
      {home}
      <div style={{ position: 'absolute', left: cx - (SCREEN.w * s) / 2, top: cy - (SCREEN.h * s) / 2, width: SCREEN.w, height: SCREEN.h, transform: `scale(${s})`, transformOrigin: '0 0', borderRadius: lerp(60, 0, p), overflow: 'hidden', opacity: c01(p * 3), zIndex: 100 }}>
        {app}
      </div>
    </AbsoluteFill>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Safari on an iPhone (dark)
// ---------------------------------------------------------------------------------------------------------------

const SHEET_TOP = 318
const ROWS = ['Copy', 'Add to Reading List', 'Add Bookmark', 'Add to Favorites', 'Add to Home Screen', 'Find on Page']
const ROW_TOP = SHEET_TOP + 196
const ROW_H = 48
export const SF = {
  /** The page starts under the status bar. */
  top: 46,
  share: { x: 172, y: 796, w: 46, h: 40 },
  addHome: { x: 16, y: ROW_TOP + ROW_H * 4, w: 358, h: ROW_H },
  add: { x: 318, y: 62, w: 60, h: 40 },
  dialog: { x: 0, y: 52, w: 390, h: 260 },
}

const Toolbar: React.FC = () => (
  <div style={{ position: 'absolute', left: 0, right: 0, top: 736, bottom: 0, background: 'rgba(30,30,32,0.97)', borderTop: '1px solid rgba(255,255,255,0.08)' }}>
    <div style={{ position: 'absolute', left: 14, right: 14, top: 8, height: 44, borderRadius: 12, background: '#3a3a3c', display: 'flex', alignItems: 'center', padding: '0 14px', color: '#fff', fontSize: 15 }}>
      <span style={{ fontSize: 13, fontWeight: 600, opacity: 0.85 }}>
        A<span style={{ fontSize: 16 }}>A</span>
      </span>
      <span style={{ flex: 1, textAlign: 'center', fontSize: 15 }}>{HUB_HOST}</span>
      <span style={{ fontSize: 17, opacity: 0.85 }}>↻</span>
    </div>
    <div style={{ position: 'absolute', left: 0, right: 0, top: 60, height: 40, display: 'flex', justifyContent: 'space-around', alignItems: 'center', color: '#3b9bff', fontSize: 26 }}>
      <span>‹</span>
      <span style={{ opacity: 0.35 }}>›</span>
      <ShareIcon />
      <span style={{ fontSize: 20 }}>▢</span>
      <span style={{ fontSize: 20 }}>⧉</span>
    </div>
  </div>
)

const ShareIcon: React.FC<{ color?: string; size?: number }> = ({ color = '#3b9bff', size = 1 }) => (
  <span style={{ position: 'relative', width: 22 * size, height: 26 * size, display: 'inline-block' }}>
    <span style={{ position: 'absolute', left: 2 * size, right: 2 * size, top: 9 * size, bottom: 0, border: `2px solid ${color}`, borderTop: 'none', borderRadius: 3 }} />
    <span style={{ position: 'absolute', left: '50%', top: 0, width: 2, height: 16 * size, background: color, transform: 'translateX(-50%)' }} />
    <span style={{ position: 'absolute', left: '50%', top: 0, width: 8 * size, height: 8 * size, borderLeft: `2px solid ${color}`, borderTop: `2px solid ${color}`, transform: 'translate(-50%, 0) rotate(45deg)', transformOrigin: 'center' }} />
  </span>
)

export const SafariFrame: React.FC<{ page: React.ReactNode; sheet?: number; dialog?: number }> = ({ page, sheet = 0, dialog = 0 }) => {
  const sp = ease(sheet)
  const dp = ease(dialog)
  return (
    <AbsoluteFill style={{ fontFamily: FONT, background: '#000', color: '#fff' }}>
      <div style={{ position: 'absolute', left: 0, top: SF.top, width: SCREEN.w, height: SCREEN.h, overflow: 'hidden' }}>{page}</div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: SF.top, background: '#000' }} />
      <StatusBar dark />
      <Toolbar />
      {sheet > 0 ? (
        <>
          <AbsoluteFill style={{ background: `rgba(0,0,0,${0.45 * sp})` }} />
          <div style={{ position: 'absolute', left: 0, right: 0, top: SHEET_TOP + (1 - sp) * 540, bottom: 0, background: '#1c1c1e', borderRadius: '14px 14px 0 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 18px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
              <AppIcon size={44} radius={10} />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 15, fontWeight: 600 }}>Genisys OS</div>
                <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.55)' }}>{HUB_HOST}</div>
              </div>
              <span style={{ width: 30, height: 30, borderRadius: 99, background: '#3a3a3c', display: 'grid', placeItems: 'center', fontSize: 14, color: 'rgba(255,255,255,0.7)' }}>✕</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-around', padding: '16px 8px 10px' }}>
              {['Nearby', 'Messages', 'Mail', 'Notes', 'More'].map((n, i) => (
                <div key={n} style={{ textAlign: 'center', width: 64 }}>
                  <div style={{ width: 56, height: 56, margin: '0 auto', borderRadius: 99, background: ['#2d6fd1', '#2f9e5b', '#3a7bd5', '#c9a227', '#3a3a3c'][i] }} />
                  <div style={{ fontSize: 11.5, marginTop: 6, color: 'rgba(255,255,255,0.8)' }}>{n}</div>
                </div>
              ))}
            </div>
            <div style={{ position: 'absolute', left: 16, right: 16, top: ROW_TOP - SHEET_TOP, borderRadius: 12, background: '#2c2c2e', overflow: 'hidden' }}>
              {ROWS.map((r, i) => (
                <div key={r} style={{ height: ROW_H, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0 16px', fontSize: 16, borderTop: i ? '1px solid rgba(255,255,255,0.08)' : 'none' }}>
                  <span>{r}</span>
                  <span style={{ width: 20, height: 20, borderRadius: 5, border: '2px solid rgba(255,255,255,0.75)', display: 'grid', placeItems: 'center', fontSize: 13, fontWeight: 700 }}>{r === 'Add to Home Screen' ? '+' : ''}</span>
                </div>
              ))}
            </div>
          </div>
        </>
      ) : null}
      {dialog > 0 ? (
        <>
          <AbsoluteFill style={{ background: `rgba(0,0,0,${0.5 * dp})` }} />
          <div style={{ position: 'absolute', left: 0, right: 0, top: 52 + (1 - dp) * 800, bottom: 0, background: '#1c1c1e', borderRadius: '12px 12px 0 0' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', height: 52, padding: '0 18px', fontSize: 17 }}>
              <span style={{ color: '#3b9bff' }}>Cancel</span>
              <span style={{ fontWeight: 600 }}>Add to Home Screen</span>
              <span style={{ color: '#3b9bff', fontWeight: 700 }}>Add</span>
            </div>
            <div style={{ margin: '14px 16px 0', borderRadius: 12, background: '#2c2c2e', display: 'flex', gap: 14, padding: 14, alignItems: 'center' }}>
              <AppIcon size={62} radius={14} />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 17, paddingBottom: 8, borderBottom: '1px solid rgba(255,255,255,0.1)' }}>Genisys OS</div>
                <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.5)', paddingTop: 8 }}>{HUB_HOST}</div>
              </div>
            </div>
            <div style={{ margin: '12px 30px 0', fontSize: 13, lineHeight: 1.4, color: 'rgba(255,255,255,0.5)' }}>An icon will be added to your Home Screen so you can quickly open this website.</div>
          </div>
        </>
      ) : null}
    </AbsoluteFill>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// Chrome on Android (dark)
// ---------------------------------------------------------------------------------------------------------------

const MENU = ['New tab', 'New Incognito tab', 'History', 'Downloads', 'Bookmarks', 'Recent tabs', 'Share…', 'Find in page', 'Add to Home screen', 'Desktop site', 'Settings']
const MENU_TOP = 50
const MENU_ROW = 46
export const CF = {
  /** The page starts under the status bar and Chrome's address bar. */
  top: 104,
  dots: { x: 350, y: 54, w: 36, h: 44 },
  addHome: { x: 150, y: MENU_TOP + 52 + MENU_ROW * 8, w: 232, h: MENU_ROW },
  menu: { x: 150, y: MENU_TOP, w: 232, h: 52 + MENU_ROW * MENU.length + 8 },
  dialog: { x: 28, y: 300, w: 334, h: 210 },
  dialogInstall: { x: 284, y: 462, w: 66, h: 40 },
}

export const ChromeFrame: React.FC<{ page: React.ReactNode; dialog?: number; menu?: number }> = ({ page, dialog = 0, menu = 0 }) => {
  const dp = ease(dialog)
  const mp = ease(menu)
  return (
    <AbsoluteFill style={{ fontFamily: FONT, background: '#000', color: '#e8eaed' }}>
      <div style={{ position: 'absolute', left: 0, top: CF.top, width: SCREEN.w, height: SCREEN.h, overflow: 'hidden' }}>{page}</div>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: CF.top, background: '#202124', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <StatusBar dark />
        <div style={{ position: 'absolute', left: 10, right: 10, top: 54, height: 44, display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 20, width: 28, textAlign: 'center', opacity: 0.8 }}>⌂</span>
          <div style={{ flex: 1, height: 40, borderRadius: 99, background: '#303134', display: 'flex', alignItems: 'center', padding: '0 14px', fontSize: 15, gap: 8 }}>
            <span style={{ fontSize: 12, opacity: 0.7 }}>🔒︎</span>
            {HUB_HOST}
          </div>
          <span style={{ width: 22, height: 22, border: '2px solid #e8eaed', borderRadius: 5, display: 'grid', placeItems: 'center', fontSize: 12, fontWeight: 700 }}>1</span>
          <span style={{ width: 28, textAlign: 'center', fontSize: 22, fontWeight: 700, letterSpacing: -1 }}>⋮</span>
        </div>
      </div>
      {dialog > 0 ? (
        <>
          <AbsoluteFill style={{ background: `rgba(0,0,0,${0.55 * dp})` }} />
          <div style={{ ...abs(CF.dialog), background: '#2d2e31', borderRadius: 24, padding: 24, opacity: dp, transform: `scale(${0.94 + 0.06 * dp})` }}>
            <div style={{ fontSize: 22, marginBottom: 20 }}>Install app</div>
            <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
              <AppIcon size={48} radius={24} />
              <div>
                <div style={{ fontSize: 16 }}>Genisys OS</div>
                <div style={{ fontSize: 13, color: '#9aa0a6' }}>{HUB_HOST}</div>
              </div>
            </div>
            <div style={{ position: 'absolute', right: 20, bottom: 18, display: 'flex', gap: 30, fontSize: 15, fontWeight: 600, color: '#8ab4f8' }}>
              <span>Cancel</span>
              <span>Install</span>
            </div>
          </div>
        </>
      ) : null}
      {menu > 0 ? (
        <div style={{ ...abs(CF.menu), background: '#2d2e31', borderRadius: 10, boxShadow: '0 10px 40px rgba(0,0,0,0.6)', opacity: mp, transform: `scale(${0.9 + 0.1 * mp})`, transformOrigin: 'top right', overflow: 'hidden' }}>
          <div style={{ height: 52, display: 'flex', justifyContent: 'space-around', alignItems: 'center', fontSize: 19, borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
            {['→', '☆', '⤓', 'ⓘ', '↻'].map((g) => (
              <span key={g}>{g}</span>
            ))}
          </div>
          {MENU.map((m) => (
            <div key={m} style={{ height: MENU_ROW, display: 'flex', alignItems: 'center', padding: '0 18px', fontSize: 15 }}>
              {m}
            </div>
          ))}
        </div>
      ) : null}
    </AbsoluteFill>
  )
}

// ---------------------------------------------------------------------------------------------------------------
// The installed app: the permission prompt and a notification
// ---------------------------------------------------------------------------------------------------------------

export const PP = {
  card: { x: 28, y: 270, w: 334, h: 290 },
  allow: { x: 52, y: 434, w: 286, h: 46 },
}

export const PermissionPrompt: React.FC<{ p: number }> = ({ p }) => {
  if (p <= 0) return null
  const e = ease(p)
  return (
    <AbsoluteFill style={{ fontFamily: FONT }}>
      <AbsoluteFill style={{ background: `rgba(0,0,0,${0.6 * e})` }} />
      <div style={{ ...abs(PP.card), background: '#2b2d31', borderRadius: 28, color: '#e3e3e3', textAlign: 'center', opacity: e, transform: `scale(${0.94 + 0.06 * e})` }}>
        <div style={{ margin: '26px auto 14px', width: 30, height: 30, borderRadius: 99, border: '2.5px solid #a8c7fa', borderBottomLeftRadius: 6, borderBottomRightRadius: 6 }} />
        <div style={{ fontSize: 20, lineHeight: 1.3, padding: '0 28px' }}>
          Allow <b>Genisys OS</b> to send you notifications?
        </div>
        <div style={{ ...abs({ x: PP.allow.x - PP.card.x, y: PP.allow.y - PP.card.y, w: PP.allow.w, h: PP.allow.h }), borderRadius: 99, background: '#a8c7fa', color: '#062e6f', fontSize: 16, fontWeight: 600, display: 'grid', placeItems: 'center' }}>Allow</div>
        <div style={{ ...abs({ x: PP.allow.x - PP.card.x, y: PP.allow.y - PP.card.y + 56, w: PP.allow.w, h: PP.allow.h }), borderRadius: 99, border: '1px solid #8e918f', color: '#a8c7fa', fontSize: 16, fontWeight: 600, display: 'grid', placeItems: 'center' }}>Don’t allow</div>
      </div>
    </AbsoluteFill>
  )
}

export const NB = { banner: { x: 10, y: 10, w: 370, h: 96 } }

/** A new lead's text arriving as a notification (who sent it, then what they said). */
export const NotificationBanner: React.FC<{ p: number; title: string; body: string }> = ({ p, title, body }) => {
  if (p <= 0) return null
  const e = ease(p)
  return (
    <div style={{ ...abs(NB.banner), fontFamily: FONT, transform: `translateY(${(1 - e) * -130}px)`, background: '#2b2d31', borderRadius: 24, padding: '14px 16px', display: 'flex', gap: 12, boxShadow: '0 12px 40px rgba(0,0,0,0.6)', color: '#e3e3e3' }}>
      <AppIcon size={36} radius={18} />
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 12, color: '#9aa0a6' }}>Genisys OS · now</div>
        <div style={{ fontSize: 15, fontWeight: 600, marginTop: 2 }}>{title}</div>
        <div style={{ fontSize: 14, marginTop: 2, color: '#c4c7c5', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{body}</div>
      </div>
    </div>
  )
}
