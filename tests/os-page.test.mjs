import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

// The public page about Genisys OS (src/app/os, shown at leadgenisys.com/os).
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(root, p), 'utf8')
const page = read('src/app/os/page.tsx')
const stage = read('src/app/os/hero-stage.tsx')
const scenarios = read('src/app/os/scenarios.tsx')

test('anyone can open it, without the Hub around it', () => {
  assert.match(read('src/middleware.ts'), /^\s*'\/os',/m)
  assert.match(read('src/components/layout/root-shell.tsx'), /pathname === '\/os'/)
})

test('Sign in goes to the app’s own address, not to /login on leadgenisys.com', () => {
  assert.match(page, /process\.env\.AUTH_URL[^\n]+\/login`/)
  assert.doesNotMatch(page + stage + scenarios, /href="\/(?!os)/)
})

test('every picture it shows is there, under /os (the only folder leadgenisys.com passes through)', () => {
  const keys = [...stage.matchAll(/key: '(\w+)'/g)].map((m) => m[1])
  assert.equal(keys.length, 5)
  const files = keys.flatMap((k) => [`desk-${k}.webp`, `desk-${k}-s.webp`, `phone-${k}.webp`])
  files.push(...[...page.matchAll(/\/os\/([\w-]+\.(?:webp|png))/g)].map((m) => m[1]))
  for (const f of new Set(files)) assert.ok(existsSync(join(root, 'public/os', f)), `public/os/${f} is missing`)
  for (const [, src] of (page + stage).matchAll(/src(?:Set)?=\{?[`"](\/[^`"]+)/g)) assert.match(src, /^\/os\//)
})

test('the texts it quotes are still the ones that go out', () => {
  // The page has curly apostrophes and a made-up business filled in: compare the words around those.
  const plain = (t) => t.replace(/[’]/g, "'").replace(/\\n|\\'/g, (m) => (m === '\\n' ? ' ' : "'")).replace(/\s+/g, ' ')
  const shown = plain(scenarios)
  const sent = plain(read('src/lib/hl/client-kit.ts') + read('src/lib/hl/owner-text-plan.ts'))
  for (const words of [
    "Hey, sorry I missed your call! I'll get back to you asap.",
    'If you want to give me a few details about the job that would be great. You can click this link for a free quote',
    'Look forward to hearing from you. Any questions I can answer here for ya?',
    'You just missed a call from',
    'Please get back to them ASAP before lead gets cold.',
    'New lead from website!',
    "We've let them know you'll be in touch soon!",
    "I'll be in touch with you shortly. Please feel free to reach out to us directly at",
    'We appreciate your business and loved having you as a customer! It would mean the world to us if you could leave a few sentence review online for us!',
    "Hey not sure if you saw this but It'll take less than 30 seconds and seriously has a huge impact for us",
    "Hey we'd really appreciate it if you left us a review!",
    'review request in about 20 minutes, then a reminder or two. Reply UNDO in the next 20 minutes to stop it.',
  ]) {
    assert.ok(sent.includes(words), `no longer sent, so change it on the page too: ${words}`)
    assert.ok(shown.includes(words), `not on the page: ${words}`)
  }
})
