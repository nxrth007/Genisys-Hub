// The camera: where the phone sits and how close we are. Keyframes say "by now, be looking at this point of the
// screen at this zoom"; between them it eases. Zoom 1 shows the whole phone.
import { Easing } from 'remotion'
import { HEIGHT, WIDTH } from './timeline'

/** The phone's screen in CSS pixels (an iPhone 14-ish viewport), and the bezel around it. */
export const SCREEN = { w: 390, h: 844 }
export const BEZEL = 13
export const PHONE = { w: SCREEN.w + BEZEL * 2, h: SCREEN.h + BEZEL * 2 }

/** Where the phone's centre sits on the stage when it's fully in view, and how big it is then. */
export const VIEW = { x: WIDTH / 2, y: 650, h: 960 }
export const BASE_SCALE = VIEW.h / PHONE.h

export type Cam = { at: number; x: number; y: number; zoom: number; dur?: number }
export type CamState = { x: number; y: number; zoom: number }

const ease = Easing.bezier(0.45, 0, 0.2, 1)

/** Stage pixels kept clear at the top (the step label) and bottom (the captions): the phone's edge may rise into view up to these. */
const SAFE_TOP = 215
const SAFE_BOTTOM = 235

/**
 * Keep the view on the phone: at low zoom it just centres; zoomed in, the focus can't run off the screen's edge, but
 * the phone may slide up or down far enough that its top or bottom edge clears the label and the captions.
 */
function clampFocus(c: CamState): CamState {
  const s = BASE_SCALE * c.zoom
  // Focus is in screen px; work in phone px (bezel included).
  const fx = c.x + BEZEL
  const fy = c.y + BEZEL
  const left = VIEW.x / s
  const right = (WIDTH - VIEW.x) / s
  const lo = (VIEW.y - SAFE_TOP) / s
  const hi = PHONE.h - (HEIGHT - SAFE_BOTTOM - VIEW.y) / s
  const margin = 16
  const cx = PHONE.w <= left + right - margin * 2 ? PHONE.w / 2 : Math.min(Math.max(fx, left - margin), PHONE.w - right + margin)
  const cy = lo >= hi ? PHONE.h / 2 : Math.min(Math.max(fy, lo), hi)
  return { x: cx - BEZEL, y: cy - BEZEL, zoom: c.zoom }
}

export const OVERVIEW: Omit<Cam, 'at'> = { x: SCREEN.w / 2, y: SCREEN.h / 2, zoom: 1 }

export function cameraAt(track: Cam[], t: number): CamState {
  const keys = [...track].sort((a, b) => a.at - b.at)
  if (!keys.length) return clampFocus(OVERVIEW)
  let cur: CamState = clampFocus(keys[0])
  for (let i = 1; i < keys.length; i++) {
    const k = keys[i]
    if (t <= k.at) break
    const dur = k.dur ?? 0.8
    const p = ease(Math.min(1, (t - k.at) / dur))
    const to = clampFocus(k)
    cur = {
      x: cur.x + (to.x - cur.x) * p,
      y: cur.y + (to.y - cur.y) * p,
      zoom: Math.exp(Math.log(cur.zoom) + (Math.log(to.zoom) - Math.log(cur.zoom)) * p),
    }
  }
  return cur
}

/** Where a point of the screen (CSS px) lands on the stage, for labels drawn at a fixed size. */
export function project(cam: CamState, p: { x: number; y: number }) {
  const s = BASE_SCALE * cam.zoom
  return { x: VIEW.x + (p.x - cam.x) * s, y: VIEW.y + (p.y - cam.y) * s, scale: s }
}

/** The CSS transform that puts the phone (its own box, bezel included) where the camera says. */
export function phoneTransform(cam: CamState) {
  const s = BASE_SCALE * cam.zoom
  const tx = VIEW.x - (cam.x + BEZEL) * s
  const ty = VIEW.y - (cam.y + BEZEL) * s
  return `translate(${tx}px, ${ty}px) scale(${s})`
}

/** Look at a box (CSS px) so it fills about `fill` of the stage's width. */
export function lookAt(at: number, box: { x: number; y: number; w: number; h: number }, opts: { fill?: number; max?: number; dur?: number; dy?: number } = {}): Cam {
  const fill = opts.fill ?? 0.78
  const zoomW = (WIDTH * fill) / (box.w * BASE_SCALE)
  const zoomH = (HEIGHT * 0.5) / (box.h * BASE_SCALE)
  const zoom = Math.max(1, Math.min(opts.max ?? 2.6, zoomW, zoomH))
  return { at, x: box.x + box.w / 2, y: box.y + box.h / 2 + (opts.dy ?? 0), zoom, dur: opts.dur }
}
