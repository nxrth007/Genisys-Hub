import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'

// An EIN that can't be real is caught before a toll-free filing waits days in
// Twilio's review only to come back "Business Registration Number Is Missing
// or Invalid" (a client in Nov 2026 typed one starting with 09).

function loadSource(path, deps = {}) {
  const source = readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const m = { exports: {} }
  runInThisContext(`(function(require, module, exports) {${outputText}\n})`, { filename: path })((id) => {
    if (id in deps) return deps[id]
    throw new Error(`unexpected dependency: ${id}`)
  }, m, m.exports)
  return m.exports
}

const e = loadSource('lib/ein.ts')

test('an EIN the IRS could have issued passes, and a blank one files as a sole proprietor', () => {
  assert.equal(e.einProblem('12-3456789'), null)
  assert.equal(e.einProblem('123456789'), null)
  assert.equal(e.einProblem(' 33-1234567 '), null)
  assert.equal(e.einProblem(''), null)
  assert.equal(e.einProblem(null), null)
  assert.equal(e.einProblem('N/A'), null)
})

test('a prefix the IRS never issues, or the wrong number of digits, is caught before filing', () => {
  assert.equal(e.einProblem('09-1234567'), 'the EIN on file (09-1234567) can’t be real: the IRS never issues EINs starting with 09')
  for (const p of ['00', '07', '08', '17', '18', '19', '28', '29', '49', '69', '70', '78', '79', '89', '96', '97']) assert.ok(e.einProblem(`${p}-1234567`), p)
  assert.equal(e.einProblem('12-345678'), 'the EIN on file (12-345678) has 8 digits; an EIN has 9')
  assert.equal(e.einProblem('5'), 'the EIN on file (5) has 1 digit; an EIN has 9')
})

// Twilio rejects a sole-proprietor filing whose name says the business is registered: "BRN Validation
// Failure: Invalid Sole Proprietorship Classification" (30915; Clinton Cook Services LLC, no EIN, 2026-12-02).
test('a name ending in LLC, Inc. or Corp. is a registered business’s; other names aren’t', () => {
  for (const [name, word] of [
    ['Clinton Cook Services LLC', 'LLC'],
    ['Acme Roofing, Inc.', 'Inc.'],
    ['Acme Roofing, L.L.C.', 'L.L.C.'],
    ['Acme Roofing,LLC', 'LLC'],
    ['Smith Law PLLC', 'PLLC'],
    ['Blue Ridge Builders Corp', 'Corp'],
    ['Blue Ridge Builders Corporation', 'Corporation'],
    ['Harbor Paving Ltd.', 'Ltd.'],
    ['Harbor Paving Limited Liability Company', 'Limited Liability Company'],
    ['Oak Partners LLP', 'LLP'],
    ['Valley Fence LC', 'LC'],
    [' cook services llc ', 'llc'],
  ])
    assert.equal(e.entityWord(name), word, name)
  // A sole proprietor's own name or trade name, and words that only start a name, aren't.
  for (const name of ['Clinton Cook', 'Cook Snow Removal', 'Limited Edition Painting', 'Corp Street Roofing', 'Inc Plumbing', 'Joe’s Help', 'Smith & Co', '', null, undefined])
    assert.equal(e.entityWord(name), null, String(name))
})

test('an A2P sole proprietor can’t register under a registered business’s name either', () => {
  const shared = loadSource('lib/hl/a2p-shared.ts', { '@/lib/ein': e })
  const flow = 'People ask for an estimate on the quote form at https://example.com and tick an optional, unchecked box to agree to texts.'
  const d = {
    path: 'sole_prop', legalName: '', businessType: '', ein: '', industry: '', title: '', position: '',
    website: 'https://example.com', privacyUrl: 'https://example.com/privacy', termsUrl: 'https://example.com/terms',
    street: '1 Main St', city: 'Winchester', state: 'VA', zip: '22601',
    firstName: 'Pat', lastName: 'Lee', email: 'pat@example.com', phone: '+15405550123',
    brandName: 'Pat Lee Services LLC',
    description: 'Texts about estimates, appointments and project updates for people who asked for a quote.',
    messageFlow: flow,
    samples: ['Hi Jen, thanks for your quote request! Reply STOP to opt out.', 'Hi Jen, your estimate is ready. Reply STOP to opt out.'],
    marketing: false,
    screenshots: [],
  }
  assert.deepEqual(shared.detailProblems({ ...d, brandName: 'Pat Lee' }), [], 'the owner’s own name passes')
  assert.deepEqual(shared.detailProblems(d), [
    '“Pat Lee Services LLC” ends in “LLC”, a registered business’s name, so it can’t register as a sole proprietor: pick Low volume and add its EIN, or use the owner’s own name if it was never registered.',
  ])
})
