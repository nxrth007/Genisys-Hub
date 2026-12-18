import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Churn (Clients page): the rules and the step runner in src/lib/churn-plan.ts, run against a fake
// Porkbun that keeps records and redirects, honours Idempotency-Key (replays the first answer, a
// refusal included) and can fail on cue. Nothing here talks to Porkbun or a database.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath, deps = {}) {
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  const req = createRequire(pathToFileURL(absPath))
  new Function('module', 'exports', 'require', outputText)(m, m.exports, (id) => (id in deps ? deps[id] : req(id)))
  return m.exports
}

const dnsLookup = loadTs(join(root, 'src/lib/hl/dns-lookup.ts'))
const plan = loadTs(join(root, 'src/lib/churn-plan.ts'), { './hl/dns-lookup': dnsLookup })

const FREE = 'https://free.leadgenisys.com'
const LOVABLE_IP = '185.158.133.1'
const NOW = new Date('2026-12-04T15:00:00Z')

const rec = (id, host, type, content, o = {}) => ({ id, host, type, content, ttl: 600, prio: null, notes: null, ...o })
/** A built site's zone: Lovable's A records on the domain and www, its verification, mail, SPF. */
const siteZone = () => [
  rec('101', '', 'A', LOVABLE_IP, { notes: 'Lovable' }),
  rec('102', 'www', 'A', LOVABLE_IP),
  rec('103', '', 'AAAA', '2001:db8::1'),
  rec('104', '_lovable', 'TXT', 'lovable_verify=abc123'),
  rec('105', '', 'TXT', 'v=spf1 include:mailgun.org ~all'),
  rec('106', '', 'MX', 'mxa.mailgun.org', { prio: 10 }),
  rec('107', 'mail', 'CNAME', 'mailgun.org'),
]
const porkbunNs = { ok: true, nameservers: ['curitiba.ns.porkbun.com', 'fortaleza.ns.porkbun.com'], provider: 'Porkbun', inAccount: true, from: 'porkbun', at: NOW.toISOString() }

class PorkErr extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

/**
 * A Porkbun double. `fail` holds one-shot failures: { op, when(args) → bool, code, did } where code
 * NETWORK means no answer (did: the write happened anyway) and any other code is a refusal.
 */
function fakePorkbun({ records = siteZone(), forwards = [], fail = [], keepMade = false } = {}) {
  const s = { records: new Map(records.map((r) => [r.id, { ...r }])), forwards: forwards.map((f) => ({ ...f })), next: 900, keys: new Map(), writes: [], lifecycle: 'active', saves: 0 }
  const clone = (x) => JSON.parse(JSON.stringify(x))
  const madeHost = (h) => (h ? 'CNAME' : 'ALIAS')
  // Each write: injected failure, then the key's first answer (refusals included), else do it.
  const write = (op, args, key, fn) => {
    s.writes.push({ op, key, args })
    const i = fail.findIndex((f) => f.op === op && (!f.when || f.when(...args)))
    const f = i >= 0 ? fail.splice(i, 1)[0] : null
    if (f && f.code !== 'NETWORK') {
      const err = new PorkErr(f.code, f.message ?? `Porkbun refused ${op}`)
      s.keys.set(key, { err })
      throw err
    }
    if (s.keys.has(key)) {
      const hit = s.keys.get(key)
      if (hit.err) throw hit.err
      if (f) throw new PorkErr('NETWORK', 'Porkbun didn’t answer.')
      return clone(hit.res)
    }
    if (f && !f.did) throw new PorkErr('NETWORK', 'Porkbun didn’t answer.')
    let res
    try {
      res = fn()
    } catch (err) {
      s.keys.set(key, { err })
      throw err
    }
    s.keys.set(key, { res })
    if (f) throw new PorkErr('NETWORK', 'Porkbun didn’t answer.')
    return clone(res)
  }
  const ops = {
    dnsRecords: async () => clone([...s.records.values()]),
    urlForwards: async () => ({ forwards: clone(s.forwards), warnings: [] }),
    deleteRecord: async (_d, id, key) =>
      write('deleteRecord', [id], key, () => {
        if (!s.records.delete(id)) throw new PorkErr('INVALID_RECORD', 'Record not found.')
        return { warnings: [] }
      }),
    addRecord: async (_d, r, key) =>
      write('addRecord', [r], key, () => {
        const id = String(s.next++)
        s.records.set(id, { id, host: r.host, type: r.type, content: r.content, ttl: r.ttl ?? 600, prio: r.prio ?? null, notes: r.notes ?? null })
        return { id, warnings: [] }
      }),
    addUrlForward: async (_d, f, key) =>
      write('addUrlForward', [f.host], key, () => {
        if (s.forwards.some((x) => x.host === f.host)) throw new PorkErr('DUPLICATE', 'A forward already exists for that subdomain.')
        const id = String(s.next++)
        s.forwards.push({ id, ...f })
        // Porkbun's redirect service answers for the name.
        s.records.set(`m${id}`, { id: `m${id}`, host: f.host, type: madeHost(f.host), content: 'uixie.porkbun.com', ttl: 600, prio: null, notes: null })
        return { warnings: [`URL forwarding for ${f.host || 'the root'} replaced its DNS answer.`] }
      }),
    deleteUrlForward: async (_d, id, key) =>
      write('deleteUrlForward', [id], key, () => {
        const f = s.forwards.find((x) => x.id === id)
        if (!f) throw new PorkErr('INVALID', 'No such forward.')
        s.forwards = s.forwards.filter((x) => x.id !== id)
        if (!keepMade) s.records.delete(`m${id}`)
        return { warnings: [] }
      }),
    answered: (err) => err instanceof PorkErr && err.code !== 'NETWORK',
    setLifecycle: async (to) => {
      s.lifecycle = to
    },
    lifecycle: async () => s.lifecycle,
    save: async () => {
      s.saves++
    },
    now: () => NOW,
  }
  return { s, ops }
}

const pick = (name = 'acme-roofing.com') => ({ domain: { name, source: 'site' }, note: null, others: [] })

function churnLogFor(p, from = 'active') {
  return plan.newChurnLog({ pick: pick(), nameservers: porkbunNs, records: [...p.s.records.values()], forwards: p.s.forwards, fromLifecycle: from, now: NOW })
}

const siteConflicts = (s) => [...s.records.values()].filter((r) => (r.host === '' || r.host === 'www') && ['A', 'AAAA', 'CNAME', 'ALIAS'].includes(r.type) && r.content !== 'uixie.porkbun.com')

// ---------------------------------------------------------------------------

test('the domain: the site link first, then Forge’s, then their one domain in Genisys OS; never a platform’s', () => {
  const held = [
    { name: 'acme.com', origin: 'bought', status: 'active' },
    { name: 'their-old.com', origin: 'external', status: 'active' },
  ]
  let p = plan.pickChurnDomain({ siteUrl: 'https://www.Acme-Roofing.com/about', forgeDomain: 'other.com', heldDomains: held })
  assert.deepEqual(p.domain, { name: 'acme-roofing.com', source: 'site' })
  assert.deepEqual(p.others, ['acme.com', 'their-old.com'])

  p = plan.pickChurnDomain({ siteUrl: 'https://acme-roofing.lovable.app', forgeDomain: 'acme.com', heldDomains: [] })
  assert.deepEqual(p.domain, { name: 'acme.com', source: 'forge' })

  p = plan.pickChurnDomain({ siteUrl: null, forgeDomain: null, heldDomains: held })
  assert.deepEqual(p.domain, { name: 'acme.com', source: 'genisys-os' })
  assert.deepEqual(p.others, ['their-old.com'])

  // A site on a subdomain stops the search: that domain may carry something else.
  p = plan.pickChurnDomain({ siteUrl: 'https://try.acme.com', forgeDomain: 'acme.com', heldDomains: held })
  assert.equal(p.domain, null)
  assert.match(p.note, /try\.acme\.com, a subdomain/)

  // Two domains in Genisys OS and no site link: it can't tell which.
  p = plan.pickChurnDomain({ siteUrl: null, forgeDomain: null, heldDomains: [...held, { name: 'acme2.com', origin: 'transfer', status: 'active' }] })
  assert.equal(p.domain, null)
  assert.match(p.note, /2 domains/)

  // Genisys's own and Lovable's addresses are never touched.
  p = plan.pickChurnDomain({ siteUrl: 'https://acme.leadgenisys.com', forgeDomain: null, heldDomains: [] })
  assert.equal(p.domain, null)
  assert.match(p.note, /acme\.leadgenisys\.com, not on a domain of their own/)
  assert.equal(plan.pickChurnDomain({ siteUrl: 'acme.lovable.app', forgeDomain: null, heldDomains: [] }).domain, null)

  assert.deepEqual(plan.pickChurnDomain({ siteUrl: 'https://www.acme.co.uk', forgeDomain: null, heldDomains: [] }).domain, { name: 'acme.co.uk', source: 'site' })
})

test('nameservers: only all-Porkbun counts; the warning names what the domain uses', () => {
  assert.equal(plan.onPorkbunNameservers(['curitiba.ns.porkbun.com', 'fortaleza.ns.porkbun.com.']), true)
  assert.equal(plan.onPorkbunNameservers(['curitiba.ns.porkbun.com', 'kim.ns.cloudflare.com']), false)
  assert.equal(plan.onPorkbunNameservers([]), false)

  const godaddy = { ok: false, nameservers: ['ns01.domaincontrol.com', 'ns02.domaincontrol.com'], provider: 'GoDaddy', inAccount: true, from: 'porkbun', at: NOW.toISOString() }
  const w = plan.nsWarning('acme.com', godaddy)
  assert.match(w, /acme\.com isn’t on Porkbun’s nameservers: it uses ns01\.domaincontrol\.com and ns02\.domaincontrol\.com \(GoDaddy\)/)
  assert.match(w, /Nothing in its DNS changes/)
  assert.match(w, /still marked churned/)
  assert.match(plan.nsWarning('acme.com', { ...godaddy, inAccount: false }), /isn’t in Genisys’s Porkbun account/)
  assert.equal(plan.nsWarning('acme.com', porkbunNs), null)
  assert.equal(dnsLookup.providerFor(['ns01.domaincontrol.com']), 'GoDaddy')
})

test('the plan: A, AAAA, CNAME and ALIAS on the domain and www go; mail, TXT and other names stay', () => {
  const old = { id: 'f1', host: 'www', location: 'https://old-site.example', permanent: false, includePath: true, wildcard: false }
  const p = plan.planChurn(siteZone(), [old])
  assert.deepEqual(p.remove.map((r) => r.id), ['101', '102', '103'])
  assert.deepEqual(p.keep.map((r) => r.id), ['105', '106'])
  assert.deepEqual(p.replaceForwards.map((f) => f.id), ['f1'])
  assert.deepEqual(p.addForwards, ['', 'www'])

  // A redirect to the free page already there isn't added twice.
  const ours = { id: 'f2', host: '', location: 'https://free.leadgenisys.com/', permanent: true, includePath: false, wildcard: false }
  const q = plan.planChurn(siteZone(), [ours])
  assert.deepEqual(q.addForwards, ['www'])
  assert.deepEqual(q.present.map((f) => f.id), ['f2'])

  // The fingerprint is what the person confirmed: order doesn't matter, a changed record does.
  const a = plan.planFingerprint('acme.com', porkbunNs, p)
  assert.equal(plan.planFingerprint('acme.com', porkbunNs, plan.planChurn([...siteZone()].reverse(), [old])), a)
  const changed = siteZone().map((r) => (r.id === '102' ? { ...r, id: '199' } : r))
  assert.notEqual(plan.planFingerprint('acme.com', porkbunNs, plan.planChurn(changed, [old])), a)
  assert.notEqual(plan.planFingerprint('acme.com', { ...porkbunNs, ok: false }, null), a)
})

test('a churn: removes the conflicting records (saved in full), adds both 302s, checks them, then sets Churned', async () => {
  const old = { id: 'f1', host: 'www', location: 'https://old-site.example', permanent: false, includePath: true, wildcard: false }
  const p = fakePorkbun({ forwards: [old] })
  const log = churnLogFor(p)
  assert.equal(log.snapshot.records.length, 5, 'the domain and www: A, A, AAAA, TXT, MX')
  await plan.runChurn('run1', log, p.ops)

  assert.deepEqual(siteConflicts(p.s), [], 'no A/AAAA/CNAME/ALIAS left but the redirect service’s')
  const ours = p.s.forwards.filter((f) => f.location === FREE)
  // Temporary (302), so Google keeps the client's pages and browsers don't hold on to it.
  assert.deepEqual(ours.map((f) => [f.host, f.permanent, f.includePath, f.wildcard]), [['', false, false, false], ['www', false, false, false]])
  assert.ok(log.steps.some((s) => s.what === `Added a 302 from www.acme-roofing.com to ${FREE}`), JSON.stringify(log.steps))
  assert.equal(p.s.forwards.some((f) => f.id === 'f1'), false, 'the old www redirect came off')
  // Mail and verification untouched.
  for (const id of ['104', '105', '106', '107']) assert.ok(p.s.records.has(id), `record ${id} stays`)

  assert.deepEqual(log.removed.map((r) => [r.id, r.type, r.host, r.content, r.ttl, r.notes]), [
    ['101', 'A', '', LOVABLE_IP, 600, 'Lovable'],
    ['102', 'A', 'www', LOVABLE_IP, 600, null],
    ['103', 'AAAA', '', '2001:db8::1', 600, null],
  ])
  assert.deepEqual(log.forwardsAdded.map((f) => f.host), ['', 'www'])
  assert.ok(log.forwardsAdded.every((f) => f.id), 'the redirects’ Porkbun ids are on record')
  assert.deepEqual(log.lifecycle, { from: 'active', to: 'churned', set: true })
  assert.equal(p.s.lifecycle, 'churned')
  // Porkbun's warnings, word for word.
  assert.deepEqual(log.warnings.map((w) => w.text), ['URL forwarding for the root replaced its DNS answer.', 'URL forwarding for www replaced its DNS answer.'])
  // Every write carried a key of this run.
  assert.ok(p.s.writes.length >= 6)
  assert.ok(p.s.writes.every((w) => w.key.startsWith('genisys-churn-run1-')))
  assert.equal(new Set(p.s.writes.map((w) => w.key)).size, p.s.writes.length, 'one key per write')
  assert.ok(plan.churnTouchedDns(log))

  const items = plan.runChecklist({ id: 'run1', kind: 'churn', status: 'done', log, by: 'alex@leadgenisys.com', startedAt: NOW.toISOString() })
  assert.ok(items.every((i) => i.ok), JSON.stringify(items))
  assert.ok(items.some((i) => /Redirect www\.acme-roofing\.com → https:\/\/free\.leadgenisys\.com \(302, Porkbun id \d+\)/.test(i.text)))
  assert.ok(items.some((i) => i.text === 'Status Active → Churned'))

  // A churn from before the switch made 301s: its checklist still says so.
  const old301 = { ...log, forwardsAdded: log.forwardsAdded.map((f) => ({ ...f, permanent: true })) }
  const oldItems = plan.runChecklist({ id: 'run0', kind: 'churn', status: 'done', log: old301, by: 'x', startedAt: NOW.toISOString() })
  assert.ok(oldItems.some((i) => /\(301, Porkbun id \d+\)/.test(i.text)))
})

test('Un-churn takes off a 301 from before the switch to 302s as well', async () => {
  const p = fakePorkbun()
  const log = churnLogFor(p)
  await plan.runChurn('run-old', log, p.ops)
  // As an older churn left it: the same redirects, permanent.
  for (const f of p.s.forwards) if (f.location === FREE) f.permanent = true
  log.forwardsAdded = log.forwardsAdded.map((f) => ({ ...f, permanent: true }))
  const un = plan.newUnchurnLog('run-old', log.domain)
  await plan.runUnchurn('un-old', un, log, p.ops)
  assert.equal(p.s.forwards.some((f) => f.location === FREE), false, 'no redirect to the free page left')
  assert.deepEqual(siteConflicts(p.s).map((r) => r.content).sort(), ['2001:db8::1', LOVABLE_IP, LOVABLE_IP].sort())
})

test('a churn that stops partway says what was and wasn’t done, and Try again carries on without doing anything twice', async () => {
  const p = fakePorkbun({ fail: [{ op: 'addUrlForward', when: (h) => h === 'www', code: 'RATE_LIMITED', message: 'Too many forwards today.' }] })
  const log = churnLogFor(p)
  await assert.rejects(plan.runChurn('run2', log, p.ops), /Adding the redirect from www\.acme-roofing\.com failed: Too many forwards today\./)
  assert.equal(log.removed.length, 3)
  assert.equal(log.lifecycle.set, false, 'the status waits for DNS')
  assert.equal(p.s.lifecycle, 'active')
  const items = plan.runChecklist({ id: 'run2', kind: 'churn', status: 'failed', log, by: 'x', startedAt: NOW.toISOString() })
  assert.ok(items.some((i) => !i.ok && i.text === 'No redirect confirmed for www.acme-roofing.com'))
  assert.ok(items.some((i) => !i.ok && i.text === 'Status not changed (still Active)'))
  assert.equal(log.retries['genisys-churn-run2-fwd-www'], 1, 'a refusal: the next try gets a fresh key')

  const deletes = p.s.writes.filter((w) => w.op === 'deleteRecord').length
  await plan.runChurn('run2', log, p.ops)
  assert.equal(p.s.writes.filter((w) => w.op === 'deleteRecord').length, deletes, 'nothing deleted twice')
  assert.equal(p.s.forwards.filter((f) => f.host === '').length, 1, 'the root redirect not added twice')
  assert.ok(p.s.writes.some((w) => w.key === 'genisys-churn-run2-fwd-www-r1'))
  assert.equal(log.forwardsAdded.length, 2)
  assert.equal(p.s.lifecycle, 'churned')
})

test('no answer from Porkbun: a write that happened anyway counts; one that didn’t is sent again with the same key', async () => {
  // Happened: the re-read finds it, the run goes on.
  const a = fakePorkbun({ fail: [{ op: 'addUrlForward', when: (h) => h === '', code: 'NETWORK', did: true }] })
  const logA = churnLogFor(a)
  await plan.runChurn('run3', logA, a.ops)
  assert.equal(a.s.forwards.filter((f) => f.host === '').length, 1)
  assert.equal(logA.lifecycle.set, true)
  assert.deepEqual(logA.retries, {})

  // Didn't happen: it stops; Try again sends the same key (Porkbun would answer it once).
  const b = fakePorkbun({ fail: [{ op: 'deleteRecord', when: (id) => id === '102', code: 'NETWORK', did: false }] })
  const logB = churnLogFor(b)
  await assert.rejects(plan.runChurn('run4', logB, b.ops), /Removing A www → 185\.158\.133\.1 failed: Porkbun didn’t answer/)
  assert.deepEqual(logB.removed.map((r) => r.id), ['101'])
  await plan.runChurn('run4', logB, b.ops)
  const keys = b.s.writes.filter((w) => w.op === 'deleteRecord' && w.args[0] === '102').map((w) => w.key)
  assert.deepEqual(keys, ['genisys-churn-run4-del-102', 'genisys-churn-run4-del-102'])
  assert.equal(b.s.records.has('102'), false)
})

test('nameservers elsewhere: nothing in DNS changes, the client is still marked churned', async () => {
  const p = fakePorkbun()
  const elsewhere = { ok: false, nameservers: ['ns1.example-dns.net'], provider: 'example-dns.net', inAccount: true, from: 'porkbun', at: NOW.toISOString() }
  const log = plan.newChurnLog({ pick: pick(), nameservers: elsewhere, records: null, forwards: null, fromLifecycle: 'paused', now: NOW })
  assert.equal(log.plan, null)
  await plan.runChurn('run5', log, p.ops)
  assert.equal(p.s.writes.length, 0)
  assert.equal(p.s.lifecycle, 'churned')
  assert.equal(plan.churnTouchedDns(log), false)
  assert.match(log.steps[0].what, /it uses ns1\.example-dns\.net/)
})

test('Un-churn takes the redirects off, puts every record back as it was, and returns the old status', async () => {
  const old = { id: 'f1', host: 'www', location: 'https://old-site.example', permanent: false, includePath: true, wildcard: false }
  const p = fakePorkbun({ forwards: [old] })
  const churn = churnLogFor(p, 'paused')
  await plan.runChurn('c1', churn, p.ops)

  const un = plan.newUnchurnLog('c1', churn.domain)
  await plan.runUnchurn('u1', un, churn, p.ops)
  assert.equal(p.s.forwards.some((f) => f.location === FREE), false)
  const back = [...p.s.records.values()]
  for (const r of churn.removed) assert.ok(back.some((x) => plan.sameRecord(x, r) && x.ttl === r.ttl && x.notes === r.notes), `${r.type} ${r.host} back`)
  assert.deepEqual(un.forwardsRestored.map((f) => f.id), ['f1'])
  assert.ok(p.s.forwards.some((f) => f.host === 'www' && f.location === 'https://old-site.example' && f.includePath && !f.permanent))
  assert.equal(p.s.lifecycle, 'paused')
  assert.deepEqual(un.lifecycle, { from: 'churned', to: 'paused', set: true })
  assert.ok(p.s.writes.filter((w) => w.key.startsWith('genisys-churn-u1-')).length >= 6)
  assert.ok(plan.runChecklist({ id: 'u1', kind: 'unchurn', status: 'done', log: un, by: 'x', startedAt: NOW.toISOString() }).every((i) => i.ok))
})

test('Un-churn stops before changing anything when records it didn’t make sit on the domain', async () => {
  const p = fakePorkbun()
  const churn = churnLogFor(p)
  await plan.runChurn('c2', churn, p.ops)
  p.s.records.set('500', rec('500', '', 'A', '203.0.113.9'))
  const before = p.s.writes.length
  const un = plan.newUnchurnLog('c2', churn.domain)
  await assert.rejects(plan.runUnchurn('u2', un, churn, p.ops), /records the churn didn’t make: A @ → 203\.0\.113\.9\. Nothing was changed/)
  assert.equal(p.s.writes.length, before)
  assert.equal(p.s.lifecycle, 'churned')
})

test('Un-churn of a churn that stopped partway puts back only what it did', async () => {
  const p = fakePorkbun({ fail: [{ op: 'addUrlForward', when: (h) => h === 'www', code: 'DENIED', message: 'No.' }] })
  const churn = churnLogFor(p)
  await assert.rejects(plan.runChurn('c3', churn, p.ops))
  const un = plan.newUnchurnLog('c3', churn.domain)
  await plan.runUnchurn('u3', un, churn, p.ops)
  assert.equal(p.s.forwards.length, 0, 'the root redirect it added came off')
  assert.equal(siteConflicts(p.s).length, 3, 'the three records are back')
  assert.equal(p.s.lifecycle, 'active', 'never changed, stays')
  assert.match(un.plan.lifecycleNote, /stopped before changing their status/)
})

test('Un-churn clears what the redirect made when it outlasts the redirect, then puts the records back', async () => {
  for (const stopEarly of [false, true]) {
    const p = fakePorkbun({ keepMade: true, fail: stopEarly ? [{ op: 'addUrlForward', when: (h) => h === 'www', code: 'DENIED', message: 'No.' }] : [] })
    const churn = churnLogFor(p)
    // Stopped before it read what the redirect made: Porkbun's own target still marks it.
    if (stopEarly) await assert.rejects(plan.runChurn('c5', churn, p.ops))
    else await plan.runChurn('c5', churn, p.ops)
    const un = plan.newUnchurnLog('c5', churn.domain)
    await plan.runUnchurn('u5', un, churn, p.ops)
    assert.ok(un.cleared.length >= 1, `cleared (${stopEarly ? 'stopped early' : 'full churn'})`)
    assert.ok(un.cleared.every((r) => r.content === 'uixie.porkbun.com'))
    assert.deepEqual(siteConflicts(p.s).map((r) => r.id).length, 3)
    assert.equal([...p.s.records.values()].some((r) => r.content === 'uixie.porkbun.com'), false)
  }
})

test('Un-churn leaves a status someone changed since alone', () => {
  const churn = { ...plan.newChurnLog({ pick: pick(), nameservers: porkbunNs, records: siteZone(), forwards: [], fromLifecycle: 'active', now: NOW }), lifecycle: { from: 'active', to: 'churned', set: true } }
  assert.deepEqual(plan.planUnchurn(churn, null, 'churned').lifecycle, { from: 'churned', to: 'active' })
  assert.equal(plan.planUnchurn(churn, null, 'onboarding').lifecycle, null)
  assert.match(plan.planUnchurn(churn, null, 'onboarding').lifecycleNote, /Onboarding now \(changed since the churn\)/)
  const wasChurned = { ...churn, lifecycle: { from: 'churned', to: 'churned', set: true } }
  assert.match(plan.planUnchurn(wasChurned, null, 'churned').lifecycleNote, /already Churned before/)
})

test('the row: a run past its lease shows as stopped; an undone churn leaves nothing to show', () => {
  const row = (o) => ({ id: 'r', kind: 'churn', status: 'done', by: 'alex@leadgenisys.com', domain: 'acme.com', undoesId: null, fromLifecycle: 'active', toLifecycle: 'churned', error: null, startedAt: NOW, finishedAt: NOW, leaseUntil: null, log: { forwardsAdded: [{}, {}], domain: 'acme.com' }, ...o })
  const cut = plan.runView(row({ status: 'running', leaseUntil: new Date(NOW.getTime() - 1000) }), NOW)
  assert.equal(cut.status, 'failed')
  assert.equal(cut.error, plan.CUT_OFF)
  assert.equal(plan.runView(row({ status: 'running', leaseUntil: new Date(NOW.getTime() + 60_000) }), NOW).status, 'running')

  const done = plan.runView(row({}), NOW)
  const s = plan.churnSummary([done])
  assert.equal(s.status, 'done')
  assert.equal(s.redirected, true)
  assert.match(s.note, /acme\.com and www redirect to https:\/\/free\.leadgenisys\.com/)

  const later = new Date(NOW.getTime() + 60_000)
  const unFailed = plan.runView(row({ id: 'u', kind: 'unchurn', status: 'failed', undoesId: 'r', startedAt: later, error: 'Porkbun didn’t answer.' }), later)
  assert.deepEqual(plan.churnSummary([unFailed, done]).unchurn, { id: 'u', status: 'failed' })
  assert.match(plan.churnSummary([unFailed, done]).note, /Un-churn stopped partway/)
  assert.equal(plan.churnSummary([plan.runView(row({ status: 'undone' }), NOW)]), null)

  // Who pressed Try again is read back from the log's steps.
  const steps = [
    { at: '2026-12-03T18:20:00.000Z', ok: false, what: 'Stopped: Porkbun didn’t answer.' },
    { at: '2026-12-04T18:00:00.000Z', ok: true, what: `${plan.TRY_AGAIN}ethan@leadgenisys.com` },
  ]
  assert.deepEqual(plan.retriesOf(plan.runView(row({ log: { steps } }), NOW)), [{ by: 'ethan@leadgenisys.com', at: '2026-12-04T18:00:00.000Z' }])
  assert.deepEqual(plan.retriesOf(plan.runView(row({ log: {} }), NOW)), [])
})

test('write keys fit Porkbun’s 255 characters and carry only safe characters', () => {
  const k = plan.writeKey('cmabc123', 'fwd', '')
  assert.equal(k, 'genisys-churn-cmabc123-fwd-root')
  assert.ok(plan.writeKey('x'.repeat(300), 'del', 'a.b').length <= 240)
  assert.match(plan.writeKey('r', 'del', 'a.b/c'), /^[A-Za-z0-9_-]+$/)
})

test('Churned locks the client out of Genisys OS: every check of a login’s sub-accounts skips a churned client’s', () => {
  const open = loadTs(join(root, 'src/lib/hl/open-account.ts'))
  assert.deepEqual(open.MEMBER_OPEN_ACCOUNT, { archivedAt: null, OR: [{ clientId: null }, { client: { is: { lifecycle: { not: 'churned' } } } }] })
  assert.equal(open.lockedOut({ lifecycle: 'churned' }), true)
  for (const c of [{ lifecycle: 'active' }, { lifecycle: 'paused' }, { lifecycle: 'onboarding' }, null, undefined]) assert.equal(open.lockedOut(c), false)

  const src = (p) => readFileSync(join(root, p), 'utf8')
  // Sign-in, page loads (memberAccountIds), API calls (hlAccountGuard, hlViewer), password reset, the phone app.
  const uses = { 'src/auth.ts': 1, 'src/lib/hl/http.ts': 2, 'src/lib/hl/logins.ts': 2, 'src/app/api/hl/push/route.ts': 1 }
  for (const [file, n] of Object.entries(uses)) {
    const text = src(file)
    assert.equal(text.match(/account: MEMBER_OPEN_ACCOUNT/g)?.length ?? 0, n, file)
    assert.doesNotMatch(text, /hlMember(ships)?\b[^\n]*account: \{ archivedAt: null \}/, `${file} checks a login’s sub-accounts without the churn rule`)
  }
  // New-lead alerts: a churned client's own phones get none; Genisys staff's still do.
  const push = src('src/lib/hl/push.ts')
  assert.match(push, /lockedOut\(account\.client\) \? following\.filter\(\(d\) => d\.user\.role !== HL_MEMBER_ROLE\) : following/)
})

/** calls.ts on a fake database: one number forwarding to the owner's cell, its client's status as given. */
function callsFor(lifecycle) {
  const open = loadTs(join(root, 'src/lib/hl/open-account.ts'))
  const s = { messages: [], triggers: [], lifecycle }
  const prisma = {
    hlPhoneNumber: { findFirst: async () => ({ id: 'n1', accountId: 'acct1', number: '+15550001111', status: 'active', forwardTo: '+15559998888', whisper: true }) },
    hlAccount: { findUnique: async ({ where }) => (where.id === 'acct1' ? { client: s.lifecycle ? { lifecycle: s.lifecycle } : null } : null) },
    hlMessage: {
      findUnique: async ({ where }) => s.messages.find((m) => m.id === where.id || (where.providerSid && m.providerSid === where.providerSid)) ?? null,
      create: async ({ data }) => (s.messages.push({ id: `m${s.messages.length + 1}`, ...data }), s.messages.at(-1)),
      updateMany: async ({ where, data }) => {
        const m = s.messages.find((x) => x.id === where.id && x.status !== 'missed')
        if (m) Object.assign(m, data)
        return { count: m ? 1 : 0 }
      },
    },
    hlContact: { update: async () => ({ id: 'c1', accountId: 'acct1' }) },
  }
  const churned = loadTs(join(root, 'src/lib/hl/churned.ts'), { '@/lib/prisma': { prisma }, './open-account': open })
  const calls = loadTs(join(root, 'src/lib/hl/calls.ts'), {
    '@/lib/prisma': { prisma },
    './automation': { fireTrigger: async (_a, _c, t) => s.triggers.push(t) },
    './churned': churned,
    './contacts': { upsertContact: async () => ({ contact: { id: 'c1' }, created: false }) },
    './push': { notifyInbox: () => undefined },
    './twilio': { HOOKS: { dial: '/api/hl/twilio/dial' }, hookUrl: (p) => `https://hub.example${p}`, xml: (v) => String(v) },
  })
  return { s, calls, churned }
}

test('a churned client’s calls don’t forward to their phone; Un-churn (any other status) puts it back', async () => {
  const live = callsFor('active')
  const ring = await live.calls.incomingCall({ To: '+15550001111', From: '+15551234567', CallSid: 'CA1' })
  assert.match(ring.twiml, /<Dial[^>]*>.*\+15559998888/, 'an active client’s call rings their cell')
  assert.equal(live.s.messages[0].meta.forwardedTo, '+15559998888')

  const off = callsFor('churned')
  const call = await off.calls.incomingCall({ To: '+15550001111', From: '+15551234567', CallSid: 'CA2' })
  assert.doesNotMatch(call.twiml, /<Dial/, 'a churned client’s call never reaches their cell')
  assert.equal(call.twiml, '<Say>Sorry we missed your call.</Say><Hangup/>', 'no text-back promised: their automations send nothing')
  assert.equal(off.s.messages[0].meta.forwardedTo, null)
  await call.after()
  assert.equal(off.s.messages[0].status, 'missed', 'still in their inbox, for when they come back')
  assert.deepEqual(off.s.triggers.map((t) => [t.type, t.context.call.why]), [['missed_call', 'churned']])
  // Anonymous callers too.
  assert.doesNotMatch((await off.calls.incomingCall({ To: '+15550001111', From: 'anonymous' })).twiml, /<Dial/)

  off.s.lifecycle = 'active' // Un-churn
  assert.match((await off.calls.incomingCall({ To: '+15550001111', From: '+15551234567', CallSid: 'CA3' })).twiml, /<Dial/)
  const fwd = await live.calls.incomingCall({ To: '+15550001111', From: 'anonymous' })
  assert.match(fwd.twiml, /<Dial/)
  for (const status of ['paused', 'onboarding', null]) {
    off.s.lifecycle = status
    assert.equal(await off.churned.accountChurned('acct1'), false, String(status))
  }
})

test('a churned client: no forwarded texts, their automations and appointment notices send nothing, their own texts do nothing', () => {
  const src = (p) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n')
  const sms = src('src/app/api/hl/twilio/sms/route.ts')
  assert.match(sms, /client: \{ select: \{ lifecycle: true \} \}/)
  assert.match(sms, /number\.forwardTextsTo !== p\.From && !lockedOut\(account\?\.client\)\) \{/)
  // Every step that sends a text or email, to the lead or to the owner, is checked before the switch.
  const auto = src('src/lib/hl/automation.ts')
  assert.match(auto, /const MESSAGE_STEPS = new Set\(\['send_sms', 'send_email', 'internal_sms', 'internal_email'\]\)/)
  assert.match(auto, /if \(MESSAGE_STEPS\.has\(step\.type\) && \(await accountChurned\(c\.accountId\)\)\) return \{ ok: true, detail: CHURNED_OFF \}\n\s*switch \(step\.type\) \{/)
  for (const fn of ['sendSmsToContact(', 'sendEmailToContact(', 'sendInternalSms(', 'sendInternalEmail(']) {
    assert.ok(auto.indexOf('MESSAGE_STEPS.has(step.type)') < auto.indexOf(`await ${fn}`), `${fn} comes after the churn check`)
  }
  // Appointment notices: to the lead and to the team alike.
  const cal = src('src/lib/hl/calendar-notify.ts')
  assert.match(cal, /if \(!body\) return done\(false, 'Empty message'\)\n(\s*\/\/[^\n]*\n)?\s*if \(await accountChurned\(a\.accountId\)\) return done\(true, CHURNED_OFF\)\n\s*if \(n\.to === 'contact'\)/)
  // Texts from the owner's phone: nothing happens for a churned client, on their number or Genisys's.
  const owner = src('src/lib/hl/owner-text.ts')
  assert.match(owner, /const \{ target, viaHub \} = found\n(\s*\/\/[^\n]*\n)*\s*if \(await accountChurned\(target\.id\)\) return\n/)
  assert.match(owner, /const owned = all\.filter\(\(_, i\) => !churned\[i\]\)/)
  // The only senders to a lead outside these: a person in the inbox (Genisys staff; a churned client's own login is locked out).
  const senders = ['src/lib/hl/automation.ts', 'src/lib/hl/calendar-notify.ts', 'src/lib/hl/owner-text.ts', 'src/app/api/hl/accounts/[id]/contacts/[contactId]/messages/route.ts']
  for (const f of senders) assert.ok(src(f).includes('sendSmsToContact('), f)
})

test('the churn route: Alex and Ethan only, never Claude access, never without “This client canceled”', () => {
  const route = readFileSync(join(root, 'src/app/api/clients/[id]/churn/route.ts'), 'utf8')
  assert.match(route, /canAccessHellLevel\(email\)/)
  assert.match(route, /HL_MEMBER_ROLE/)
  assert.match(route, /write && session\?\.user\?\.viaClaude/)
  assert.match(route, /body\.canceled !== true/)
  // It runs in the Hub itself: no worker queue, no Claude.
  const server = readFileSync(join(root, 'src/lib/churn.ts'), 'utf8')
  assert.doesNotMatch(server, /pendingBuild|claude-api|anthropic/i)
  assert.match(server, /idempotencyKey/)
})

// ---------------------------------------------------------------------------
// The redirect in the site's code (DNS not at Porkbun: a domain bought through GoHighLevel)
// ---------------------------------------------------------------------------

const sitePlan = loadTs(join(root, 'src/lib/churn-site-plan.ts'), { './churn-plan': plan })
/** src/server.ts as every Lovable client site has it (all 118 repos alike, 2026-12-18). */
const SERVER_TS = readFileSync(join(root, 'tests/fixtures/lovable-server.ts.txt'), 'utf8')
const ghlNs = { ok: false, nameservers: ['braden.ns.cloudflare.com', 'love.ns.cloudflare.com'], provider: 'Cloudflare', inAccount: false, from: 'public-dns', at: NOW.toISOString() }

test('site code: the 302 goes first in the server’s fetch, between markers, and comes out to the byte', async () => {
  const add = sitePlan.addSiteRedirect(SERVER_TS)
  assert.equal(add.changed, true)
  const lines = add.content.split('\n')
  const at = lines.findIndex((l) => l.includes('async fetch(request: Request'))
  assert.match(lines[at + 1], /genisys-churn:start/)
  assert.match(add.content, /status: 302, headers: \{ location: "https:\/\/free\.leadgenisys\.com"/)
  assert.ok(add.content.indexOf('genisys-churn:end') < add.content.indexOf('const handler = await getServerEntry()'))
  // The block runs as written: a client domain gets the 302, Lovable's own address the site.
  const block = lines.slice(at + 2, lines.findIndex((l) => l.includes('genisys-churn:end'))).join('\n')
  const run = (url) => new Function('request', `${block}\nreturn null`)({ url })
  const res = run('https://lmspestsolutions.org/services?x=1')
  assert.equal(res.status, 302)
  assert.equal(res.headers.get('location'), FREE)
  assert.equal(run('https://lms-pest.lovable.app/'), null)
  assert.equal(run('https://id-preview--abc.lovableproject.com/'), null)

  assert.equal(sitePlan.addSiteRedirect(add.content).changed, false)
  const out = sitePlan.removeSiteRedirect(add.content)
  assert.equal(out.changed, true)
  assert.equal(out.content, SERVER_TS)
  assert.equal(sitePlan.removeSiteRedirect(SERVER_TS).changed, false)
  assert.ok('error' in sitePlan.addSiteRedirect('export default { fetch() { return new Response("") } }'))
})

test('site code: the live check wants a redirect to the free page (churn) and anything else that loads (un-churn)', () => {
  assert.equal(sitePlan.liveAsExpected('add', { status: 302, location: 'https://free.leadgenisys.com/' }), true)
  assert.equal(sitePlan.liveAsExpected('add', { status: 200, location: null }), false)
  assert.equal(sitePlan.liveAsExpected('add', { status: 307, location: 'https://www.acme.com/' }), false)
  assert.equal(sitePlan.liveAsExpected('remove', { status: 200, location: null }), true)
  assert.equal(sitePlan.liveAsExpected('remove', { status: 302, location: FREE }), false)
  assert.equal(sitePlan.liveAsExpected('remove', { status: 0, location: null }), false)
})

const siteFake = (calls) => async (action, domain) => {
  calls.push({ action, domain })
  return { action, domain, repo: 'nxrth007/lms', branch: 'main', state: 'merged', detail: 'In the code; publishing.', inCode: true, prUrl: 'https://github.com/nxrth007/lms/pull/9', mergeSha: 'abc', mergedAt: 1, projectId: null, nudged: false, publishes: 0, lastPublishAt: null, nextAt: 2, lastSeen: null }
}

test('DNS not at Porkbun: the churn marks them churned, then puts the 302 in the site’s code; Un-churn takes it out', async () => {
  const p = fakePorkbun()
  const calls = []
  const log = plan.newChurnLog({ pick: pick('lmspestsolutions.org'), nameservers: ghlNs, records: null, forwards: null, fromLifecycle: 'active', now: NOW, siteRepo: 'nxrth007/lms' })
  assert.match(log.steps[0].what, /goes in the site’s own code \(nxrth007\/lms\)/)
  assert.equal(log.steps[0].ok, true)
  await plan.runChurn('run-site', log, { ...p.ops, siteRedirect: siteFake(calls) })
  assert.equal(p.s.writes.length, 0)
  assert.equal(p.s.lifecycle, 'churned')
  assert.deepEqual(calls, [{ action: 'add', domain: 'lmspestsolutions.org' }])
  assert.equal(plan.churnUsedSite(log), true)
  // Try again doesn't add it twice.
  await plan.runChurn('run-site', log, { ...p.ops, siteRedirect: siteFake(calls) })
  assert.equal(calls.length, 1)

  const view = { id: 'run-site', kind: 'churn', status: 'done', log, by: 'alex@', startedAt: NOW.toISOString(), domain: 'lmspestsolutions.org' }
  const sum = plan.churnSummary([view])
  assert.equal(sum.redirected, false)
  assert.match(sum.note, /in the site’s code/)
  log.site = { ...log.site, state: 'live' }
  assert.equal(plan.churnSummary([view]).redirected, true)
  assert.ok(plan.runChecklist(view).every((i) => i.ok))

  const un = plan.newUnchurnLog('run-site', log.domain)
  await plan.runUnchurn('un-site', un, log, { ...p.ops, siteRedirect: siteFake(calls) })
  assert.deepEqual(calls[1], { action: 'remove', domain: 'lmspestsolutions.org' })
  assert.equal(p.s.lifecycle, 'active')
  assert.equal(p.s.writes.length, 0)
})

test('DNS not at Porkbun and no site of ours: still churned, nothing else, as before', async () => {
  const p = fakePorkbun()
  const log = plan.newChurnLog({ pick: pick('lmspestsolutions.org'), nameservers: ghlNs, records: null, forwards: null, fromLifecycle: 'active', now: NOW })
  assert.match(log.steps[0].what, /won’t redirect/)
  await plan.runChurn('run-nosite', log, { ...p.ops, siteRedirect: async () => null })
  assert.equal(p.s.lifecycle, 'churned')
  assert.equal(log.site, undefined)
  assert.equal(plan.churnUsedSite(log), false)
})

test('Un-churn stops before the status when the site code can’t be changed back', async () => {
  const p = fakePorkbun()
  const calls = []
  const log = plan.newChurnLog({ pick: pick('lmspestsolutions.org'), nameservers: ghlNs, records: null, forwards: null, fromLifecycle: 'active', now: NOW, siteRepo: 'nxrth007/lms' })
  await plan.runChurn('c-s', log, { ...p.ops, siteRedirect: siteFake(calls) })
  const un = plan.newUnchurnLog('c-s', log.domain)
  const refuse = async (action, domain) => ({ ...(await siteFake([])(action, domain)), inCode: false, state: 'needs_person', detail: 'src/server.ts changed shape' })
  await assert.rejects(plan.runUnchurn('u-s', un, log, { ...p.ops, siteRedirect: refuse }), /Couldn’t take the 302 out/)
  assert.equal(p.s.lifecycle, 'churned')
})
