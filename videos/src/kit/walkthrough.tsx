// One walkthrough video: a phone on a dark stage, a label for the step, the narration with burned-in captions,
// and taps, highlights and zooms cued to the words. Each scene says what's on the phone and where to look.
import React from 'react'
import { AbsoluteFill, Audio, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion'
import { BEZEL, PHONE, SCREEN, cameraAt, phoneTransform, project, type Cam, type CamState } from './camera'
import { C, FONT } from './theme'
import { FPS, HEIGHT, INTRO, LEAD, OUTRO, WIDTH, captionChunks, type Box, type Scene, type Timeline } from './timeline'

export type Tap = { at: number; x: number; y: number }
export type Mark = { from: number; to: number; box: Box; tone?: Tone; radius?: number }
export type Note = { from: number; to: number; point: { x: number; y: number }; text: string; tone?: Tone; side?: 'above' | 'below' }
type Tone = 'brand' | 'amber' | 'green'
const TONE: Record<Tone, string> = { brand: C.brand, amber: C.amber, green: C.green }

export type SceneDef = {
  id: string
  hold?: number
  label: string
  step?: string
  camera?: (s: Scene) => Cam[]
  taps?: (s: Scene) => Tap[]
  marks?: (s: Scene) => Mark[]
  notes?: (s: Scene) => Note[]
  /** What's on the phone screen, `t` seconds into the scene (negative before it starts). */
  screen: (t: number, s: Scene) => React.ReactNode
  /** Draw the screen without a status bar (real screen captures have none). */
  bare?: boolean
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))
const fade = (t: number, from: number, to: number, edge = 0.22) => clamp01(Math.min((t - from) / edge, (to - t) / edge))

export const Walkthrough: React.FC<{
  scenes: SceneDef[]
  timeline: Timeline
  title: string
  kicker: string
  endTitle: string
  endText: string
}> = ({ scenes, timeline, title, kicker, endTitle, endText }) => {
  const frame = useCurrentFrame()
  const t = frame / FPS
  const bySpec = new Map(scenes.map((d) => [d.id, d]))
  const tl = timeline.scenes

  // Which scene is on screen (the first during the title card, the last during the end card).
  let i = tl.findIndex((s) => t >= s.start && t < s.start + s.length)
  if (i < 0) i = t < tl[0].start ? 0 : tl.length - 1
  const scene = tl[i]
  const def = bySpec.get(scene.id)!
  const st = t - scene.start
  const prev = i > 0 ? tl[i - 1] : null
  const XFADE = 0.32

  const track: Cam[] = [{ at: 0, x: SCREEN.w / 2, y: SCREEN.h / 2, zoom: 1 }]
  const taps: Tap[] = []
  const marks: Mark[] = []
  const notes: Note[] = []
  for (const s of tl) {
    const d = bySpec.get(s.id)!
    for (const k of d.camera?.(s) ?? []) track.push({ ...k, at: k.at + s.start })
    for (const k of d.taps?.(s) ?? []) taps.push({ ...k, at: k.at + s.start })
    for (const k of d.marks?.(s) ?? []) marks.push({ ...k, from: k.from + s.start, to: k.to + s.start })
    for (const k of d.notes?.(s) ?? []) notes.push({ ...k, from: k.from + s.start, to: k.to + s.start })
  }
  // Ease back out to the whole phone for the end card.
  track.push({ at: timeline.total - OUTRO, x: SCREEN.w / 2, y: SCREEN.h / 2, zoom: 1, dur: 0.9 })
  const cam = cameraAt(track, t)

  const screenOf = (d: SceneDef, s: Scene, at: number) => (
    <ScreenBox bare={d.bare}>{d.screen(at, s)}</ScreenBox>
  )

  return (
    <AbsoluteFill style={{ fontFamily: FONT, background: `radial-gradient(1100px 900px at 50% 42%, ${C.stageGlow} 0%, ${C.stage} 70%)`, color: C.ink, overflow: 'hidden' }}>
      {/* The phone */}
      <div style={{ position: 'absolute', left: 0, top: 0, width: PHONE.w, height: PHONE.h, transformOrigin: '0 0', transform: phoneTransform(cam) }}>
        <div style={{ position: 'absolute', inset: 0, borderRadius: 60, background: '#15181f', boxShadow: '0 0 0 1.5px #3b414d, 0 40px 120px rgba(0,0,0,0.65)' }} />
        <div style={{ position: 'absolute', left: BEZEL, top: BEZEL, width: SCREEN.w, height: SCREEN.h, borderRadius: 47, overflow: 'hidden', background: '#000' }}>
          {prev && st < XFADE ? <AbsoluteFill>{screenOf(bySpec.get(prev.id)!, prev, t - prev.start)}</AbsoluteFill> : null}
          <AbsoluteFill style={{ opacity: prev ? clamp01(st / XFADE) : 1 }}>{screenOf(def, scene, st)}</AbsoluteFill>
          {marks.map((m, k) => {
            const o = fade(t, m.from, m.to)
            if (o <= 0) return null
            const pulse = 1 + 0.035 * Math.sin((t - m.from) * 6)
            return (
              <div
                key={k}
                style={{
                  position: 'absolute',
                  left: m.box.x - 5,
                  top: m.box.y - 5,
                  width: m.box.w + 10,
                  height: m.box.h + 10,
                  borderRadius: m.radius ?? 14,
                  border: `3px solid ${TONE[m.tone ?? 'brand']}`,
                  boxShadow: `0 0 0 6px ${TONE[m.tone ?? 'brand']}33, 0 0 24px ${TONE[m.tone ?? 'brand']}88`,
                  opacity: o,
                  transform: `scale(${pulse})`,
                }}
              />
            )
          })}
          {taps.map((p, k) => (t > p.at - 0.45 && t < p.at + 0.8 ? <TapRing key={k} t={t - p.at} x={p.x} y={p.y} /> : null))}
        </div>
      </div>

      {/* Scrims so the label and captions stay readable over a zoomed-in screen */}
      <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 230, background: 'linear-gradient(#070a10f2 40%, #070a1000)' }} />
      <div style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: 330, background: 'linear-gradient(#070a1000, #070a10e6 55%)' }} />

      {notes.map((n, k) => {
        const o = fade(t, n.from, n.to, 0.25)
        return o > 0 ? <Callout key={k} cam={cam} note={n} opacity={o} /> : null
      })}

      <StepLabel scenes={tl} defs={bySpec} t={t} />
      <Captions timeline={timeline} t={t} />

      {tl.map((s) => (
        <Sequence key={s.id} from={Math.round((s.start + LEAD) * FPS)} durationInFrames={Math.ceil((s.line.duration + 0.3) * FPS)}>
          <Audio src={staticFile(s.line.file)} />
        </Sequence>
      ))}

      <TitleCard t={t} title={title} kicker={kicker} />
      <EndCard t={t - (timeline.total - OUTRO)} title={endTitle} text={endText} />
    </AbsoluteFill>
  )
}

/** The phone's screen. Mock screens draw their own status bar (StatusBar); captures fill it edge to edge. */
const ScreenBox: React.FC<{ bare?: boolean; children: React.ReactNode }> = ({ children }) => <AbsoluteFill>{children}</AbsoluteFill>

/** A phone's status bar for the mock screens: 46px tall, light or dark text. */
export const StatusBar: React.FC<{ dark?: boolean }> = ({ dark }) => {
  const ink = dark ? '#fff' : '#111'
  return (
    <div style={{ position: 'absolute', left: 0, right: 0, top: 0, height: 46, display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 34px 0', fontSize: 16, fontWeight: 600, color: ink, zIndex: 50 }}>
      <span>9:41</span>
      <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
        <span style={{ display: 'flex', gap: 2, alignItems: 'flex-end', height: 11 }}>
          {[4, 6, 8, 11].map((h) => (
            <span key={h} style={{ width: 3, height: h, borderRadius: 1, background: ink }} />
          ))}
        </span>
        <span style={{ width: 25, height: 12, borderRadius: 3.5, border: `1.5px solid ${ink}`, padding: 1.5 }}>
          <span style={{ display: 'block', height: '100%', width: '80%', background: ink, borderRadius: 1.5 }} />
        </span>
      </span>
    </div>
  )
}

/** A finger: a soft dot that settles on the spot, presses, and ripples out. */
const TapRing: React.FC<{ t: number; x: number; y: number }> = ({ t, x, y }) => {
  const appear = clamp01((t + 0.45) / 0.3)
  const press = t < 0 ? 1 : t < 0.12 ? 1 - t * 1.2 : 0.86 + Math.min(0.14, (t - 0.12) * 0.7)
  const gone = clamp01(1 - (t - 0.35) / 0.4)
  const ring = t > 0 ? clamp01(t / 0.6) : 0
  return (
    <>
      <div
        style={{
          position: 'absolute',
          left: x - 24,
          top: y - 24,
          width: 48,
          height: 48,
          borderRadius: 99,
          background: 'rgba(255,255,255,0.55)',
          border: `3px solid ${C.brandDeep}`,
          boxShadow: '0 4px 18px rgba(0,0,0,0.35)',
          opacity: appear * gone,
          transform: `scale(${press})`,
        }}
      />
      {ring > 0 && ring < 1 ? (
        <div
          style={{
            position: 'absolute',
            left: x - 24,
            top: y - 24,
            width: 48,
            height: 48,
            borderRadius: 99,
            border: `3px solid ${C.brand}`,
            opacity: 1 - ring,
            transform: `scale(${1 + ring * 1.6})`,
          }}
        />
      ) : null}
    </>
  )
}

/** A label pinned to a point on the screen, drawn at a fixed size on the stage. */
const Callout: React.FC<{ cam: CamState; note: Note; opacity: number }> = ({ cam, note, opacity }) => {
  const p = project(cam, note.point)
  const tone = TONE[note.tone ?? 'amber']
  const above = (note.side ?? 'above') === 'above'
  const w = Math.min(820, 120 + note.text.length * 22)
  const left = Math.min(Math.max(p.x - w / 2, 44), WIDTH - 44 - w)
  const arrowX = Math.min(Math.max(p.x - left, 36), w - 36)
  const gap = 34
  return (
    <div style={{ position: 'absolute', left, top: above ? undefined : p.y + gap, bottom: above ? HEIGHT - p.y + gap : undefined, width: w, opacity, transform: `translateY(${(1 - opacity) * (above ? 14 : -14)}px)` }}>
      <div style={{ background: tone, color: '#111', borderRadius: 22, padding: '18px 26px', fontSize: 36, fontWeight: 700, lineHeight: 1.2, textAlign: 'center', boxShadow: '0 12px 40px rgba(0,0,0,0.45)' }}>{note.text}</div>
      <div
        style={{
          position: 'absolute',
          left: arrowX - 16,
          [above ? 'bottom' : 'top']: -14,
          width: 0,
          height: 0,
          borderLeft: '16px solid transparent',
          borderRight: '16px solid transparent',
          [above ? 'borderTop' : 'borderBottom']: `16px solid ${tone}`,
        }}
      />
    </div>
  )
}

const StepLabel: React.FC<{ scenes: Scene[]; defs: Map<string, SceneDef>; t: number }> = ({ scenes, defs, t }) => {
  // Scenes in a row with the same label share one; between labels the old fades out and the new one in.
  const runs: { key: string; d: SceneDef; from: number; to: number }[] = []
  for (const s of scenes) {
    const d = defs.get(s.id)!
    const last = runs[runs.length - 1]
    if (last && last.d.label === d.label && last.d.step === d.step) last.to = s.start + s.length
    else runs.push({ key: s.id, d, from: s.start, to: s.start + s.length })
  }
  runs[0].from = INTRO - 0.4
  runs[runs.length - 1].to += OUTRO - 0.6
  const items = runs.map((r) => ({ ...r, o: clamp01((t - r.from) / 0.3) * clamp01((r.to - t) / 0.3) }))
  return (
    <>
      {items.map(({ key, d, o }) =>
        o > 0 ? (
          <div key={key} style={{ position: 'absolute', left: 60, right: 60, top: 46, opacity: o }}>
            {d.step ? <div style={{ fontSize: 27, fontWeight: 700, letterSpacing: 2.5, textTransform: 'uppercase', color: C.brand }}>{d.step}</div> : null}
            <div style={{ fontSize: 50, fontWeight: 700, lineHeight: 1.1, marginTop: 6, letterSpacing: -0.5 }}>{d.label}</div>
          </div>
        ) : null,
      )}
    </>
  )
}

const Captions: React.FC<{ timeline: Timeline; t: number }> = ({ timeline, t }) => {
  const chunks = timeline.scenes.flatMap((s) => captionChunks(s))
  const cur = chunks.find((c) => t >= c.start - 0.05 && t < c.end)
  if (!cur) return null
  const o = clamp01((t - (cur.start - 0.05)) / 0.12)
  return (
    <div style={{ position: 'absolute', left: 50, right: 50, bottom: 58, display: 'flex', justifyContent: 'center', opacity: o }}>
      <div style={{ background: 'rgba(6,8,12,0.86)', border: '1.5px solid rgba(255,255,255,0.14)', borderRadius: 26, padding: '18px 30px 20px', fontSize: 47, fontWeight: 650, lineHeight: 1.22, textAlign: 'center', maxWidth: 980 }}>
        {cur.words.map((w, k) => (
          <span key={k} style={{ color: t >= w.start - 0.04 ? C.ink : 'rgba(255,255,255,0.5)' }}>
            {w.text}
            {k < cur.words.length - 1 ? ' ' : ''}
          </span>
        ))}
      </div>
    </div>
  )
}

const Logo: React.FC<{ size?: number }> = ({ size = 34 }) => (
  <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: size, fontWeight: 800, letterSpacing: size * 0.14, textTransform: 'uppercase' }}>
    <span style={{ width: size * 0.9, height: size * 0.9, borderRadius: size * 0.26, background: `linear-gradient(135deg, ${C.brand}, ${C.brandDeep})`, display: 'grid', placeItems: 'center', color: '#06121d', fontSize: size * 0.6, letterSpacing: 0 }}>G</span>
    Genisys
  </div>
)

const TitleCard: React.FC<{ t: number; title: string; kicker: string }> = ({ t, title, kicker }) => {
  const o = clamp01((INTRO - 0.2 - t) / 0.45)
  if (o <= 0) return null
  const rise = interpolate(t, [0, 0.6], [18, 0], { extrapolateRight: 'clamp' })
  return (
    <AbsoluteFill style={{ background: `rgba(7,10,16,${0.86 * o})`, justifyContent: 'center', alignItems: 'center', opacity: o }}>
      <div style={{ textAlign: 'center', transform: `translateY(${rise}px)`, padding: '0 80px' }}>
        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 46 }}>
          <Logo />
        </div>
        <div style={{ fontSize: 82, fontWeight: 800, lineHeight: 1.05, letterSpacing: -1.5 }}>{title}</div>
        <div style={{ marginTop: 34, display: 'inline-block', fontSize: 34, fontWeight: 600, color: '#06121d', background: C.brand, borderRadius: 99, padding: '12px 30px' }}>{kicker}</div>
      </div>
    </AbsoluteFill>
  )
}

const EndCard: React.FC<{ t: number; title: string; text: string }> = ({ t, title, text }) => {
  const o = clamp01((t - 0.35) / 0.5)
  if (o <= 0) return null
  return (
    <AbsoluteFill style={{ background: `rgba(7,10,16,${0.88 * o})`, justifyContent: 'center', alignItems: 'center' }}>
      <div style={{ textAlign: 'center', opacity: o, padding: '0 90px' }}>
        <div style={{ width: 120, height: 120, margin: '0 auto 40px', borderRadius: 99, background: C.green, display: 'grid', placeItems: 'center', fontSize: 72, color: '#05210f', fontWeight: 800 }}>✓</div>
        <div style={{ fontSize: 76, fontWeight: 800, letterSpacing: -1 }}>{title}</div>
        <div style={{ marginTop: 26, fontSize: 40, lineHeight: 1.3, color: C.inkSoft }}>{text}</div>
        <div style={{ display: 'flex', justifyContent: 'center', marginTop: 60, opacity: 0.85 }}>
          <Logo size={28} />
        </div>
      </div>
    </AbsoluteFill>
  )
}
