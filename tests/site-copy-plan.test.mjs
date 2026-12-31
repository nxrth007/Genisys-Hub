import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

// Transpile a src module; relative imports load the neighbouring .ts file (type-only imports vanish).
const cache = new Map()
function loadTs(absPath) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const req = (name) => {
    if (name.startsWith('./')) return loadTs(join(dirname(absPath), `${name.slice(2)}.ts`))
    throw new Error(`Unexpected dependency: ${name}`)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  cache.set(absPath, m.exports)
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/hl/site-plan.ts'))
const copy = loadTs(join(root, 'src/lib/hl/site-copy-plan.ts'))
const embed = loadTs(join(root, 'src/components/genisys-os/embed.ts'))

const ORIGIN = 'https://genisys-hub.onrender.com'
const kit = (form, chatId, account) => {
  const quote = { id: form, kind: 'form', name: 'Website Quote Form' }
  const chat = { id: chatId, kind: 'chat', name: 'Website Chat Widget' }
  return { formId: quote.id, formEmbed: embed.embedCode(ORIGIN, quote), chatId: chat.id, chatEmbed: embed.embedCode(ORIGIN, chat), workEmbed: embed.workEmbedCode(ORIGIN, account) }
}

function facts(over = {}) {
  return {
    clientName: 'Resurrection spray foam and remodeling',
    legalName: 'Resurrection Spray Foam and Remodeling',
    businessName: 'Resurrection Spray Foam and Remodeling',
    ownerName: 'Diego Hinojosa Rodriguez',
    phone: plan.phoneParts('(870) 840-6875'),
    phoneSource: 'own',
    email: 'old@example.com',
    address: '600 W College Ave, Clarksville, TX 75426',
    cities: 'Clarksville TX, Paris TX',
    timeZoneAnswer: 'Central',
    timeZoneHint: 'Central',
    currentWebsite: '',
    domain: null,
    about: 'Spray foam insulation and remodeling',
    mainServices: 'Spray foam insulation',
    whyChooseYou: 'Family owned',
    promotions: '',
    brandColors: 'Red and black',
    faqs: '',
    yearStarted: '',
    licenseInfo: '',
    socialLinks: [],
    gbpLink: null,
    gbpReviewLink: null,
    gbpPlaceId: null,
    reviewsUrl: 'https://os.leadgenisys.com/api/public/site-reviews/cmxodcc3n02aa3kpef0ffw4b4',
    photos: [],
    skipped: [],
    ...over,
  }
}

function fill(over = {}) {
  return {
    legalName: 'Resurrection Spray Foam and Remodeling',
    displayName: 'Resurrection Spray Foam and Remodeling',
    cityState: 'Clarksville, TX',
    fullAddress: '600 W College Ave, Clarksville, TX 75426',
    serviceAreaSummary: 'Clarksville and Paris in Northeast Texas',
    serviceAreaList: ['Clarksville, TX', 'Paris, TX'],
    timeZone: 'Central',
    yearStarted: '',
    experienceLine: '',
    licenseLine: '',
    about: 'A family-owned spray foam and remodeling business.',
    whyChooseUs: ['Family-owned business'],
    promo: '',
    extraFacts: [],
    brandColors: 'Red and black',
    colorDirection: 'Black header, red buttons.',
    trade: 'spray foam insulation',
    regionContext: 'hot, humid summers',
    heroHeadline: 'Spray Foam Insulation in Clarksville',
    heroCopy: 'Family-owned spray foam and remodeling.',
    heroImage: 'spray foam between wall studs',
    primaryCta: 'Request an Estimate',
    services: [{ name: 'Spray Foam Insulation', note: '' }],
    photos: [],
    aiImageScenes: 'cured spray foam in an attic',
    mapInstructions: 'Center near Clarksville, TX.',
    faqs: [{ question: 'What areas do you serve?', answer: 'Clarksville and Paris.' }],
    blogTopics: Array.from({ length: 9 }, (_, i) => `Topic ${i + 1}`),
    tradeClaimRules: [],
    notes: [],
    ...over,
  }
}

// The old site's one-shot, as Forge sent it, and the new client's.
const OLD = plan.buildOneShot(facts(), fill(), kit('oldform0000000000000001', 'oldchat0000000000000001', 'oldacct0000000000000001'), { shown: [] })
const NEW = plan.buildOneShot(
  facts({ cities: 'West Point MS, Starkville MS', legalName: 'Southern X Customs LLC', businessName: 'Southern X Customs', ownerName: 'Joshua Coker', phone: plan.phoneParts('(662) 295-6113'), email: 'new@example.com', address: '142 Meadowbrook Dr, West Point, MS 39773', gbpLink: 'https://share.google/abc' }),
  fill({
    legalName: 'Southern X Customs LLC',
    displayName: 'Southern X Customs',
    cityState: 'West Point, MS',
    fullAddress: '142 Meadowbrook Dr, West Point, MS 39773',
    serviceAreaSummary: 'West Point, Starkville and Columbus in Mississippi',
    // Paris, TX stands in for a town both businesses serve.
    serviceAreaList: ['West Point, MS', 'Starkville, MS', 'Paris, TX'],
    heroHeadline: 'Window Tinting in West Point',
    heroCopy: 'Window tinting for cars, homes and businesses.',
    services: [{ name: 'Window Tinting', note: '' }],
    mapInstructions: 'Center near West Point, MS.',
    faqs: [{ question: 'What areas do you serve?', answer: 'West Point, Starkville and Paris.' }],
  }),
  kit('newform0000000000000001', 'newchat0000000000000001', 'newacct0000000000000001'),
  { shown: [] },
)

test('copiedSiteFrom reads the old business from the one-shot its site was built with', () => {
  const old = copy.copiedSiteFrom(OLD, { domains: ['https://www.resurrectionremodeling.org', 'https://diego-home-quote-hub.lovable.app', null], names: ['Resurrection spray foam and remodeling'] })
  assert.equal(old.name, 'Resurrection Spray Foam and Remodeling')
  // The name on file differs only in case: listed once.
  assert.deepEqual(old.names, ['Resurrection Spray Foam and Remodeling'])
  assert.equal(old.owner, 'Diego Hinojosa Rodriguez')
  assert.deepEqual(old.phones, ['(870) 840-6875', '+18708406875'])
  assert.deepEqual(old.emails, ['old@example.com'])
  assert.equal(old.address, '600 W College Ave, Clarksville, TX 75426')
  // The prompt said "this website"; the live domain comes from the row, without www, and Lovable's address is skipped.
  assert.deepEqual(old.domains, ['resurrectionremodeling.org'])
  assert.deepEqual(old.places, ['Clarksville, TX', 'Paris, TX'])
  assert.deepEqual(old.ids.sort(), ['oldacct0000000000000001', 'oldchat0000000000000001', 'oldform0000000000000001'])
})

test('withCopiedSite puts the cleanup before section 1 and one more line on the final check', () => {
  const old = copy.copiedSiteFrom(OLD, { domains: ['resurrectionremodeling.org'] })
  const out = copy.withCopiedSite(NEW, old)
  const zero = out.indexOf("## 0. THIS PROJECT IS ANOTHER CLIENT'S FINISHED SITE")
  assert.ok(zero > 0 && zero < out.indexOf('## 1. BUSINESS INFORMATION'), 'section 0 sits before section 1')
  assert.ok(out.startsWith('# LOVABLE ONE-SHOT — Southern X Customs LLC\n'), 'the title (Forge finds a sent one-shot by its start) is unchanged')
  // Everything the plain one-shot had is still there, in order.
  assert.equal(out.replace(/\n## 0\.[\s\S]*?(?=\n## 1\.)/, '').replace(/\n\d+\. Nothing of [^\n]*/, ''), NEW.trimEnd() + '\n')
  assert.match(out, /delete every file in src\/content\/blog\/ except \.gitkeep, and set src\/content\/seo\/pages\.json to \{\}/)
  assert.match(out, /remove the Sitemap line naming resurrectionremodeling\.org from public\/robots\.txt/)
  assert.match(out, /In AGENTS\.md, replace the line naming resurrectionremodeling\.org/)
  const ids = /^- Their quote form, chat widget and recent-work feed: the ids (.+) belong to Resurrection Spray Foam and Remodeling\. Replace them everywhere with the ones in sections 3, 4 and 5\.$/m.exec(out)
  assert.ok(ids, 'the old ids are named')
  for (const id of ['oldform0000000000000001', 'oldchat0000000000000001', 'oldacct0000000000000001']) assert.ok(ids[1].includes(`"${id}"`), id)
  for (const id of ['newform0000000000000001', 'newchat0000000000000001', 'newacct0000000000000001']) assert.ok(!ids[1].includes(id), id)
  // The GBP link adds the reviews line as 16, so the copy's line is 17 and ends the prompt.
  assert.match(out, /\n16\. Google Reviews:[^\n]*\n17\. Nothing of Resurrection Spray Foam and Remodeling is left: [^\n]*\n$/)
  // A town the new business also serves isn't one to remove; the old one's own are.
  const search = out.slice(out.indexOf('When you\'re done, search'))
  assert.match(search, /"Clarksville, TX"/)
  assert.doesNotMatch(search.split('\n')[0], /"Paris, TX"/)
  assert.match(search, /"Diego Hinojosa Rodriguez"/)
  assert.match(search, /"\(870\) 840-6875", "\+18708406875"/)
  assert.doesNotMatch(out, /\{\{[A-Z_]+\}\}|\[\/?IF\b/)
})

test('without a domain on file the copy still blanks the old site settings', () => {
  const out = copy.withCopiedSite(NEW, copy.copiedSiteFrom(OLD))
  assert.match(out, /- Their settings: in src\/content\/seo\.config\.json put the new business's name and set siteUrl to ""/)
  assert.doesNotMatch(out, /robots\.txt/)
  // Without a GBP link the final check has 15 lines, so the copy's is 16.
  const plain = plan.buildOneShot(facts({ legalName: 'Other Co' }), fill({ legalName: 'Other Co', displayName: 'Other Co' }), kit('f0000000000000000000001', 'c0000000000000000000001', 'a0000000000000000000001'), { shown: [] })
  assert.match(copy.withCopiedSite(plain, copy.copiedSiteFrom(OLD)), /\n15\. [^\n]*\n16\. Nothing of Resurrection Spray Foam and Remodeling is left/)
})

test('a one-shot not shaped the way Forge writes it never goes out without its cleanup', () => {
  const old = copy.copiedSiteFrom(OLD)
  assert.throws(() => copy.withCopiedSite('# LOVABLE ONE-SHOT — X\n\nno sections', old), /no section 1/)
  assert.throws(() => copy.withCopiedSite('# LOVABLE ONE-SHOT — X\n\n## 1. BUSINESS INFORMATION — USE THESE DETAILS EXACTLY\n', old), /no final check/)
  assert.throws(() => copy.copiedSiteFrom('no title'), /no title line/)
})

test('copySourceProblem: only another client’s finished Forge site', () => {
  const ok = { sameClient: false, status: 'connected', projectId: 'p1', prompt: '# LOVABLE ONE-SHOT — X', isTemplate: false }
  assert.equal(copy.copySourceProblem(ok), null)
  for (const status of ['built', 'held', 'published', 'connecting']) assert.equal(copy.copySourceProblem({ ...ok, status }), null)
  assert.match(copy.copySourceProblem({ ...ok, sameClient: true }), /this client’s own site/)
  assert.match(copy.copySourceProblem({ ...ok, status: null, projectId: null }), /never built/)
  assert.match(copy.copySourceProblem({ ...ok, isTemplate: true }), /template/)
  assert.match(copy.copySourceProblem({ ...ok, status: 'building' }), /isn’t finished/)
  assert.match(copy.copySourceProblem({ ...ok, prompt: null }), /no one-shot/)
})

test('siteHost keeps a real domain and skips Lovable and Render addresses', () => {
  assert.equal(copy.siteHost('https://www.Acme.com/path'), 'acme.com')
  assert.equal(copy.siteHost('acme.org'), 'acme.org')
  assert.equal(copy.siteHost('https://diego-home-quote-hub.lovable.app'), null)
  assert.equal(copy.siteHost('https://id-preview--x.lovableproject.com'), null)
  assert.equal(copy.siteHost('https://genisys-hub.onrender.com'), null)
  assert.equal(copy.siteHost('this website'), null)
  assert.equal(copy.siteHost(null), null)
})
