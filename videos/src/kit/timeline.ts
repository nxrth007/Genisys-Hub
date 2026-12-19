// Timing: every scene is one narration line, as long as its audio plus a beat. Taps and camera moves are cued to
// the words that ask for them ("tap Copy"), so re-recording a line keeps the picture in step with the voice.
import { staticFile } from 'remotion'

export const FPS = 30
export const WIDTH = 1080
export const HEIGHT = 1350

export type Word = { text: string; start: number; end: number }
export type VoiceLine = { file: string; text: string; duration: number; words: Word[] }
export type VoiceIndex = { engine: string; voice: string; lines: Record<string, VoiceLine> }

/** Seconds of title card before the first line, and of end card after the last. */
export const INTRO = 2.2
export const OUTRO = 2.6
/** Silence before each line starts, and after it ends before the next scene. */
export const LEAD = 0.35
export const TAIL = 0.55

export type SceneSpec = {
  id: string
  /** Extra seconds held after the words, for an action to land (a page loading, a toast). */
  hold?: number
}

export type Scene = SceneSpec & {
  line: VoiceLine
  /** Absolute start, in seconds. */
  start: number
  /** Scene length in seconds. */
  length: number
  /** Seconds from the scene's start when its `nth` match of `word` begins being spoken. */
  cue: (word: string, nth?: number) => number
  /** When the narration of this scene ends (scene-relative). */
  spokenEnd: number
}

export type Timeline = { scenes: Scene[]; total: number }

const norm = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9]/g, '')

export function buildTimeline(voice: VoiceIndex, specs: SceneSpec[]): Timeline {
  let t = INTRO
  const scenes = specs.map((spec) => {
    const line = voice.lines[spec.id]
    if (!line) throw new Error(`No narration recorded for scene "${spec.id}". Run npm run voice.`)
    const length = LEAD + line.duration + TAIL + (spec.hold ?? 0)
    const cue = (word: string, nth = 1) => {
      // A phrase ("People and") matches consecutive words.
      const want = word.split(/\s+/).map(norm)
      let seen = 0
      for (let i = 0; i < line.words.length; i++) {
        if (want.every((w, k) => norm(line.words[i + k]?.text ?? '') === w) && ++seen === nth) return LEAD + line.words[i].start
      }
      throw new Error(`Scene "${spec.id}": the narration never says "${word}"${nth > 1 ? ` (${nth} times)` : ''}: ${line.text}`)
    }
    const scene: Scene = { ...spec, line, start: t, length, cue, spokenEnd: LEAD + line.duration }
    t += length
    return scene
  })
  return { scenes, total: t + OUTRO }
}

export async function loadVoice(videoId: string): Promise<VoiceIndex> {
  const res = await fetch(staticFile(`voice/${videoId}/index.json`))
  if (!res.ok) throw new Error(`No narration for ${videoId}: run "npm run voice" in videos/ first.`)
  return (await res.json()) as VoiceIndex
}

export type Box = { x: number; y: number; w: number; h: number }
export type Shot = { file: string; boxes: Record<string, Box> }
export type CaptureManifest = { viewport: { width: number; height: number }; shots: Record<string, Shot> }

export async function loadCapture(videoId: string): Promise<CaptureManifest> {
  const res = await fetch(staticFile(`capture/${videoId}/manifest.json`))
  if (!res.ok) throw new Error(`No screen captures for ${videoId}: run "npm run capture" in videos/ first.`)
  return (await res.json()) as CaptureManifest
}

export type CaptionChunk = { words: Word[]; start: number; end: number }

/**
 * A line's words in caption-sized pieces (two short lines on a phone): break after a sentence, then at a comma,
 * then wherever the piece gets too long. Times are absolute seconds.
 */
export function captionChunks(scene: Scene, maxChars = 38): CaptionChunk[] {
  const offset = scene.start + LEAD
  const len = (ws: Word[]) => ws.reduce((n, w) => n + w.text.length + 1, 0) - 1
  // Phrases end at a sentence or a comma.
  const phrases: Word[][] = [[]]
  for (const w of scene.line.words) {
    phrases[phrases.length - 1].push(w)
    if (/[.!?,;:]["”’]?$/.test(w.text)) phrases.push([])
  }
  // A long phrase splits into even parts (no one-word leftovers); short neighbours join up.
  const parts: Word[][] = []
  for (const p of phrases.filter((x) => x.length)) {
    const n = Math.ceil(len(p) / maxChars)
    const target = len(p) / n
    const split: Word[][] = [[]]
    for (const w of p) {
      const cur = split[split.length - 1]
      if (n > 1 && cur.length && len([...cur, w]) > target + 4) split.push([])
      split[split.length - 1].push(w)
    }
    const tail = split[split.length - 1]
    if (split.length > 1 && tail.length === 1 && len(split[split.length - 2]) + 1 + len(tail) <= maxChars + 10) split[split.length - 2].push(...split.pop()!)
    parts.push(...split)
  }
  const kept: Word[][] = []
  for (const p of parts) {
    const last = kept[kept.length - 1]
    if (last && len(last) + 1 + len(p) <= maxChars) last.push(...p)
    else kept.push([...p])
  }
  return kept.map((words, i) => {
    const start = offset + words[0].start
    const next = kept[i + 1]
    const end = next ? offset + next[0].start : offset + words[words.length - 1].end + 0.45
    return { words: words.map((w) => ({ ...w, start: offset + w.start, end: offset + w.end })), start, end }
  })
}
