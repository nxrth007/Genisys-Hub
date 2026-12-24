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

// What someone opens on the first address after a move goes to the same page on the new one; what other
// sites and programs load there does not move (movedTo in src/lib/hl/hub-address.ts).
const HOST = 'genisys-hub.onrender.com'
const open = (path, o = {}, current = NEW) => {
  const [p, q] = path.split(/(?=\?)/)
  return address.movedTo({ method: 'GET', host: HOST, path: p, search: q ?? '', dest: 'document', signedIn: false, ...o }, current)
}

test('old links open the same page on the new address', () => {
  assert.equal(open('/'), `${NEW}/`)
  assert.equal(open('/clients/c1?tab=billing&q=a%20b'), `${NEW}/clients/c1?tab=billing&q=a%20b`)
  assert.equal(open('/login/password?u=abc&t=secret'), `${NEW}/login/password?u=abc&t=secret`, 'a choose-your-password link already texted')
  for (const p of ['/gbp-setup/tok', '/keep/tok', '/packet/tok', '/status/tok', '/os', '/genisys-os', '/genisys-os/a1/conversations']) assert.equal(open(p), NEW + p)
  for (const p of ['/hl/l/tok', '/hl/a/tok?cancel=1', '/hl/b/cal', '/hl/f/form', '/hl/unsubscribe/tok']) assert.equal(open(p), NEW + p, 'links in texts and emails')
  assert.equal(open('/clients', { dest: null }), `${NEW}/clients`, 'a browser too old to say, or a link preview')
  assert.equal(open('/clients', { host: 'Genisys-Hub.onrender.com', method: 'HEAD' }), `${NEW}/clients`)
  assert.equal(open('/clients', { signedIn: true }), `${NEW}/clients`)
})

test('a sign-in link’s "go back to" page moves with it, and only when it was ours', () => {
  const back = (url) => new URL(open(`/signin?callbackUrl=${encodeURIComponent(url)}`)).searchParams.get('callbackUrl')
  assert.equal(back(`${OLD}/clients?tab=a`), `${NEW}/clients?tab=a`)
  assert.equal(back(OLD), NEW)
  assert.equal(back('/clients'), '/clients')
  assert.equal(back(`${OLD}.evil.com/x`), `${OLD}.evil.com/x`, 'left for Auth.js to refuse')
})

test('calls, texts, webhooks, and what client websites load never move', () => {
  for (const p of ['/api/hl/twilio/sms', '/api/webhooks/stripe', '/api/health', '/api/hl/public/forms/f1', '/api/auth/session', '/api/auth/callback/credentials', '/api/recordings/proxy?u=1']) {
    for (const dest of ['document', 'empty', null]) assert.equal(open(p, { dest }), null, `${p} ${dest}`)
  }
  assert.equal(open('/hl/widget.js', { dest: 'script' }), null)
  assert.equal(open('/hl/work.js', { dest: 'script' }), null)
  assert.equal(open('/hl/f/form', { dest: 'iframe' }), null)
  assert.equal(open('/hl/c/form', { dest: 'iframe' }), null)
  assert.equal(open('/hl/media/a.png', { dest: 'image' }), null)
  assert.equal(open('/hl/media/a.png', { dest: null }), null, 'Twilio fetching a picture to text')
  assert.equal(open('/hl/f/form', { dest: null }), null)
  assert.equal(open('/videos/gbp.mp4', { dest: 'video' }), null)
  assert.equal(open('/packet/tok', { dest: 'iframe' }), null)
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) assert.equal(open('/clients', { method }), null)
  assert.equal(open('/genisys-os-sw.js', { dest: 'serviceworker' }), null)
  assert.equal(open('/genisys-os.webmanifest', { dest: 'manifest' }), null)
  assert.equal(open('/googlee8ef80c98da6a7a0.html'), null)
})

test('Google still comes back to the address it knows, and is handed on to the new one', () => {
  assert.equal(address.googleReturnBase(NEW, NEW), OLD)
  assert.equal(address.googleReturnBase(`${NEW}/`, NEW), OLD)
  assert.equal(address.googleReturnBase(OLD, NEW), OLD)
  assert.equal(address.googleReturnBase(OLD, OLD), OLD)
  assert.equal(address.googleReturnBase('http://localhost:3000', 'http://localhost:3000'), 'http://localhost:3000', 'a local run signs in locally')
  for (const p of ['/api/auth/callback/google', '/api/drive/callback', '/api/gmail/callback', '/api/hl/public/google-calendar/callback']) {
    for (const dest of ['document', null]) assert.equal(open(`${p}?code=4%2F0Ab&state=x.y`, { dest }), `${NEW}${p}?code=4%2F0Ab&state=x.y`)
    assert.equal(open(p, {}, OLD), null)
    assert.equal(open(p, { method: 'POST' }), null)
  }
})

test('Drive and Gmail name the same return address when they ask and when they trade the code', () => {
  const was = process.env.AUTH_URL
  process.env.AUTH_URL = NEW
  try {
    const made = []
    const googleapis = { google: { auth: { OAuth2: class { constructor(id, secret, back) { made.push(back) } generateAuthUrl() { return '' } } } } }
    const stubs = { googleapis, './prisma': { prisma: {} }, './hl/hub-address': address, './timezone': {}, './utils': {} }
    for (const [file, path] of [['src/lib/drive.ts', '/api/drive/callback'], ['src/lib/gmail.ts', '/api/gmail/callback']]) {
      made.length = 0
      const lib = loadTs(file, stubs)
      lib.getAuthUrl(NEW)
      lib.getAuthUrl()
      assert.deepEqual(made, [`${OLD}${path}`, `${OLD}${path}`])
    }
  } finally {
    if (was === undefined) delete process.env.AUTH_URL
    else process.env.AUTH_URL = was
  }
})

test('a phone app installed from the first address keeps working while signed in', () => {
  assert.equal(open('/genisys-os/a1/conversations', { signedIn: true }), null)
  assert.equal(open('/genisys-os', { signedIn: false }), `${NEW}/genisys-os`)
  assert.equal(open('/login', { signedIn: true }), `${NEW}/login`)
})

test('nothing moves before the address changes, or on the new address itself', () => {
  assert.equal(open('/clients', {}, OLD), null)
  assert.equal(open('/clients', {}, `${OLD}/`), null)
  assert.equal(open('/clients', { host: 'os.example.com' }), null)
  assert.equal(open('/clients', { host: null }), null)
  assert.equal(open('/clients', { host: `${HOST}.evil.com` }), null)
})
