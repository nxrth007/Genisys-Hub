// Records the narration for each video, one MP3 per line of src/narration.js, and when each word is said.
//
//   node scripts/voice.mjs [video ids…] [--engine edge|openai] [--voice <name>] [--rate -4%]
//
// Engine: OpenAI's text-to-speech when OPENAI_API_KEY is set (or --engine openai), otherwise edge-tts
// (pip install edge-tts; free, no key). Lines are cached by their words, voice and engine in .cache/voice, so a
// re-run only records the lines that changed. Writes public/voice/<video>/<line>.mp3 and public/voice/<video>/index.json,
// which the compositions read to time every scene, caption and tap.
import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { NARRATION } from '../src/narration.js'
import { STATIC, VIDEOS, isMain, mediaSeconds, option, pickVideos } from './lib.mjs'

const CACHE = join(VIDEOS, '.cache', 'voice')

export function voiceSettings() {
  const engine = option('engine') || (process.env.OPENAI_API_KEY ? 'openai' : 'edge')
  if (engine !== 'edge' && engine !== 'openai') throw new Error(`--engine must be edge or openai, not ${engine}`)
  if (engine === 'openai' && !process.env.OPENAI_API_KEY) throw new Error('--engine openai needs OPENAI_API_KEY')
  // Andrew: warm and unhurried; a little slower than default so a contractor can follow along.
  const voice = option('voice') || (engine === 'openai' ? 'ash' : 'en-US-AndrewNeural')
  const rate = option('rate') || '-4%'
  return { engine, voice, rate }
}

/** The Python that has edge-tts installed. */
function python() {
  const tries = process.env.PYTHON ? [[process.env.PYTHON]] : process.platform === 'win32' ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']]
  for (const [cmd, ...pre] of tries) {
    const r = spawnSync(cmd, [...pre, '-c', 'import edge_tts'], { stdio: 'ignore' })
    if (r.status === 0) return [cmd, pre]
  }
  throw new Error('edge-tts is not installed. Run: pip install edge-tts   (or set OPENAI_API_KEY to use OpenAI’s voices)')
}

function edgeLine(text, { voice, rate }, mp3, json) {
  const [cmd, pre] = python()
  const r = spawnSync(cmd, [...pre, join(VIDEOS, 'scripts', 'tts_edge.py'), voice, rate, mp3, json], { input: text, stdio: ['pipe', 'inherit', 'inherit'] })
  if (r.status !== 0) throw new Error(`edge-tts failed for: ${text}`)
}

async function openaiLine(text, { voice, rate }, mp3, json) {
  // OpenAI's speed is a multiplier; take the same "-4%" style as edge-tts.
  const pct = Number.parseFloat(rate) || 0
  const res = await fetch('https://api.openai.com/v1/audio/speech', {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      model: process.env.OPENAI_TTS_MODEL || 'gpt-4o-mini-tts',
      voice,
      input: text,
      speed: Math.min(4, Math.max(0.25, 1 + pct / 100)),
      instructions: 'Calm, clear and friendly, like a patient expert walking a busy contractor through their phone. Unhurried, plain American English.',
      response_format: 'mp3',
    }),
  })
  if (!res.ok) throw new Error(`OpenAI speech failed (${res.status}): ${(await res.text()).slice(0, 300)}`)
  writeFileSync(mp3, Buffer.from(await res.arrayBuffer()))
  // No word timings from OpenAI: spread the words over the clip by length.
  writeFileSync(json, JSON.stringify(spreadWords(text, mediaSeconds(mp3))))
}

/** Words timed by their length across the clip, for engines that don't say when each word is spoken. */
function spreadWords(text, seconds) {
  const tokens = text.split(/\s+/).filter(Boolean)
  const lead = 0.15
  const span = Math.max(0.1, seconds - lead - 0.25)
  const total = tokens.reduce((n, t) => n + t.length + 1, 0)
  let t = lead
  return tokens.map((w) => {
    const d = ((w.length + 1) / total) * span
    const word = { text: w, start: +t.toFixed(3), end: +(t + d * 0.9).toFixed(3) }
    t += d
    return word
  })
}

const norm = (s) => s.toLowerCase().normalize('NFKD').replace(/[’']/g, '').replace(/[^a-z0-9]/g, '')

/**
 * The line's own words (with their punctuation, for the captions), each with the time it's said. The engine's
 * words can split or join differently ("Genisys" may come back as two), so they're matched by their letters.
 */
function alignWords(text, spoken, seconds) {
  const tokens = text.split(/\s+/).filter(Boolean)
  const out = []
  let i = 0
  for (const token of tokens) {
    const want = norm(token)
    if (!want) {
      // Pure punctuation ("—"): borrow the previous word's time.
      const prev = out.at(-1)
      out.push({ text: token, start: prev?.end ?? 0, end: prev?.end ?? 0 })
      continue
    }
    let got = ''
    let start = null
    let end = null
    while (i < spoken.length && got.length < want.length) {
      const w = spoken[i++]
      const n = norm(w.text)
      if (!n) continue
      start ??= w.start
      end = w.end
      got += n
    }
    if (got !== want || start === null) return spreadWords(text, seconds)
    out.push({ text: token, start, end })
  }
  return out
}

export async function recordVoice(videoId, settings = voiceSettings()) {
  const lines = NARRATION[videoId]
  if (!lines) throw new Error(`No narration for ${videoId} in src/narration.js`)
  mkdirSync(CACHE, { recursive: true })
  const dir = join(STATIC, 'voice', videoId)
  mkdirSync(dir, { recursive: true })
  const index = { engine: settings.engine, voice: settings.voice, lines: {} }
  for (const line of lines) {
    const key = createHash('sha1').update(JSON.stringify([settings.engine, settings.voice, settings.rate, line.text])).digest('hex').slice(0, 16)
    const mp3 = join(CACHE, `${key}.mp3`)
    const json = join(CACHE, `${key}.json`)
    if (!existsSync(mp3) || !existsSync(json)) {
      console.log(`  voice ${videoId}/${line.id}: recording (${settings.engine}, ${settings.voice})`)
      if (settings.engine === 'openai') await openaiLine(line.text, settings, mp3, json)
      else edgeLine(line.text, settings, mp3, json)
    }
    const duration = mediaSeconds(mp3)
    copyFileSync(mp3, join(dir, `${line.id}.mp3`))
    index.lines[line.id] = { file: `voice/${videoId}/${line.id}.mp3`, text: line.text, duration: +duration.toFixed(3), words: alignWords(line.text, JSON.parse(readFileSync(json, 'utf8')), duration) }
  }
  writeFileSync(join(dir, 'index.json'), JSON.stringify(index, null, 1))
  const total = Object.values(index.lines).reduce((n, l) => n + l.duration, 0)
  console.log(`  voice ${videoId}: ${lines.length} lines, ${total.toFixed(1)}s of narration`)
  return index
}

if (isMain(import.meta.url)) {
  const settings = voiceSettings()
  for (const v of pickVideos()) await recordVoice(v.id, settings)
}
