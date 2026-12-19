// Real Genisys OS screens (recorded by scripts/capture.mjs on seeded demo data), played back on the phone:
// each scene lists which screenshot is up when, and the taps, highlights and zooms land on the boxes the
// recording measured, so they follow the real layout.
import React from 'react'
import { AbsoluteFill, Img, staticFile } from 'remotion'
import { SCREEN } from './camera'
import { buildTimeline, type Box, type CaptureManifest, type VoiceIndex } from './timeline'
import { Walkthrough, type SceneDef } from './walkthrough'

const c01 = (v: number) => Math.min(1, Math.max(0, v))
const ease = (p: number) => (p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2)

/** A screenshot up from `at` (scene seconds). It dissolves in over `fade`, or swipes in sideways between `top` and `bottom`. */
export type Step = { at: number; shot: string; fade?: number; slide?: { dx: number; top: number; bottom: number } }

/** Where a thing was on a recorded screen. */
export function box(cap: CaptureManifest, shot: string, key: string): Box {
  const b = cap.shots[shot]?.boxes[key]
  if (!b) throw new Error(`The recording has no "${key}" on "${shot}": run npm run capture again.`)
  return b
}

export const grow = (b: Box, dx: number, dy = dx): Box => ({ x: b.x - dx, y: b.y - dy, w: b.w + dx * 2, h: b.h + dy * 2 })
export const shift = (b: Box, dy: number): Box => ({ ...b, y: b.y + dy })
export const mid = (b: Box) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2 })

/** Typing: the shots one after another between two moments, with no dissolve (characters just appear). */
export const typing = (from: number, to: number, shots: string[]): Step[] =>
  shots.map((shot, i) => ({ at: from + ((to - from) * i) / Math.max(1, shots.length - 1), shot, fade: 0 }))

export const ShotImage: React.FC<{ cap: CaptureManifest; shot: string; style?: React.CSSProperties }> = ({ cap, shot, style }) => {
  const s = cap.shots[shot]
  if (!s) throw new Error(`No recorded screen "${shot}": run npm run capture again.`)
  return <Img src={staticFile(s.file)} style={{ position: 'absolute', left: 0, top: 0, width: SCREEN.w, height: SCREEN.h, ...style }} />
}

export const Shots: React.FC<{ cap: CaptureManifest; t: number; steps: Step[] }> = ({ cap, t, steps }) => {
  let i = 0
  for (let k = 0; k < steps.length; k++) if (t >= steps[k].at) i = k
  const cur = steps[i]
  const prev = i > 0 ? steps[i - 1] : null
  const dur = cur.slide ? 0.55 : (cur.fade ?? 0.18)
  const p = dur > 0 ? c01((t - cur.at) / dur) : 1
  if (!prev || p >= 1 || t < cur.at) return <ShotImage cap={cap} shot={cur.shot} />
  if (cur.slide) {
    // A swipe across the board: only the part between top and bottom moves; the header and tab bar stay put.
    const { dx, top, bottom } = cur.slide
    const e = ease(p)
    return (
      <AbsoluteFill>
        <ShotImage cap={cap} shot={cur.shot} />
        <div style={{ position: 'absolute', left: 0, top, width: SCREEN.w, height: bottom - top, overflow: 'hidden', background: '#000' }}>
          <ShotImage cap={cap} shot={prev.shot} style={{ top: -top, transform: `translateX(${-e * dx}px)` }} />
          <ShotImage cap={cap} shot={cur.shot} style={{ top: -top, transform: `translateX(${(1 - e) * dx}px)` }} />
        </div>
      </AbsoluteFill>
    )
  }
  return (
    <AbsoluteFill>
      <ShotImage cap={cap} shot={prev.shot} />
      <AbsoluteFill style={{ opacity: p }}>
        <ShotImage cap={cap} shot={cur.shot} />
      </AbsoluteFill>
    </AbsoluteFill>
  )
}

export type CapturedSpec = {
  scenes: (cap: CaptureManifest) => SceneDef[]
  endTitle: string
  endText: string
}

export const CapturedWalkthrough: React.FC<{ spec: CapturedSpec; title: string; voice: VoiceIndex | null; capture: CaptureManifest | null }> = ({ spec, title, voice, capture }) => {
  if (!voice || !capture) return null
  const scenes = spec.scenes(capture)
  const timeline = buildTimeline(voice, scenes)
  return <Walkthrough scenes={scenes} timeline={timeline} title={title} kicker={`${Math.round(timeline.total / 5) * 5}-second walkthrough`} endTitle={spec.endTitle} endText={spec.endText} />
}
