import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The welcome text a person gets when their free trial starts (src/lib/signup-welcome-plan.ts):
// what it says, which number it goes to, and when it doesn't go. Sending it is
// tests/stripe-signup-alerts.test.mjs's.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const shared = new Map()

/** A src module; its src imports load for real (pure modules). */
function loadTs(absPath) {
  if (shared.has(absPath)) return shared.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  shared.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/signup-welcome-plan.ts'))
const NOW = Date.parse('2026-11-30T20:00:00Z')
const go = (over = {}) => plan.planSignupWelcome({ phone: '(512) 555-0123', name: 'Maria Lopez', signedUpAt: new Date(NOW - 60_000).toISOString(), now: NOW, ...over })

test('the text thanks them, looks forward to onboarding them, and carries the onboarding form link', () => {
  assert.equal(
    plan.signupWelcomeText('Maria Lopez'),
    "Hi Maria, thanks for signing up with Lead Genisys! We're looking forward to onboarding you. If you need to come back to your onboarding form later, it's here: https://clientonboarding.leadgenisys.com/ Reply STOP to opt out.",
  )
  assert.equal(plan.ONBOARDING_FORM_URL, 'https://clientonboarding.leadgenisys.com/')
})

test('they are greeted by first name, or "there" when the name is not a person', () => {
  assert.match(plan.signupWelcomeText('JOSE GARCIA'), /^Hi Jose, /)
  assert.match(plan.signupWelcomeText('maria'), /^Hi Maria, /)
  assert.match(plan.signupWelcomeText('Mr. John Smith'), /^Hi John, /)
  assert.match(plan.signupWelcomeText('ABC Roofing LLC'), /^Hi there, /)
  assert.match(plan.signupWelcomeText(null), /^Hi there, /)
  assert.match(plan.signupWelcomeText('john@company.com'), /^Hi there, /)
})

test('plain characters only, and two texts at most even for a long name', () => {
  const text = plan.signupWelcomeText('Maximiliano Bartholomew-Fitzgerald')
  assert.match(text, /^[\x20-\x7E]+$/, 'straight apostrophes: no curly quotes or emoji that would switch to the costly encoding')
  assert.ok(text.length <= 306, `${text.length} characters`)
})

test('the phone they typed, any US way, goes out as +1 and ten digits', () => {
  for (const typed of ['(512) 555-0123', '512-555-0123', '512.555.0123', '5125550123', '+1 512 555 0123', '1 (512) 555-0123']) {
    const p = go({ phone: typed })
    assert.equal(p.send, true, typed)
    assert.equal(p.to, '+15125550123', typed)
  }
  const p = go()
  assert.equal(p.message, plan.signupWelcomeText('Maria Lopez'))
  assert.deepEqual([p.firstName, p.lastName], ['Maria', 'Lopez'])
})

test('no phone, or one that is not a US number, means no text and a reason for the team', () => {
  assert.deepEqual(go({ phone: null }), { send: false, why: 'there is no phone number on the sign-up' })
  assert.deepEqual(go({ phone: '   ' }), { send: false, why: 'there is no phone number on the sign-up' })
  assert.deepEqual(go({ phone: '+44 20 7946 0958' }), { send: false, why: "the phone number they typed (+44 20 7946 0958) isn't a US number" })
  assert.equal(go({ phone: '555-0123' }).send, false)
})

test('a sign-up the Hub heard about more than 6 hours late gets no text; an unknown time counts as now', () => {
  const hours = (h) => new Date(NOW - h * 3_600_000).toISOString()
  assert.equal(go({ signedUpAt: hours(5.9) }).send, true)
  assert.deepEqual(go({ signedUpAt: hours(6.1) }), { send: false, why: 'the Hub heard about the sign-up more than 6 hours after it happened' })
  assert.equal(go({ signedUpAt: null }).send, true)
  assert.equal(go({ signedUpAt: 'not a date' }).send, true)
})
