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

// Alex's rule (2026-12-02): a client who gives no EIN, or one Twilio can't use, isn't chased for it. Texting is
// filed as a sole proprietor under the owner's own name, trading as the business without its "LLC" or "Inc."
// (Clinton Cook Services LLC: no EIN; All Appliance Repair: an EIN starting 09; All Pro Painting: one Twilio
// couldn't match). Made-up numbers only.
test('an EIN a filing can carry is nine digits the IRS could have issued; anything else files without one', () => {
  assert.equal(e.usableEin('12-3456789'), '123456789')
  assert.equal(e.usableEin(' 35 1234567 '), '351234567')
  for (const raw of ['', null, undefined, 'N/A', 'Don’t know', '09-1234567', '12-345678', '5']) assert.equal(e.usableEin(raw), null, String(raw))
})

test('a sole proprietor trades as the business without its LLC or Inc.', () => {
  for (const [name, trade] of [
    ['Clinton Cook Services LLC', 'Clinton Cook Services'],
    ['Acme Roofing, Inc.', 'Acme Roofing'],
    ['Sampson Development Group, LLc', 'Sampson Development Group'],
    ['Panacea homes llc.', 'Panacea homes'],
    ['HMG Clean Out Inc', 'HMG Clean Out'],
    ['All Pro Painting', 'All Pro Painting'],
    ['Limited Edition Painting', 'Limited Edition Painting'],
    ['LLC', 'LLC'],
    [null, ''],
  ])
    assert.equal(e.withoutEntityWord(name), trade, String(name))
})

test('the owner’s own name is a person’s first and last name, never the business', () => {
  assert.equal(e.soleProprietorName('Randolph Kyte', 'All Appliance Repair'), 'Randolph Kyte')
  assert.equal(e.soleProprietorName('  Torrence   Surles '), 'Torrence Surles')
  assert.equal(e.soleProprietorName('Juan novella'), 'Juan Novella')
  assert.equal(e.soleProprietorName('Calvin D Miller'), 'Calvin D Miller')
  assert.equal(e.soleProprietorName('Sampson Development Group, LLC', 'Sampson Development Group, LLc'), null)
  assert.equal(e.soleProprietorName('Junior concrete', 'Junior concrete'), null)
  for (const owner of ['Calvin', 'pat@example.com', '555 0123', '', null]) assert.equal(e.soleProprietorName(owner), null, String(owner))
})

test('who a filing names: the registered business with an EIN, else the owner trading as the business', () => {
  assert.deepEqual(e.filingNames({ ein: '12-3456789', legalName: 'Tabor Homes LLC', businessName: 'Tabor Homes LLC', owner: 'Pat Lee' }), {
    ein: '123456789', legalName: 'Tabor Homes LLC', trade: 'Tabor Homes LLC', dba: null,
  })
  assert.deepEqual(e.filingNames({ ein: '12-3456789', legalName: 'Lee Holdings LLC', businessName: 'Lee Roofing', owner: 'Pat Lee' }), {
    ein: '123456789', legalName: 'Lee Holdings LLC', trade: 'Lee Roofing', dba: 'Lee Roofing',
  })
  // No EIN, and a name that says LLC (Clinton Cook Services LLC, 2026-12-02).
  assert.deepEqual(e.filingNames({ ein: 'Don’t know', legalName: 'Pat Lee Services LLC', businessName: 'Pat Lee Services LLC', owner: 'Pat Lee' }), {
    ein: null, legalName: 'Pat Lee', trade: 'Pat Lee Services', dba: 'Pat Lee Services',
  })
  // An EIN that can't be real files as if there were none (All Appliance Repair's started 09).
  assert.deepEqual(e.filingNames({ ein: '09-1234567', legalName: 'Lee Appliance Repair', businessName: 'Lee Appliance Repair', owner: 'Pat Lee' }), {
    ein: null, legalName: 'Pat Lee', trade: 'Lee Appliance Repair', dba: 'Lee Appliance Repair',
  })
  // An owner answer that isn't a person's: the business's own name, without its LLC.
  assert.deepEqual(e.filingNames({ ein: '', legalName: 'Lee Development Group, LLc', businessName: 'Lee Development Group, LLc', owner: 'Lee Development Group, LLC' }), {
    ein: null, legalName: 'Lee Development Group', trade: 'Lee Development Group', dba: null,
  })
})

test('a rejection of the EIN is told apart from the sole-proprietor one, which dropping an EIN can’t fix', () => {
  assert.equal(e.einRefused('Business Registration Number Is Missing or Invalid'), true)
  assert.equal(e.einRefused(null, 30527), true)
  assert.equal(e.einRefused('Error 30527'), true)
  assert.equal(e.einRefused('BRN Validation Failure: Business Name Mismatch'), true)
  assert.equal(e.einRefused('BRN Validation Failure: Invalid Sole Proprietorship Classification'), false)
  assert.equal(e.einRefused('Website Must Be Established and Active'), false)
  assert.equal(e.einRefused(null, null), false)
})

test('a registered business filed as a sole proprietor is told apart, and both identity rejections say to fix the name, never to drop the EIN', () => {
  assert.equal(e.entityMisclassified('Entity Misclassification (Legal Entity Type Mismatch)'), true)
  assert.equal(e.entityMisclassified('BRN Validation Failure: Invalid Sole Proprietorship Classification'), true)
  assert.equal(e.entityMisclassified(null, 30915), true)
  assert.equal(e.entityMisclassified('Business Registration Number Is Missing or Invalid'), false)
  assert.equal(e.entityMisclassified('Website Must Be Established and Active'), false)
  assert.match(e.identityFix('Entity Misclassification (Legal Entity Type Mismatch)'), /registered business.*EIN.*CP 575/)
  assert.match(e.identityFix('Business Registration Number Is Missing or Invalid'), /couldn’t match the EIN.*CP 575/)
  assert.equal(e.identityFix('Website Must Be Established and Active'), null)
  for (const n of ['Entity Misclassification (Legal Entity Type Mismatch)', 'Business Registration Number Is Missing or Invalid']) assert.doesNotMatch(e.identityFix(n), /without (the|its) EIN|sole proprietor\./i)
})
