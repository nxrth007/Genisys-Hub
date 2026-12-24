import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Who counts as a lead (src/lib/hl/lead-plan.ts). The cases are the ones on client sub-accounts on
// 2026-12-23 (55 contacts, 13 leads), with names, numbers and addresses made up.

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
    return path && existsSync(path) ? loadTs(path, cache) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const { insidersFrom, leadKind, leadFirstName, saysSomething, fullNameKey } = loadTs(join(root, 'src/lib/hl/lead-plan.ts'))

const us = insidersFrom({
  phones: ['(413) 555-0100', '+18335550199', null],
  emails: ['mike@summitridge.example', ' Office@SummitRidge.example '],
  names: ['Mike Daniels and Ana Ruiz', 'Mike'],
})
const c = (o) => ({ firstName: null, lastName: null, phone: null, email: null, source: 'form', tags: [], about: null, said: false, ...o })
const kind = (o) => leadKind(c(o), us)

test('a customer who used the form, chat or booking page, or texted, is a lead', () => {
  assert.equal(kind({ firstName: 'Maria', lastName: 'Lopez', phone: '+14135550123', about: 'Bath' }), 'lead')
  assert.equal(kind({ source: 'chat', firstName: 'Matt', phone: '+14135550124', about: 'Do you offer plumbing?' }), 'lead')
  assert.equal(kind({ source: 'booking', firstName: 'Kev' }), 'lead')
  assert.equal(kind({ source: 'sms', phone: '+14135550125', said: true }), 'lead')
})

test('a caller counts once somebody knows who they are, not before', () => {
  assert.equal(kind({ source: 'call', phone: '+14135550126' }), 'caller')
  assert.equal(kind({ source: 'call', phone: '+14135550126', firstName: 'Cody' }), 'lead')
  assert.equal(kind({ source: 'call', phone: '+14135550126', said: true }), 'lead')
})

test('the owner, their staff and us trying it out are not leads', () => {
  assert.equal(kind({ source: 'chat', firstName: 'M', phone: '413-555-0100', about: 'Paint' }), 'test')
  assert.equal(kind({ firstName: 'Dee', email: 'office@summitridge.example', about: 'Sides, back, windshield' }), 'test')
  assert.equal(kind({ firstName: 'Mike', lastName: 'Daniels', phone: '+14135550177', about: 'I need an estimate' }), 'test')
  assert.equal(kind({ firstName: 'ana', lastName: 'M. ruiz', phone: '+14135550178' }), 'test')
  assert.equal(kind({ firstName: 'Genisys', lastName: 'Test', email: 'genisys-test@leadgenisys.com' }), 'test')
  assert.equal(kind({ firstName: 'Bob', phone: '+14135550179', about: 'Testing 123' }), 'test')
})

test('a customer is not lost for sharing a first or last name with the owner, or for saying "test" in a sentence', () => {
  assert.equal(kind({ firstName: 'Mike', phone: '+14135550180', about: 'Gutters' }), 'lead')
  assert.equal(kind({ firstName: 'William', lastName: 'Daniels', phone: '+14135550181', about: 'A fence' }), 'lead')
  assert.equal(kind({ firstName: 'Ray', phone: '+14135550182', about: 'Test my well water please' }), 'lead')
  assert.equal(kind({ firstName: 'Lee', lastName: 'Testa', phone: '+14135550183', about: 'Roof' }), 'lead')
})

test('pitches, contacts typed in or imported, and ones tagged "not a lead" are left out', () => {
  assert.equal(kind({ firstName: 'Dan', tags: ['quote requested', 'spam'], about: 'Your SEO…' }), 'spam')
  assert.equal(kind({ source: 'manual', firstName: 'Sim', lastName: 'Kaur' }), 'added')
  assert.equal(kind({ source: 'ghl', firstName: 'Old', lastName: 'Lead' }), 'added')
  assert.equal(kind({ firstName: 'Tom', about: 'Roof', tags: ['Not a lead'] }), 'other')
  assert.equal(kind({ source: 'sms', phone: '+14135550184' }), 'other')
})

test('a text that only says STOP or START says nothing', () => {
  for (const t of ['STOP', 'stop.', 'Start', 'unsubscribe', ' ', '', null]) assert.equal(saysSomething(t), false, String(t))
  assert.equal(saysSomething('Stop by tomorrow?'), true)
  assert.equal(saysSomething('', true), true)
})

test('one word is nobody’s full name, and a page shows first names only', () => {
  assert.equal(fullNameKey('Mike'), null)
  assert.equal(fullNameKey('John  Q. Morris'), 'john morris')
  assert.equal(leadFirstName({ firstName: 'LAUREN N', lastName: 'Gollinger' }), 'Lauren')
  assert.equal(leadFirstName({ firstName: 'E', lastName: null }), 'A customer')
  assert.equal(leadFirstName({ firstName: null, lastName: null }), 'A customer')
})

test('nothing that says "leads" counts every contact any more', () => {
  for (const f of ['src/lib/hl/stats.ts', 'src/lib/hl/client-report.ts', 'src/app/api/hl/agency/route.ts', 'src/app/api/hl/accounts/route.ts', 'src/lib/hl/ask-attention.ts']) {
    const src = readFileSync(join(root, f), 'utf8')
    assert.ok(src.includes('whoReachedOut('), f)
    assert.ok(!/hlContact\.(count|groupBy)\(\{[^\n]*createdAt/.test(src), `${f} counts contacts by date`)
  }
})
