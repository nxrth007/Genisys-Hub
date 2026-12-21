import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Sites → Changes Board, Phase 2 (src/lib/site-changes/implement-plan.ts): which tickets can go to
// Lovable, the instruction Claude is asked for, signed photo links, how Lovable's answer moves a
// ticket and what the GitHub check says. Nothing here reaches Lovable, GitHub, Claude or a database.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath, cache = new Map()) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path, cache) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}


const p = loadTs(join(root, 'src/lib/site-changes/implement-plan.ts'))
const NOW = Date.parse('2026-12-21T18:00:00Z')
const MIN = 60_000

test('what can go to Lovable: a client is set, not a domain, not already there, not closed', () => {
  assert.equal(p.implementBlock({ status: 'todo', kind: 'services', clientId: 'c1' }), null)
  assert.equal(p.implementBlock({ status: 'new', kind: 'photos', clientId: 'c1' }), null)
  assert.equal(p.implementBlock({ status: 'review', kind: 'text', clientId: 'c1' }), null) // a fix after checking
  assert.match(p.implementBlock({ status: 'todo', kind: 'services', clientId: null }), /whose site/)
  assert.match(p.implementBlock({ status: 'todo', kind: 'domain', clientId: 'c1' }), /domain/)
  assert.match(p.implementBlock({ status: 'working', kind: 'text', clientId: 'c1' }), /already/)
  assert.match(p.implementBlock({ status: 'done', kind: 'text', clientId: 'c1' }), /To do/)
  assert.match(p.implementBlock({ status: 'parked', kind: 'text', clientId: 'c1' }), /To do/)
})

test('one ticket at a time per site', () => {
  assert.equal(p.busyWith([{ number: 4, status: 'todo' }, { number: 5, status: 'review' }]), null)
  assert.match(p.busyWith([{ number: 4, status: 'working' }]), /#4/)
})

test('the task for Claude carries the facts, the images and the whole message', () => {
  const task = p.draftTask({
    clientName: 'Smith Roofing',
    siteUrl: 'https://smithroofing.org',
    summary: 'Use the new logo',
    details: 'Swap the header logo',
    page: null,
    kind: 'design',
    quote: 'here is our logo',
    original: 'Hi, here is our logo. Thanks',
    caution: null,
    images: [{ name: 'logo.png', url: 'https://hub.test/api/public/site-change-file/t1/0?e=1&s=x' }],
    otherFiles: ['card.pdf'],
  })
  assert.match(task, /Client: Smith Roofing/)
  assert.match(task, /- logo\.png: https:\/\/hub\.test/)
  assert.match(task, /card\.pdf/)
  assert.match(task, /The whole message:\nHi, here is our logo/)
  assert.doesNotMatch(task, /Page:|Careful:/)
})

test('an instruction is a sentence or more, and fits one Lovable message', () => {
  assert.equal(p.checkInstruction('  Add gutter guards to the services list.  ').text, 'Add gutter guards to the services list.')
  assert.equal(p.checkInstruction('short').ok, false)
  assert.equal(p.checkInstruction(42).ok, false)
  assert.equal(p.checkInstruction('x'.repeat(20_001)).ok, false)
})

test('signed photo links: right ticket, right file, not expired, not forged', () => {
  const secret = 'a-secret-of-enough-length'
  const link = p.signFileLink('https://hub.test/', 'tk1', 2, NOW, secret)
  assert.match(link, /^https:\/\/hub\.test\/api\/public\/site-change-file\/tk1\/2\?e=\d+&s=[A-Za-z0-9_-]{32}$/)
  const u = new URL(link)
  const e = u.searchParams.get('e')
  const s = u.searchParams.get('s')
  assert.equal(p.verifyFileLink('tk1', 2, e, s, NOW, secret), true)
  assert.equal(p.verifyFileLink('tk1', 3, e, s, NOW, secret), false)
  assert.equal(p.verifyFileLink('tk2', 2, e, s, NOW, secret), false)
  assert.equal(p.verifyFileLink('tk1', 2, e, s, NOW, 'another-secret-entirely'), false)
  assert.equal(p.verifyFileLink('tk1', 2, e, s, NOW + p.FILE_LINK_MS + MIN, secret), false)
  assert.equal(p.verifyFileLink('tk1', 2, String(Number(e) + 1), s, NOW, secret), false)
  assert.equal(p.verifyFileLink('tk1', 2, e, s, NOW, null), false)
  assert.equal(p.verifyFileLink('tk1', 2, null, s, NOW, secret), false)
  assert.equal(p.LINKABLE_MIME.test('image/png'), true)
  assert.equal(p.LINKABLE_MIME.test('image/svg+xml'), false)
  assert.equal(p.LINKABLE_MIME.test('application/pdf'), false)
})

test('Lovable’s answer moves the ticket: done → Check it, stopped/error → To do, waiting/slow → a word on the card', () => {
  const sent = NOW - 10 * MIN
  const done = p.afterAgent({ state: 'done', note: 'Added it', credits: 1.2, previewUrl: null }, sent, NOW)
  assert.equal(done.status, 'review')
  assert.match(done.history, /1\.2 credits/)
  assert.equal(done.problem, null)
  const stopped = p.afterAgent({ state: 'stopped', note: 'Cancelled', credits: null, previewUrl: null }, sent, NOW)
  assert.equal(stopped.status, 'todo')
  assert.match(stopped.problem, /Cancelled.*Nothing went live/)
  assert.equal(p.afterAgent({ state: 'error', note: null, credits: null, previewUrl: null }, sent, NOW).status, 'todo')
  const waiting = p.afterAgent({ state: 'waiting', note: 'Approve “supabase”', credits: null, previewUrl: null }, sent, NOW)
  assert.equal(waiting.status, 'working')
  assert.match(waiting.problem, /waiting for a person/)
  assert.equal(p.afterAgent({ state: 'working', note: null, credits: null, previewUrl: null }, sent, NOW).problem, null)
  assert.match(p.afterAgent({ state: 'working', note: null, credits: null, previewUrl: null }, NOW - 2 * 60 * MIN, NOW).problem, /90 minutes/)
})

test('GitHub check: site files changed, only Lovable’s own build files, not yet pushed, or nothing to compare', () => {
  const base = { repo: 'nxrth007/smith', base: 'a'.repeat(40), head: 'b'.repeat(40), error: null, doneAt: NOW - 2 * MIN, now: NOW }
  const changed = p.githubVerdict({ ...base, files: ['src/routes/index.tsx', 'package.json', 'bun.lock'] })
  assert.equal(changed.status, 'changed')
  assert.deepEqual(changed.files, ['src/routes/index.tsx'])
  assert.deepEqual(changed.noise, ['package.json', 'bun.lock'])
  // Lovable's commit may reach GitHub a little after it says done.
  assert.equal(p.githubVerdict({ ...base, head: base.base, files: [] }).status, 'pending')
  assert.equal(p.githubVerdict({ ...base, files: ['package.json'] }).status, 'pending')
  const late = { ...base, doneAt: NOW - p.GITHUB_GRACE_MS - MIN }
  const onlyNoise = p.githubVerdict({ ...late, files: ['package.json', 'bun.lock'] })
  assert.equal(onlyNoise.status, 'nothing')
  assert.match(onlyNoise.why, /build files/)
  assert.match(p.githubVerdict({ ...late, files: [] }).why, /no change/)
  assert.equal(p.githubVerdict({ ...base, repo: null, files: null }).status, 'unchecked')
  assert.equal(p.githubVerdict({ ...base, base: null, files: null }).status, 'unchecked')
  assert.equal(p.githubVerdict({ ...base, files: null, error: 'GitHub said 404' }).why, 'GitHub said 404')
})

test('the board’s view of the implement record, and junk read safely', () => {
  assert.equal(p.implementView(null), null)
  assert.equal(p.implementView({ junk: 1 }), null)
  const v = p.implementView({
    draft: { text: 'Do it', questions: [], at: 'x', by: 'Alex', costUsd: 0.02 },
    sends: [{ messageId: 'm1', threadId: null, projectId: 'proj-1', text: 'Do it', at: 'y', by: 'Alex', repo: 'nxrth007/s', branch: 'main', baseSha: 'a'.repeat(40) }],
    lovable: { state: 'done', note: 'ok', credits: 1, previewUrl: null, checkedAt: 'z', doneAt: 'z' },
    github: { status: 'changed', repo: 'nxrth007/s', base: 'a'.repeat(40), head: 'b'.repeat(40), files: ['src/a.tsx'], noise: [], why: null, checkedAt: 'z' },
    problem: { at: 'z', what: 'Something' },
  })
  assert.equal(v.sent.editorUrl, 'https://lovable.dev/projects/proj-1')
  assert.equal(v.sent.count, 1)
  assert.equal(v.github.compareUrl, `https://github.com/nxrth007/s/compare/${'a'.repeat(12)}...${'b'.repeat(12)}`)
  assert.equal(v.problem, 'Something')
  assert.equal(p.readImplement({ sends: [{ nope: 1 }] }).sends.length, 0)
})
