import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The logo a client's forms, chat and booking pages show (src/lib/hl/logo-plan.ts, logo.ts, media.ts).
// It used to be a link to the file on their website, and a website gives a picture a new address each time
// it changes: shrinking or redesigning a logo there left ten clients' forms with a broken image (December
// 2026). Now the Hub keeps its own copy. Nothing here reaches the network or a real database: fetch and
// Prisma are stand-ins; sharp is the real one.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sharp = createRequire(import.meta.url)('sharp')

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
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/hl/logo-plan.ts'))
const HUB = 'https://hub.test'
const SITE = 'https://acmeroofing.org'

/** A logo as a site's header has it: big and noisy, so it's well over the size forms need. */
const bigLogo = await sharp({ create: { width: 1200, height: 600, channels: 4, background: { r: 20, g: 90, b: 200, alpha: 1 }, noise: { type: 'gaussian', mean: 120, sigma: 40 } } })
  .png()
  .toBuffer()
const smallLogo = await sharp({ create: { width: 300, height: 120, channels: 4, background: { r: 200, g: 40, b: 40, alpha: 1 } } })
  .png()
  .toBuffer()
const svgLogo = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>')

/** A home page whose header shows `logo`; `ours`: Lovable's stamp, as on the sites we build. */
const home = (logo, ours = true) => ({ html: `<header><img src="${logo}" alt="Acme Roofing logo"></header>`, ours })

/**
 * A Hub with sub-accounts and their media, and a web of pages and pictures.
 * web: url → { html, ours } | { bytes, type } | { status } | { redirect }.
 */
function world({ accounts, media = [], web = {}, onFetch }) {
  const db = { accounts: new Map(accounts.map((a) => [a.id, structuredClone(a)])), media: media.map((m) => ({ ...m })) }
  const fetched = []
  globalThis.fetch = async (input) => {
    const url = String(input)
    fetched.push(url)
    onFetch?.(url, db)
    let hit = web[url]
    let final = url
    if (hit?.redirect) {
      final = hit.redirect
      hit = web[final]
    }
    if (!hit || hit.status) return new Response('gone', { status: hit?.status ?? 404, headers: { 'content-type': 'text/html' } })
    const res = hit.html
      ? new Response(hit.html, { headers: { 'content-type': 'text/html', ...(hit.ours ? { 'x-deployment-id': 'psr2.abc' } : {}) } })
      : new Response(hit.bytes, { headers: { 'content-type': hit.type ?? 'image/png' } })
    Object.defineProperty(res, 'url', { value: final })
    return res
  }
  const pick = (a) => (a ? { profile: structuredClone(a.profile), client: a.client ?? null, archivedAt: a.archivedAt ?? null, id: a.id } : null)
  const prisma = {
    hlAccount: {
      findUnique: async ({ where }) => pick(where.id ? db.accounts.get(where.id) : [...db.accounts.values()].find((a) => a.clientId === where.clientId)),
      findUniqueOrThrow: async ({ where }) => pick(db.accounts.get(where.id)),
      findMany: async () => [...db.accounts.values()].filter((a) => !a.archivedAt).map(pick),
      update: async ({ where, data }) => {
        const a = db.accounts.get(where.id)
        if (data.profile) a.profile = structuredClone(data.profile)
        return pick(a)
      },
    },
    hlMedia: {
      create: async ({ data }) => {
        const row = { id: `m${db.media.length + 1}`, createdAt: new Date(), ...data }
        db.media.push(row)
        return { id: row.id, name: row.name, mimeType: row.mimeType, sizeBytes: row.sizeBytes, sourceUrl: row.sourceUrl, createdBy: row.createdBy, createdAt: row.createdAt }
      },
      findFirst: async ({ where }) => db.media.find((m) => m.id === where.id && m.accountId === where.accountId) ?? null,
    },
  }
  class HlInputError extends Error {}
  const stubs = {
    '@/lib/prisma': { prisma },
    './accounts': { readProfile: (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {}) },
    './http': { HlInputError },
    './twilio': { publicBase: () => HUB },
    './legal-links': { fillLegalLinksFromSite: async () => undefined },
    './number-request': { fileNumberVerification: async () => undefined },
    '@/lib/ghl-number/queue': { queueGhlRegistration: async () => undefined },
  }
  const cache = new Map()
  const logoMod = loadTs(join(root, 'src/lib/hl/logo.ts'), stubs, cache)
  const mediaMod = loadTs(join(root, 'src/lib/hl/media.ts'), stubs, cache)
  const siteMod = loadTs(join(root, 'src/lib/hl/client-site.ts'), stubs, cache)
  const logoOf = (id) => db.accounts.get(id).profile.logoUrl
  const rowOf = (url) => db.media.find((m) => url === `${HUB}/hl/media/${m.id}.${m.mimeType.split('/')[1].replace('jpeg', 'jpg')}`)
  return { ...logoMod, ...mediaMod, ...siteMod, db, fetched, logoOf, rowOf }
}

const account = (id, logoUrl, extra = {}) => ({ id, clientId: `c-${id}`, profile: { website: SITE, logoUrl, brandColor: '#1F4E8C' }, client: { siteUrl: SITE }, ...extra })
const copyUrl = (id) => `${HUB}/hl/media/${id}.png`

test('which logo to copy: links get copied, copies follow only the site they came from', async () => {
  const site = (logo) => async () => logo
  const loads = (...ok) => async (u) => ok.includes(u)
  const OLD = `${SITE}/assets/logo-OLD.png`
  const NEW = `${SITE}/assets/logo-NEW.png`
  // A link that loads is copied as it is; a dead one gives way to the logo on the site now (or none).
  assert.equal(await plan.logoToCopy({ url: OLD, copy: null, siteLogo: site(NEW), loads: loads(OLD) }), OLD)
  assert.equal(await plan.logoToCopy({ url: OLD, copy: null, siteLogo: site(NEW), loads: loads() }), NEW)
  assert.equal(await plan.logoToCopy({ url: OLD, copy: null, siteLogo: site(null), loads: loads() }), null)
  // A copy the Hub took by itself follows a new logo on the site; the same one, or none to go by, changes nothing.
  const auto = { sourceUrl: OLD, createdBy: plan.FROM_WEBSITE }
  assert.equal(await plan.logoToCopy({ url: copyUrl('a'), copy: auto, siteLogo: site(NEW), loads: loads(OLD) }), NEW)
  assert.equal(await plan.logoToCopy({ url: copyUrl('a'), copy: auto, siteLogo: site(OLD), loads: loads(OLD) }), null)
  assert.equal(await plan.logoToCopy({ url: copyUrl('a'), copy: auto, siteLogo: site(null), loads: loads() }), null)
  // One a person took from the site stays while what they chose is still there.
  const chosen = { sourceUrl: OLD, createdBy: 'ethan@leadgenisys.com' }
  assert.equal(await plan.logoToCopy({ url: copyUrl('b'), copy: chosen, siteLogo: site(NEW), loads: loads(OLD) }), null)
  assert.equal(await plan.logoToCopy({ url: copyUrl('b'), copy: chosen, siteLogo: site(NEW), loads: loads() }), NEW)
  // An upload never changes, and the site isn't even looked at.
  let looked = false
  const never = async () => ((looked = true), NEW)
  assert.equal(await plan.logoToCopy({ url: copyUrl('c'), copy: { sourceUrl: null, createdBy: 'alex@leadgenisys.com' }, siteLogo: never, loads: loads() }), null)
  assert.equal(looked, false)
})

test('the sweep turns a link to the site’s file into the Hub’s own copy, at form size', async () => {
  const LINK = `${SITE}/assets/logo-Ca0_l_F8.png`
  const w = world({ accounts: [account('a1', LINK)], web: { [`${SITE}`]: home(LINK), [LINK]: { bytes: bigLogo } } })
  assert.equal(await w.maybeFillLogos(), 1)
  const now = w.logoOf('a1')
  assert.match(now, /^https:\/\/hub\.test\/hl\/media\/m1\.png$/)
  const row = w.rowOf(now)
  assert.equal(row.sourceUrl, LINK)
  assert.equal(row.createdBy, plan.FROM_WEBSITE)
  const meta = await sharp(Buffer.from(row.content)).metadata()
  assert.ok(meta.width <= 640 && meta.height <= 320, `${meta.width}x${meta.height}`)
  assert.ok(row.sizeBytes < bigLogo.length / 2, `${row.sizeBytes} of ${bigLogo.length}`)
})

test('a dead link gives way to the logo on the site now; with none there, nothing changes', async () => {
  const DEAD = `${SITE}/assets/logo-BicKHvyp.png`
  const NOW = `${SITE}/assets/logo-CCCBawDH.png`
  const w = world({ accounts: [account('a1', DEAD), account('a2', DEAD, { client: { siteUrl: 'https://gone.org' }, profile: { website: 'https://gone.org', logoUrl: DEAD, brandColor: '#000000' } })], web: { [SITE]: home(NOW), [NOW]: { bytes: smallLogo } } })
  await w.maybeFillLogos()
  const row = w.rowOf(w.logoOf('a1'))
  assert.equal(row.sourceUrl, NOW)
  // A small logo is kept byte for byte.
  assert.deepEqual(Buffer.from(row.content), smallLogo)
  assert.equal(w.logoOf('a2'), DEAD)
})

test('a copy follows the site it came from when the logo there changes, and only then', async () => {
  const OLD = `${SITE}/assets/logo-OLD.png`
  const NEW = `${SITE}/assets/logo-NEW.png`
  const media = [{ id: 'm9', accountId: 'a1', name: 'logo.png', mimeType: 'image/png', sizeBytes: 10, content: smallLogo, sourceUrl: OLD, createdBy: plan.FROM_WEBSITE }]
  const same = world({ accounts: [account('a1', copyUrl('m9'))], media, web: { [SITE]: home(OLD), [OLD]: { bytes: smallLogo } } })
  assert.equal(await same.maybeFillLogos(), 0)
  assert.equal(same.logoOf('a1'), copyUrl('m9'))
  const moved = world({ accounts: [account('a1', copyUrl('m9'))], media, web: { [SITE]: home(NEW), [NEW]: { bytes: bigLogo } } })
  assert.equal(await moved.maybeFillLogos(), 1)
  assert.equal(moved.rowOf(moved.logoOf('a1')).sourceUrl, NEW)
})

test('what a person chose stays: an upload always, a picture from the site while it is still there', async () => {
  const OLD = `${SITE}/assets/logo-OLD.png`
  const NEW = `${SITE}/assets/logo-NEW.png`
  const media = [
    { id: 'm1', accountId: 'up', name: 'logo.png', mimeType: 'image/png', sizeBytes: 10, content: smallLogo, sourceUrl: null, createdBy: 'alex@leadgenisys.com' },
    { id: 'm2', accountId: 'picked', name: 'logo.png', mimeType: 'image/png', sizeBytes: 10, content: smallLogo, sourceUrl: OLD, createdBy: 'alex@leadgenisys.com' },
  ]
  const web = { [SITE]: home(NEW), [NEW]: { bytes: smallLogo }, [OLD]: { bytes: smallLogo } }
  const kept = world({ accounts: [account('up', copyUrl('m1')), account('picked', copyUrl('m2'))], media, web })
  assert.equal(await kept.maybeFillLogos(), 0)
  assert.equal(kept.logoOf('up'), copyUrl('m1'))
  assert.equal(kept.logoOf('picked'), copyUrl('m2'))
  // The site's new build no longer has what they picked: the one it shows now takes over.
  const gone = world({ accounts: [account('picked', copyUrl('m2'))], media, web: { ...web, [OLD]: { status: 404 } } })
  assert.equal(await gone.maybeFillLogos(), 1)
  assert.equal(gone.rowOf(gone.logoOf('picked')).sourceUrl, NEW)
})

test('a copy never follows a page we don’t host, or a client’s address that now goes elsewhere', async () => {
  const OLD = `${SITE}/assets/logo-OLD.png`
  const media = [{ id: 'm9', accountId: 'a1', name: 'logo.png', mimeType: 'image/png', sizeBytes: 10, content: smallLogo, sourceUrl: OLD, createdBy: plan.FROM_WEBSITE }]
  const OTHER = 'https://free.leadgenisys.com/logo.png'
  const churned = world({ accounts: [account('a1', copyUrl('m9'))], media, web: { [SITE]: { redirect: 'https://free.leadgenisys.com' }, 'https://free.leadgenisys.com': home(OTHER), [OTHER]: { bytes: smallLogo } } })
  assert.equal(await churned.maybeFillLogos(), 0)
  assert.equal(churned.logoOf('a1'), copyUrl('m9'))
  // A dead link of a client who left stays as it is (the page hides it): never Lead Genisys's own logo.
  const DEAD = `${SITE}/assets/logo-D.png`
  const left = world({ accounts: [account('a2', DEAD)], web: { [SITE]: { redirect: 'https://free.leadgenisys.com' }, 'https://free.leadgenisys.com': home(OTHER), [OTHER]: { bytes: smallLogo } } })
  assert.equal(await left.maybeFillLogos(), 0)
  assert.equal(left.logoOf('a2'), DEAD)
  const theirs = `${SITE}/images/partner-logo.png`
  const elsewhere = world({ accounts: [account('a1', copyUrl('m9'))], media, web: { [SITE]: home(theirs, false), [theirs]: { bytes: smallLogo } } })
  assert.equal(await elsewhere.maybeFillLogos(), 0)
  assert.equal(elsewhere.logoOf('a1'), copyUrl('m9'))
})

test('an SVG stays a link: it is never stored or served from the Hub', async () => {
  const SVG = `${SITE}/logo.svg`
  const w = world({ accounts: [account('a1', SVG)], web: { [SITE]: home(SVG), [SVG]: { bytes: svgLogo, type: 'image/svg+xml' } } })
  assert.equal(await w.maybeFillLogos(), 0)
  assert.equal(w.logoOf('a1'), SVG)
  assert.equal(w.db.media.length, 0)
})

test('one account’s trouble never stops the sweep for the rest', async () => {
  const LINK = `${SITE}/assets/logo-X.png`
  // a1 has no logo or colour yet, so the sweep fills it from the site first; the database refuses that copy.
  const w = world({ accounts: [account('a1', '', { profile: { website: SITE } }), account('a2', LINK)], web: { [SITE]: home(LINK), [LINK]: { bytes: smallLogo } } })
  const push = w.db.media.push.bind(w.db.media)
  let refused = false
  w.db.media.push = (...rows) => {
    if (!refused) {
      refused = true
      throw new Error('database is busy')
    }
    return push(...rows)
  }
  assert.equal(await w.maybeFillLogos(), 1)
  assert.equal(refused, true)
  assert.equal(w.logoOf('a1'), undefined)
  assert.match(w.logoOf('a2'), /^https:\/\/hub\.test\/hl\/media\//)
})

test('a logo someone sets while the sweep reads the site stays theirs', async () => {
  const LINK = `${SITE}/assets/logo-X.png`
  const THEIRS = copyUrl('m77')
  const w = world({
    accounts: [account('a1', LINK)],
    web: { [SITE]: home(LINK), [LINK]: { bytes: smallLogo } },
    onFetch: (url, db) => {
      if (url === LINK && db.media.length === 0) db.accounts.get('a1').profile.logoUrl = THEIRS
    },
  })
  await w.maybeFillLogos()
  assert.equal(w.logoOf('a1'), THEIRS)
})

test('a new sub-account and a logo typed in Settings both become copies; “find it on the website” still returns the site’s link', async () => {
  const LINK = `${SITE}/assets/logo-Z.png`
  const w = world({ accounts: [account('a1', '', { profile: { website: SITE } })], web: { [SITE]: home(LINK), [LINK]: { bytes: smallLogo } } })
  const found = await w.findSiteBrand(SITE)
  assert.equal(found.logo, LINK)
  const filled = await w.fillBrandFromSite('a1')
  assert.match(filled.logo, /^https:\/\/hub\.test\/hl\/media\//)
  assert.equal(w.logoOf('a1'), filled.logo)
  assert.equal(w.rowOf(filled.logo).createdBy, plan.FROM_WEBSITE)
  const typed = await w.keepLogo({ accountId: 'a1', url: LINK, website: SITE, by: 'ethan@leadgenisys.com' })
  assert.equal(w.rowOf(typed).createdBy, 'ethan@leadgenisys.com')
  assert.equal(w.rowOf(typed).sourceUrl, LINK)
  // A site that's down when it's typed: the link is kept, as before, and the sweep copies it later.
  assert.equal(await w.keepLogo({ accountId: 'a1', url: `${SITE}/assets/missing.png`, website: SITE, by: 'ethan@leadgenisys.com' }), `${SITE}/assets/missing.png`)
})

test('a new site takes over from a copy of the old site’s logo; an uploaded one stays', async () => {
  const OLD = 'https://oldsite.com/logo.png'
  const NEWSITE = 'https://acme-new.org'
  const NEW = `${NEWSITE}/assets/logo-N.png`
  const media = [
    { id: 'm1', accountId: 'a1', name: 'logo.png', mimeType: 'image/png', sizeBytes: 10, content: smallLogo, sourceUrl: OLD, createdBy: plan.FROM_WEBSITE },
    { id: 'm2', accountId: 'a2', name: 'logo.png', mimeType: 'image/png', sizeBytes: 10, content: smallLogo, sourceUrl: null, createdBy: 'alex@leadgenisys.com' },
  ]
  const web = { [NEWSITE]: home(NEW), [NEW]: { bytes: smallLogo } }
  const w = world({ accounts: [account('a1', copyUrl('m1'), { profile: { website: 'https://oldsite.com', logoUrl: copyUrl('m1'), brandColor: '#123456' } }), account('a2', copyUrl('m2'), { profile: { website: 'https://oldsite.com', logoUrl: copyUrl('m2'), brandColor: '#123456' } })], media, web })
  await w.syncClientSite('c-a1', NEWSITE, 'https://oldsite.com')
  await w.syncClientSite('c-a2', NEWSITE, 'https://oldsite.com')
  assert.equal(w.rowOf(w.logoOf('a1')).sourceUrl, NEW)
  assert.equal(w.logoOf('a2'), copyUrl('m2'))
})

test('a logo that won’t load is hidden on every page a customer sees, never a broken-image icon', () => {
  const read = (p) => readFileSync(join(root, p), 'utf8')
  for (const p of ['src/components/genisys-os/public-form.tsx', 'src/components/genisys-os/brand-bits.tsx', 'src/app/hl/w/[accountId]/page.tsx']) {
    assert.match(read(p), /<LogoImg\b/, p)
    assert.doesNotMatch(read(p), /<img\b[^>]*\blogo\b/i, p)
  }
  const widget = read('src/app/hl/widget.js/route.ts')
  assert.match(widget, /mark\.onerror = function/)
  assert.match(widget, /img\.onerror = function/)
  assert.match(read('src/components/genisys-os/logo-img.tsx'), /onError=\{\(\) => setDead\(src\)\}/)
})
