// Shared helpers for the video scripts: paths, running tools, and loading the Hub's own packages.
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const VIDEOS = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const REPO = resolve(VIDEOS, '..')
/** Remotion's public folder: narration audio and screen captures are written here (both gitignored). */
export const STATIC = join(VIDEOS, 'public')
/** Where finished videos go: the Hub serves them from /videos/... */
export const SITE_VIDEOS = join(REPO, 'public', 'videos')

/** Every video this folder builds: its Remotion composition, and where the finished MP4 lands under public/videos. */
export const VIDEO_LIST = [
  { id: 'gbp-setup', out: 'gbp-setup', captured: false },
  { id: 'manual-appointment', out: 'genisys-os/manual-appointment', captured: true },
  { id: 'conversations', out: 'genisys-os/conversations', captured: true },
  { id: 'contacts-pipeline', out: 'genisys-os/contacts-pipeline', captured: true },
  { id: 'install-app', out: 'genisys-os/install-app', captured: true },
]

/** Packages the Hub itself depends on (pg, @auth/core, prisma), resolved from the repo root, never installed here. */
export const repoRequire = createRequire(join(REPO, 'package.json'))
export const repoImport = (spec) => import(pathToFileURL(repoRequire.resolve(spec)).href)

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { stdio: opts.quiet ? 'pipe' : 'inherit', encoding: 'utf8', ...opts })
  if (r.error) throw r.error
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} exited ${r.status}${r.stderr ? `\n${r.stderr.slice(-2000)}` : ''}`)
  return r.stdout ?? ''
}

/** A long-running child (the dev server, the local database) that dies with us. */
export function start(cmd, args, opts = {}) {
  const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], ...opts })
  const kill = () => {
    if (child.exitCode !== null) return
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' })
    else child.kill('SIGTERM')
  }
  process.on('exit', kill)
  return { child, kill }
}

export function ffmpegBin() {
  return process.env.FFMPEG || 'ffmpeg'
}

/** Length of an audio or video file in seconds. */
export function mediaSeconds(file) {
  const out = run(process.env.FFPROBE || 'ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file], { quiet: true })
  const s = Number.parseFloat(out.trim())
  if (!Number.isFinite(s)) throw new Error(`ffprobe could not read ${file}`)
  return s
}

export const args = process.argv.slice(2)
/** Options that take a value (`--base-url http://localhost:3000`); every other --name is a switch. */
const VALUE_OPTIONS = ['base-url', 'cookie', 'database-url', 'engine', 'voice', 'rate', 'stills']
export const flag = (name) => args.includes(`--${name}`)
export const option = (name) => {
  const i = args.indexOf(`--${name}`)
  return i >= 0 ? args[i + 1] : undefined
}
/** Video ids named on the command line (`render.mjs gbp-setup conversations`), or every one with --all / none named. */
export function pickVideos() {
  const named = args.filter((a, i) => !a.startsWith('--') && !VALUE_OPTIONS.includes(args[i - 1]?.slice(2)))
  const list = flag('all') || !named.length ? VIDEO_LIST : VIDEO_LIST.filter((v) => named.includes(v.id))
  const unknown = named.filter((n) => !VIDEO_LIST.some((v) => v.id === n))
  if (unknown.length) throw new Error(`Unknown video: ${unknown.join(', ')}. Known: ${VIDEO_LIST.map((v) => v.id).join(', ')}`)
  return list
}

/** True when this module is the script node was asked to run (not imported by another). */
export const isMain = (metaUrl) => !!process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === metaUrl
