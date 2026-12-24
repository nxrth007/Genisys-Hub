import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import ts from 'typescript'
import twilioSdk from 'twilio'

// Moving the Hub to another address (AUTH_URL) must not cut off what still uses the first one:
// clients' numbers call it, and logo links saved before the move name it (src/lib/hl/hub-address.ts).
const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(import.meta.url)
function loadTs(path, stubs = {}) {
  const { outputText } = ts.transpileModule(readFileSync(join(root, path), 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } })
  const m = { exports: {} }
  const req = (id) => (id in stubs ? stubs[id] : require(id))
  new Script(`(function (exports, require, module) {${outputText}\n})`).runInThisContext()(m.exports, req, m)
  return m.exports
}

const OLD = 'https://genisys-hub.onrender.com'
const NEW = 'https://os.example.com'
const address = loadTs('src/lib/hl/hub-address.ts')

test('the address in use comes first, and the first one always counts too', () => {
  assert.deepEqual(address.hubAddresses(`${NEW}/`), [NEW, OLD])
  assert.deepEqual(address.hubAddresses(OLD), [OLD])
  assert.deepEqual(address.hubAddresses(''), [OLD])
})

test('a link to either address is ours; one that only looks like it is not', () => {
  assert.equal(address.afterHubPath(`${OLD}/hl/media/abc.png`, '/hl/media/', NEW), 'abc.png')
  assert.equal(address.afterHubPath(`${NEW}/hl/media/abc.png`, '/hl/media/', NEW), 'abc.png')
  assert.equal(address.afterHubPath(`${OLD}.evil.com/hl/media/abc.png`, '/hl/media/', NEW), null)
  assert.equal(address.afterHubPath('https://acme.com/logo.png', '/hl/media/', NEW), null)
})

test('after a move, calls and texts to numbers on either address are taken, and nobody else’s', async () => {
  const was = process.env.AUTH_URL
  process.env.AUTH_URL = NEW
  try {
    const TOKEN = 'test-token'
    const { isFromTwilio, publicBase } = loadTs('src/lib/hl/twilio.ts', {
      twilio: twilioSdk,
      '@/lib/prisma': { prisma: {} },
      '@/lib/vault-service': { getSecretByName: async (name) => (name.endsWith('SID') ? `AC${'0'.repeat(32)}` : TOKEN) },
      './http': { HlInputError: Error },
      './genisys-sender': {},
      './hub-address': address,
      './alert-failures-plan': {},
    })
    assert.equal(publicBase(), NEW)
    const params = { From: '+14135550147', To: '+16175550142', Body: 'Hi' }
    const path = '/api/hl/twilio/dial?m=1'
    const call = (base, token = TOKEN) =>
      isFromTwilio(new Request(`http://10.0.0.1:10000${path}`, { headers: { 'x-twilio-signature': twilioSdk.getExpectedTwilioSignature(token, `${base}${path}`, params) } }), params)
    assert.equal(await call(OLD), true, 'a number bought before the move')
    assert.equal(await call(NEW), true, 'a number bought after it')
    assert.equal(await call('https://elsewhere.example.com'), false)
    assert.equal(await call(OLD, 'wrong-token'), false)
    assert.equal(await isFromTwilio(new Request(`http://10.0.0.1:10000${path}`), params), false, 'no signature')
  } finally {
    if (was === undefined) delete process.env.AUTH_URL
    else process.env.AUTH_URL = was
  }
})
