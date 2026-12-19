// Builds the walkthrough videos end to end: narration → Genisys OS screen captures → Remotion → FFmpeg.
//
//   npm run render:all                      every video, fresh narration (cached by its words) and fresh captures
//   node scripts/render.mjs gbp-setup       one video (ids: see VIDEO_LIST in lib.mjs)
//   --skip-capture                          reuse public/capture from the last run instead of booting the app
//   --skip-voice                            reuse public/voice from the last run
//   --base-url http://localhost:3101 --cookie <authjs.session-token> [--database-url <url>]
//                                           capture from an app you already run (see capture.mjs)
//   --stills 1,12.5,30                      only render frames at these seconds to out/stills, for a quick look
//
// Writes public/videos/<name>.mp4 (H.264, +faststart, under 5 MB) and public/videos/<name>.jpg (its poster) in the repo.
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { bundle } from '@remotion/bundler'
import { renderMedia, renderStill, selectComposition } from '@remotion/renderer'
import { recordVoice, voiceSettings } from './voice.mjs'
import { SITE_VIDEOS, STATIC, VIDEOS, ffmpegBin, flag, mediaSeconds, option, pickVideos, run } from './lib.mjs'

const MAX_BYTES = 4.8 * 1024 * 1024

/** Chrome for rendering: REMOTION_BROWSER, else an installed Chrome, else Remotion downloads its own. */
function browser() {
  if (process.env.REMOTION_BROWSER) return process.env.REMOTION_BROWSER
  const tries = [
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ]
  return tries.find((p) => existsSync(p)) ?? null
}

/** The finished MP4: H.264 that plays everywhere, moov atom first so it starts before it's downloaded, under 5 MB. */
function encode(raw, out) {
  for (let crf = 26; crf <= 36; crf += 2) {
    run(ffmpegBin(), [
      '-y', '-loglevel', 'error', '-i', raw,
      '-c:v', 'libx264', '-preset', 'slow', '-crf', String(crf), '-profile:v', 'high', '-level', '4.0', '-pix_fmt', 'yuv420p', '-tune', 'animation',
      '-c:a', 'aac', '-b:a', '64k', '-ac', '1', '-ar', '44100',
      '-movflags', '+faststart',
      out,
    ])
    const size = statSync(out).size
    if (size <= MAX_BYTES) return { crf, size }
    console.log(`  ${(size / 1048576).toFixed(2)} MB at crf ${crf}; trying smaller`)
  }
  throw new Error(`${out} is still over ${MAX_BYTES} bytes at crf 36`)
}

function poster(video, out) {
  // One second in: the title card over the first screen.
  run(ffmpegBin(), ['-y', '-loglevel', 'error', '-ss', '1.0', '-i', video, '-frames:v', '1', '-vf', 'scale=720:-2', '-q:v', '3', out])
}

const videos = pickVideos()
const stills = option('stills')?.split(',').map(Number)

if (!flag('skip-voice')) {
  const settings = voiceSettings()
  for (const v of videos) await recordVoice(v.id, settings)
}

const toCapture = videos.filter((v) => v.captured && (!flag('skip-capture') || !existsSync(join(STATIC, 'capture', v.id, 'manifest.json'))))
if (toCapture.length && !stills) {
  const { captureAll } = await import('./capture.mjs')
  await captureAll(toCapture.map((v) => v.id))
} else if (toCapture.length) {
  throw new Error(`No captures yet for ${toCapture.map((v) => v.id).join(', ')}: run without --stills (or npm run capture) first.`)
}

console.log('Bundling the compositions…')
const serveUrl = await bundle({ entryPoint: join(VIDEOS, 'src', 'index.ts'), publicDir: STATIC })
const browserExecutable = browser()

for (const v of videos) {
  const composition = await selectComposition({ serveUrl, id: v.id, browserExecutable })
  if (stills) {
    mkdirSync(join(VIDEOS, 'out', 'stills'), { recursive: true })
    for (const s of stills) {
      const frame = Math.min(composition.durationInFrames - 1, Math.round(s * composition.fps))
      const output = join(VIDEOS, 'out', 'stills', `${v.id}-${s}.png`)
      await renderStill({ composition, serveUrl, output, frame, browserExecutable, imageFormat: 'png' })
      console.log(`  still ${output}`)
    }
    continue
  }
  const raw = join(VIDEOS, 'out', `${v.id}.mp4`)
  mkdirSync(join(VIDEOS, 'out'), { recursive: true })
  console.log(`Rendering ${v.id} (${(composition.durationInFrames / composition.fps).toFixed(1)}s)…`)
  let last = 0
  await renderMedia({
    composition,
    serveUrl,
    codec: 'h264',
    crf: 14,
    imageFormat: 'jpeg',
    jpegQuality: 92,
    outputLocation: raw,
    browserExecutable,
    onProgress: ({ progress }) => {
      const pct = Math.floor(progress * 10) * 10
      if (pct > last) {
        last = pct
        process.stdout.write(` ${pct}%`)
      }
    },
  })
  process.stdout.write('\n')
  const out = join(SITE_VIDEOS, `${v.out}.mp4`)
  mkdirSync(join(out, '..'), { recursive: true })
  const { crf, size } = encode(raw, out)
  poster(out, join(SITE_VIDEOS, `${v.out}.jpg`))
  console.log(`  → public/videos/${v.out}.mp4  ${(size / 1048576).toFixed(2)} MB, ${mediaSeconds(out).toFixed(1)}s, crf ${crf}; poster public/videos/${v.out}.jpg`)
}
