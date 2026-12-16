import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

/**
 * An approved A2P registration survives trouble with Genisys's own Twilio
 * account. On 2026-11-24 the balance ran out, the routine re-check was turned
 * away (20003), and Lead Genisys's approved number was marked rejected for
 * good. These run the real check (src/lib/hl/a2p.ts) on a pretend database
 * and a pretend Twilio.
 */

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

/** A src module, with stand-ins for the imports named in `stubs`; the rest load for real (pure modules). */
function loadTs(absPath, stubs = {}, cache = new Map()) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (Object.hasOwn(stubs, id)) return stubs[id]
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path, stubs, cache) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  cache.set(absPath, m.exports)
  return m.exports
}

const errors = loadTs(join(root, 'src/lib/hl/twilio-errors.ts'))

/** An error the way Twilio's library throws it. */
const twilioError = (status, code, message) => Object.assign(new Error(message), { status, code })
const ON_HOLD = () => twilioError(401, 20003, 'authentication failed, account ACtest with status 4 is not active')

const PN = 'PNtest'
const APPROVED = new Date('2026-10-24T22:54:00Z')
const NOW = new Date('2026-12-16T18:00:00Z')

/** The sub-account's registration and its one local number, and a Twilio that answers as told. */
function setup({ row = {}, number = {}, campaign, onService = [PN], attach } = {}) {
  const db = {
    a2p: {
      id: 'a2p1', accountId: 'acc1', path: 'low_volume', details: {}, stage: 'approved', customerProfileSid: 'BU1', trustProductSid: 'BU2',
      brandSid: 'BN1', brandStatus: 'APPROVED', identityStatus: 'VERIFIED', messagingServiceSid: 'MG1', campaignSid: 'QE1', campaignStatus: 'VERIFIED',
      note: null, meta: { attached: [PN] }, nextAt: null, lockedUntil: null, filedBy: null, filedAt: APPROVED, approvedAt: APPROVED, checkedAt: new Date('2026-11-24T11:43:00Z'), ...row,
    },
    number: { id: 'n1', accountId: 'acc1', number: '+15555550100', kind: 'local', status: 'active', providerSid: PN, isDefault: true, verificationStatus: 'approved', verificationNote: null, verificationAt: APPROVED, ...number },
  }
  const matches = (r, w) => (w.stage?.in ? w.stage.in.includes(r.stage) : r.stage === w.stage) && (!w.campaignStatus || r.campaignStatus === w.campaignStatus) && (!w.campaignSid || !!r.campaignSid) && (!w.messagingServiceSid || !!r.messagingServiceSid)
  const prisma = {
    hlA2p: {
      findUnique: async () => ({ ...db.a2p }),
      findMany: async ({ where }) => (where.OR.some((w) => matches(db.a2p, w)) ? [{ ...db.a2p }] : []),
      updateMany: async ({ data }) => (Object.assign(db.a2p, data), { count: 1 }),
      update: async ({ data }) => ({ ...Object.assign(db.a2p, data) }),
    },
    hlPhoneNumber: {
      findMany: async () => [{ ...db.number }],
      update: async ({ data }) => ({ ...Object.assign(db.number, data) }),
    },
  }
  const service = {
    usAppToPerson: () => ({ fetch: async () => campaign() }),
    phoneNumbers: { list: async () => onService.map((sid) => ({ sid })), create: async () => attach?.() },
  }
  const client = { messaging: { v1: { services: () => service } } }
  class HlInputError extends Error {}
  const a2p = loadTs(join(root, 'src/lib/hl/a2p.ts'), {
    '@/lib/prisma': { prisma },
    '@/generated/prisma/client': {},
    '@/lib/address-parse': {},
    '@/lib/a2p': {},
    './accounts': {},
    './http': { HlInputError },
    './forms': {},
    './legal-links': {},
    './merge': { prettyPhone: (n) => n },
    './phone': { firstPhone: (s) => s || null, splitName: () => ({}), toE164: (s) => s || null },
    './verification': {},
    './twilio': { twilioClient: async () => client },
  })
  return { db, sweep: (now = NOW) => a2p.maybeAdvanceA2p({ client, now }), advance: (now = NOW) => a2p.advanceA2p('acc1', { client, now }) }
}

/** The row as production had it from 2026-11-24 to the fix. */
const STUCK = {
  row: { stage: 'failed', note: 'authentication failed, account ACtest with status 4 is not active (Twilio 20003)', meta: { attached: [PN], failedStep: 'campaign' } },
  number: { verificationStatus: 'rejected', verificationNote: 'authentication failed, account ACtest with status 4 is not active (Twilio 20003)' },
}

test('an error about our own account, or about pace, is never a refusal', () => {
  for (const e of [ON_HOLD(), twilioError(403, 20005, 'Account not active'), twilioError(401, undefined, 'Unauthorized'), twilioError(429, 20429, 'Too many requests'), twilioError(503, undefined, 'Service unavailable'), new Error('socket hang up'), null, undefined])
    assert.equal(errors.requestRefused(e), false, String(e))
  assert.equal(errors.requestRefused(twilioError(400, 21610, 'Bad request')), true)
  assert.equal(errors.requestRefused(twilioError(404, 20404, 'Not found')), true)
  assert.equal(errors.accountOnHold(ON_HOLD()), true)
  assert.equal(errors.accountOnHold(twilioError(429, 20429, 'Too many requests')), false)
  assert.equal(errors.accountOnHold(new Error('socket hang up')), false)
})

test('an approved registration stays approved while Twilio has the account on hold, and says why', async () => {
  const t = setup({ campaign: () => { throw ON_HOLD() } })
  await t.sweep()
  assert.equal(t.db.a2p.stage, 'approved')
  assert.match(t.db.a2p.note, /account on hold.*balance/)
  assert.equal(t.db.a2p.lockedUntil, null)
  assert.equal(t.db.number.verificationStatus, 'approved')
  assert.equal(t.db.number.verificationNote, null)
})

test('the note goes once a check gets through', async () => {
  const t = setup({ row: { note: 'Twilio has our account on hold' }, campaign: () => ({ campaignStatus: 'VERIFIED' }) })
  await t.sweep()
  assert.equal(t.db.a2p.stage, 'approved')
  assert.equal(t.db.a2p.note, null)
  assert.deepEqual(t.db.a2p.approvedAt, APPROVED)
})

test('the registration stuck since November 24 comes back on the next sweep, with its own approval date', async () => {
  const t = setup({ ...STUCK, campaign: () => ({ campaignStatus: 'VERIFIED' }) })
  assert.equal(await t.sweep(), 1)
  assert.equal(t.db.a2p.stage, 'approved')
  assert.equal(t.db.a2p.note, null)
  assert.deepEqual(t.db.a2p.approvedAt, APPROVED)
  assert.equal(t.db.a2p.meta.failedStep, undefined)
  assert.equal(t.db.number.verificationStatus, 'approved')
  assert.equal(t.db.number.verificationNote, null)
})

test('it stays failed, with its reason, while the account is still on hold', async () => {
  const t = setup({ ...STUCK, campaign: () => { throw ON_HOLD() } })
  assert.equal(await t.sweep(), 0)
  assert.equal(t.db.a2p.stage, 'failed')
  assert.equal(t.db.a2p.note, STUCK.row.note)
  assert.equal(t.db.number.verificationStatus, 'rejected')
})

test('a real rejection is still a rejection', async () => {
  const t = setup({ campaign: () => ({ campaignStatus: 'FAILED', errors: [{ description: 'Opt-in not found', error_code: 30909 }] }) })
  await t.sweep()
  assert.equal(t.db.a2p.stage, 'failed')
  assert.match(t.db.a2p.note, /Carriers rejected the campaign/)
  assert.equal(t.db.number.verificationStatus, 'rejected')
  // And it isn't lifted by looking again.
  await t.sweep(new Date(NOW.getTime() + 60 * 60_000))
  assert.equal(t.db.a2p.stage, 'failed')
  assert.match(t.db.a2p.note, /Carriers rejected the campaign/)
})

test('a campaign that is gone from Twilio fails the registration', async () => {
  const t = setup({ campaign: () => { throw twilioError(404, 20404, 'The requested resource was not found') } })
  await t.sweep()
  assert.equal(t.db.a2p.stage, 'failed')
  assert.equal(t.db.number.verificationStatus, 'rejected')
})

test('a failed registration whose number still cannot join the campaign is not called approved', async () => {
  const t = setup({ ...STUCK, campaign: () => ({ campaignStatus: 'VERIFIED' }), onService: [], attach: () => { throw twilioError(409, 21712, 'Phone number is on another service') } })
  await t.sweep()
  assert.equal(t.db.a2p.stage, 'failed')
  assert.equal(t.db.a2p.note, STUCK.row.note)
  assert.equal(t.db.number.verificationStatus, 'rejected')
})

test('an approved campaign waits in review, not failed, when the account goes on hold as its number joins', async () => {
  const t = setup({ row: { stage: 'campaign', campaignStatus: 'IN_PROGRESS', approvedAt: null, meta: {} }, campaign: () => ({ campaignStatus: 'VERIFIED' }), onService: [], attach: () => { throw ON_HOLD() } })
  await t.sweep()
  assert.equal(t.db.a2p.stage, 'campaign')
  assert.match(t.db.a2p.note, /account on hold/)
  assert.equal(t.db.number.verificationStatus, 'in_review')
})
