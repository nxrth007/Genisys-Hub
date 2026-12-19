import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

/**
 * The walkthrough videos (built in videos/, committed in public/videos): the Google setup page plays one to a
 * client with no Hub account, and Genisys OS's Help plays the rest to contractor logins, who reach only
 * /genisys-os. Behind the Hub's login check a video gets the sign-in page instead, and the player shows nothing.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (f) => readFileSync(join(root, f), 'utf8')
const middleware = read('src/middleware.ts')

function publicPaths() {
  const block = middleware.match(/const PUBLIC_PATHS = \[([\s\S]*?)\n\]/)
  assert.ok(block, 'PUBLIC_PATHS not found in src/middleware.ts')
  return [...block[1].matchAll(/^\s*'([^']+)'/gm)].map((m) => m[1])
}
const isPublic = (paths, pathname) => paths.some((p) => pathname === p || pathname.startsWith(p + '/'))

/** Every video file the pages point at, with its poster. */
function videosInUse() {
  const setup = read('src/app/gbp-setup/[token]/setup-view.tsx').match(/WALKTHROUGH = \{ src: '([^']+)', poster: '([^']+)'/)
  assert.ok(setup, 'WALKTHROUGH not found in setup-view.tsx')
  const help = [...read('src/components/genisys-os/help-guide.ts').matchAll(/video\('([a-z0-9-]+)'/g)].map((m) => [`/videos/genisys-os/${m[1]}.mp4`, `/videos/genisys-os/${m[1]}.jpg`])
  assert.ok(help.length >= 4, 'the help guide should carry its walkthrough videos')
  return [[setup[1], setup[2]], ...help]
}

test('the videos load signed out; nothing else is opened up', () => {
  const paths = publicPaths()
  for (const [src, poster] of videosInUse()) {
    assert.ok(isPublic(paths, src), `${src} is behind the sign-in`)
    assert.ok(isPublic(paths, poster), `${poster} is behind the sign-in`)
  }
  assert.ok(!isPublic(paths, '/genisys-os/abc123/help'))
  assert.ok(!isPublic(paths, '/videosx/a.mp4'))
})

test('every video the pages use exists, with its poster, under 5 MB', () => {
  for (const [src, poster] of videosInUse()) {
    const file = join(root, 'public', src)
    assert.ok(existsSync(file), `${src} is missing (cd videos && npm run render:all)`)
    assert.ok(statSync(file).size < 5 * 1024 * 1024, `${src} is over 5 MB`)
    assert.ok(existsSync(join(root, 'public', poster)), `${poster} is missing`)
  }
})

test('the video tooling stays out of the Hub build', () => {
  const pkg = JSON.parse(read('package.json'))
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  for (const name of Object.keys(deps)) assert.ok(!/remotion|ffmpeg/i.test(name), `${name} belongs in videos/package.json, not the root`)
  assert.match(read('tsconfig.json'), /"exclude": \[[^\]]*"videos"/)
  assert.match(read('eslint.config.mjs'), /'videos\/\*\*'/)
})
