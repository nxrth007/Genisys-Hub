import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The Hub's Lovable sign-in when two copies of the Hub renew it at once (old and new Render
// instance during a deploy, 2026-12-21): the copy Lovable turns away ("refresh token was already
// used") must pick up the other copy's new sign-in, and must never write "broken" over it.
// Database, encryption and Lovable's token endpoint are stand-ins; nothing reaches the network.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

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
  return m.exports
}

const KEY = 'seo.lovable.connection'

function world({ refreshAnswer }) {
  const rows = new Map()
  const enc = (o) => JSON.stringify({ c: Buffer.from(JSON.stringify(o)).toString('base64'), n: 'eA==' })
  const prisma = {
    appSetting: {
      findUnique: async ({ where }) => (rows.has(where.key) ? { key: where.key, value: rows.get(where.key) } : null),
      upsert: async ({ where, create, update }) => rows.set(where.key, rows.has(where.key) ? update.value : create.value),
      updateMany: async ({ where, data }) => {
        if (rows.get(where.key) !== where.value) return { count: 0 }
        rows.set(where.key, data.value)
        return { count: 1 }
      },
      deleteMany: async ({ where }) => ({ count: rows.delete(where.key) ? 1 : 0 }),
    },
  }
  const crypto = {
    encryptSecret: (s) => ({ ciphertext: Buffer.from(s), nonce: Buffer.from('x') }),
    decryptSecret: (c) => c.toString(),
  }
  const used = []
  globalThis.fetch = async (url, init) => {
    const form = new URLSearchParams(init.body)
    used.push(form.get('refresh_token'))
    const { status, data } = await refreshAnswer(form.get('refresh_token'), rows, enc)
    return { status, json: async () => data }
  }
  const mod = loadTs(join(root, 'src/lib/seo/lovable-mcp.ts'), { '@/lib/prisma': { prisma }, '@/lib/crypto': crypto })
  mod.refreshTiming.retries = 3
  mod.refreshTiming.waitMs = 5
  const read = () => (rows.has(KEY) ? JSON.parse(Buffer.from(JSON.parse(rows.get(KEY)).c, 'base64').toString()) : null)
  const save = (o) => rows.set(KEY, enc(o))
  return { mod, read, save, used }
}

const base = { clientId: 'cid', accessToken: 'old-access', refreshToken: 'R1', expiresAt: Date.now() - 1000 }

test('a refused refresh picks up the sign-in another Hub copy just renewed, and keeps it', async () => {
  const w = world({
    // The other copy used R1 first: Lovable refuses ours, and the other copy's new sign-in lands meanwhile.
    refreshAnswer: async (token, rows, enc) => {
      rows.set(KEY, enc({ ...base, accessToken: 'new-access', refreshToken: 'R2', expiresAt: Date.now() + 3_600_000 }))
      return { status: 400, data: { error: 'invalid_grant', error_description: 'The refresh token was already used.' } }
    },
  })
  w.save(base)
  assert.equal(await w.mod.accessToken(), 'new-access')
  const stored = w.read()
  assert.equal(stored.refreshToken, 'R2')
  assert.equal(stored.broken, undefined)
})

test('a renewed sign-in that has itself expired is refreshed once with its own token', async () => {
  const w = world({
    refreshAnswer: async (token, rows, enc) => {
      if (token === 'R1') {
        rows.set(KEY, enc({ ...base, accessToken: 'stale', refreshToken: 'R2', expiresAt: Date.now() - 1000 }))
        return { status: 400, data: { error: 'invalid_grant' } }
      }
      return { status: 200, data: { access_token: 'fresh-from-R2', refresh_token: 'R3', expires_in: 3600 } }
    },
  })
  w.save(base)
  assert.equal(await w.mod.accessToken(), 'fresh-from-R2')
  assert.deepEqual(w.used, ['R1', 'R2'])
  assert.equal(w.read().refreshToken, 'R3')
})

test('a refresh refused with no newer sign-in anywhere still marks the sign-in broken', async () => {
  const w = world({ refreshAnswer: async () => ({ status: 400, data: { error: 'invalid_grant', error_description: 'revoked' } }) })
  w.save(base)
  await assert.rejects(w.mod.accessToken(), /refused \(invalid_grant: revoked\)/)
  assert.equal(w.read().broken, 'invalid_grant: revoked')
  assert.equal(w.read().refreshToken, 'R1')
  await assert.rejects(w.mod.accessToken(), /stopped working/)
})

test('"broken" is never written over a reconnect that landed while the refusal was in flight', async () => {
  let calls = 0
  const w = world({
    refreshAnswer: async () => {
      calls++
      return { status: 400, data: { error: 'invalid_grant' } }
    },
  })
  w.save(base)
  // One look for a renewal (none yet); the reconnect lands after it, before the module marks broken.
  w.mod.refreshTiming.retries = 1
  const p = w.mod.accessToken()
  await new Promise((r) => setTimeout(r, 1))
  w.save({ clientId: 'cid2', accessToken: 'reconnected', refreshToken: 'NEW', expiresAt: Date.now() + 3_600_000 })
  await p.catch(() => undefined)
  const stored = w.read()
  assert.equal(stored.refreshToken, 'NEW')
  assert.equal(stored.broken, undefined)
  assert.equal(calls, 1)
})
