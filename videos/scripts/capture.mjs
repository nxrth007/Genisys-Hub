// Records the real Genisys OS screens for the walkthroughs, on a made-up contractor (capture/seed.mjs).
//
//   node scripts/capture.mjs [video ids…]
//       Boots the Hub itself: a throwaway local Postgres (Prisma's dev server), the schema pushed into it, the demo
//       seeded, and `next dev` on a free port with nothing but that database and a random sign-in secret in its
//       environment. Needs the repo's own dependencies installed (npm install at the repo root).
//   node scripts/capture.mjs --base-url http://localhost:3101 --cookie <authjs.session-token value> [--database-url <url>]
//       Uses an app you already run. Only ever point it at a local app on a throwaway database you seeded with
//       capture/seed.mjs: the recording books an appointment and moves a job there. With --database-url the demo is
//       re-seeded before each video, so one video's booking doesn't show up in the next. Start that app with
//       NODE_OPTIONS=--require <videos/capture/one-connection.cjs> when its database takes one connection at a time.
//
// The reply in the Conversations video is answered by this script and never reaches the app (or Twilio).
// Writes public/capture/<video>/<shot>.png (390 × 844 at 3× pixel density) and manifest.json with where each
// tapped element sits, which the compositions use for taps, highlights and zooms.
import { copyFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright-core'
import { DEMO_TIMEZONE, seedDemo } from '../capture/seed.mjs'
import { FLOWS } from '../capture/flows.mjs'
import { REPO, STATIC, VIDEOS, VIDEO_LIST, isMain, option, pickVideos, run, start } from './lib.mjs'

const ONE_CONNECTION = join(VIDEOS, 'capture', 'one-connection.cjs').replaceAll('\\', '/')

export const VIEWPORT = { width: 390, height: 844 }

function chromePath() {
  const tries = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ].filter(Boolean)
  const found = tries.find((p) => existsSync(p))
  if (!found) throw new Error('No Chrome found: set CHROME_PATH to a Chrome or Chromium executable.')
  return found
}

/** A file inside an installed package, found by walking up node_modules from the repo (no `exports` rules). */
function packageFile(pkg, file) {
  for (let dir = REPO; ; dir = dirname(dir)) {
    const p = join(dir, 'node_modules', pkg, file)
    if (existsSync(p)) return p
    if (dirname(dir) === dir) throw new Error(`${pkg} isn't installed: run npm install at the repo root.`)
  }
}

const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, () => {
      const { port } = srv.address()
      srv.close(() => resolve(port))
    })
  })

/** The Hub on a fresh local database with the demo seeded. Returns where it runs and the contractor's cookie. */
async function bootApp() {
  // next dev reads .env files from the repo root; a real one would hand the recording real Twilio/Stripe keys.
  const envFiles = ['.env', '.env.local', '.env.development', '.env.development.local'].filter((f) => existsSync(join(REPO, f)))
  if (envFiles.length) {
    throw new Error(
      `This checkout has ${envFiles.join(', ')}. The capture won't boot the app next to real credentials: run it from a clean worktree or clone, or start a local app on a throwaway database yourself and pass --base-url and --cookie.`,
    )
  }
  for (const pkg of ['next', 'pg', 'playwright', 'imapflow']) packageFile(pkg, 'package.json')

  console.log('Starting a throwaway local database…')
  const { startPrismaDevServer } = await import(pathToFileURL(packageFile('@prisma/dev', 'dist/index.js')).href)
  const db = await startPrismaDevServer({ name: `walkthrough-${process.pid}`, persistenceMode: 'stateless' })
  const databaseUrl = db.database.connectionString
  const prisma = packageFile('prisma', 'build/index.js')
  const quiet = { quiet: true, cwd: REPO, env: { ...process.env, DATABASE_URL: databaseUrl } }
  if (!existsSync(join(REPO, 'src', 'generated', 'prisma'))) run(process.execPath, [prisma, 'generate', '--schema', 'prisma/schema.prisma'], quiet)
  run(process.execPath, [prisma, 'db', 'push', '--accept-data-loss'], quiet)

  const authSecret = randomBytes(32).toString('hex')
  const { cookie } = await seedDemo(databaseUrl, authSecret)

  const port = await freePort()
  const baseUrl = `http://localhost:${port}`
  // Only what Node needs to run, plus the local database: no keys from this shell reach the app.
  const keep = ['PATH', 'Path', 'PATHEXT', 'SystemRoot', 'SYSTEMROOT', 'windir', 'ComSpec', 'TEMP', 'TMP', 'HOME', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'ProgramData', 'ProgramFiles', 'LANG']
  const env = Object.fromEntries(keep.filter((k) => process.env[k]).map((k) => [k, process.env[k]]))
  Object.assign(env, { DATABASE_URL: databaseUrl, AUTH_SECRET: authSecret, AUTH_URL: baseUrl, AUTH_TRUST_HOST: 'true', NEXT_TELEMETRY_DISABLED: '1', TZ: DEMO_TIMEZONE })
  // The throwaway database takes one connection at a time (see capture/one-connection.cjs).
  env.NODE_OPTIONS = `--require "${ONE_CONNECTION}"`
  console.log(`Starting the Hub on ${baseUrl} (first page loads compile, give it a minute)…`)
  const next = start(process.execPath, [packageFile('next', 'dist/bin/next'), 'dev', '--webpack', '--port', String(port)], { cwd: REPO, env })
  let log = ''
  next.child.stdout.on('data', (d) => (log = (log + d).slice(-4000)))
  next.child.stderr.on('data', (d) => (log = (log + d).slice(-4000)))
  const until = Date.now() + 5 * 60_000
  for (;;) {
    if (next.child.exitCode !== null) throw new Error(`next dev exited:\n${log}`)
    const ok = await fetch(`${baseUrl}/login`).then((r) => r.ok, () => false)
    if (ok) break
    if (Date.now() > until) throw new Error(`The Hub didn't come up in 5 minutes:\n${log}`)
    await new Promise((r) => setTimeout(r, 2000))
  }
  return {
    baseUrl,
    cookie,
    reseed: () => seedDemo(databaseUrl, authSecret),
    stop: async () => {
      next.kill()
      await db.close().catch(() => {})
    },
  }
}

/** The local database may still be busy with the app's last connection for a moment. */
async function retry(fn, tries = 5) {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (err) {
      if (i >= tries) throw err
      await new Promise((r) => setTimeout(r, 1500))
    }
  }
}

/** Takes the screenshots for one video and remembers where the things it taps are. */
function recorder(videoId) {
  const dir = join(STATIC, 'capture', videoId)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const shots = {}
  return {
    dir,
    /** The tab being recorded (one per device). */
    page: null,
    async shot(name, boxes = {}) {
      const page = this.page
      // Let the page settle: finish CSS transitions, wait out spinners.
      await page.waitForTimeout(350)
      await page.evaluate(() => document.getAnimations().forEach((a) => a.finish())).catch(() => {})
      await page.waitForFunction(() => !document.querySelector('.animate-spin'), null, { timeout: 15_000 }).catch(() => {})
      await page.waitForTimeout(150)
      const file = `${name}.png`
      await page.screenshot({ path: join(dir, file) })
      const found = {}
      for (const [key, locator] of Object.entries(boxes)) {
        const b = await locator.boundingBox({ timeout: 5000 }).catch(() => null)
        if (!b) throw new Error(`${videoId}/${name}: couldn't find "${key}" on the screen`)
        found[key] = { x: +b.x.toFixed(1), y: +b.y.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }
      }
      shots[name] = { file: `capture/${videoId}/${file}`, boxes: found }
      console.log(`  ${videoId}/${name}`)
    },
    save() {
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ viewport: VIEWPORT, shots }, null, 1))
    },
  }
}

export async function captureAll(ids) {
  const external = option('base-url')
  if (external && !option('cookie')) throw new Error('--base-url needs --cookie (an authjs.session-token for the demo contractor)')
  const externalDb = option('database-url')
  const app = external
    ? {
        baseUrl: external.replace(/\/$/, ''),
        cookie: option('cookie'),
        // Only the data is put back; the cookie you passed keeps signing in (the session itself isn't stored).
        reseed: externalDb ? () => seedDemo(externalDb, randomBytes(32).toString('hex')) : null,
        stop: async () => {},
      }
    : await bootApp()
  if (!app.reseed) console.warn('No --database-url: each flow expects freshly seeded demo data, so run one video at a time and reseed in between.')
  const browser = await chromium.launch({ executablePath: chromePath() })
  try {
    for (const id of ids) {
      const flow = FLOWS[id]
      if (!flow) throw new Error(`No capture flow for ${id}`)
      console.log(`Capturing ${id}…`)
      // Every video starts from the same demo data (the last one may have booked or moved something).
      if (app.reseed) await retry(app.reseed)
      const rec = recorder(id)
      for (const device of flow.devices ?? ['android']) {
        // An iPhone or an Android phone, signed in as the demo contractor, in the dark theme they see by default.
        const iphone = device === 'iphone'
        const ctx = await browser.newContext({
          viewport: VIEWPORT,
          deviceScaleFactor: 3,
          isMobile: true,
          hasTouch: true,
          timezoneId: DEMO_TIMEZONE,
          locale: 'en-US',
          colorScheme: 'dark',
          userAgent: iphone
            ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'
            : 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        })
        await ctx.addCookies([{ name: 'authjs.session-token', value: app.cookie, url: app.baseUrl }])
        const page = await ctx.newPage()
        page.setDefaultTimeout(60_000)
        rec.page = page
        await flow.run({ page, rec, base: app.baseUrl, device, account: 'acc_demo' })
        await ctx.close()
      }
      rec.save()
      if (id === 'install-app') copyFileSync(join(REPO, 'public', 'icons', 'genisys-os-512.png'), join(STATIC, 'capture', id, 'icon.png'))
    }
  } finally {
    await browser.close()
    await app.stop()
  }
}

if (isMain(import.meta.url)) {
  const ids = pickVideos()
    .filter((v) => v.captured)
    .map((v) => v.id)
  await captureAll(ids)
  console.log(`Captured ${ids.join(', ')}. Not in this list: ${VIDEO_LIST.filter((v) => !v.captured).map((v) => v.id).join(', ')} (drawn, not recorded).`)
  process.exit(0)
}
