import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const cache = new Map()

function loadTs(absPath) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    if (id.startsWith('.')) return loadTs(join(dirname(absPath), id.endsWith('.ts') ? id : `${id}.ts`))
    if (id.startsWith('@/')) return loadTs(join(root, 'src', id.slice(2).endsWith('.ts') ? id.slice(2) : `${id.slice(2)}.ts`))
    return localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  cache.set(absPath, m.exports)
  return m.exports
}

const { websiteForSite } = loadTs(join(root, 'src/lib/hl/site-website.ts'))
const { siteLink, automationPrefill } = loadTs(join(root, 'src/lib/automation-copy.ts'))

test('the site we built replaces the domain named at onboarding', () => {
  // RP Management HVAC: the texts linked their onboarding domain, which refuses connections.
  assert.equal(websiteForSite('https://hvacbyrpm.example/', 'https://rpmanagementhvac.example'), 'https://rpmanagementhvac.example')
  assert.equal(websiteForSite('', ' https://rpmanagementhvac.example '), 'https://rpmanagementhvac.example')
  // A site link saved without a scheme gets one.
  assert.equal(websiteForSite(undefined, 'rpmanagementhvac.example'), 'https://rpmanagementhvac.example/')
  assert.equal(websiteForSite('https://none.com/', 'https://mindful.example'), 'https://mindful.example')
})

test('a Website already on the built site is left as it is', () => {
  assert.equal(websiteForSite('https://rpmanagementhvac.example/', 'https://rpmanagementhvac.example'), null)
  assert.equal(websiteForSite('rpmanagementhvac.example', 'https://rpmanagementhvac.example/'), null)
  assert.equal(websiteForSite('https://www.rpmanagementhvac.example/', 'https://rpmanagementhvac.example'), null)
  // A deeper page on the site (a quote page) stays.
  assert.equal(websiteForSite('https://rpmanagementhvac.example/quote', 'https://rpmanagementhvac.example'), null)
})

test('no site linked: nothing changes', () => {
  assert.equal(websiteForSite('https://hvacbyrpm.example/', null), null)
  assert.equal(websiteForSite('https://hvacbyrpm.example/', ''), null)
})

test('a non-answer made into a domain is not a site', () => {
  assert.equal(siteLink('none.com'), '')
  assert.equal(siteLink('https://www.none.com/'), '')
  assert.equal(siteLink('N/A'), '')
  assert.equal(siteLink('none'), '')
  assert.equal(siteLink('nonestopplumbing.com'), 'https://nonestopplumbing.com/')
  assert.equal(siteLink('No-Limits-Roofing.com'), 'https://no-limits-roofing.com/')
  assert.equal(siteLink('aplusconstruction.org'), 'https://aplusconstruction.org/')
})

test('the board falls back past a non-answer domain to the next answer', () => {
  const src = { name: 'Mindful', contactName: 'Pat Doe', contactEmail: null, contactPhone: null, siteUrl: null, website: 'https://mindful-old.example' }
  const intake = { fullName: 'Pat Doe', businessName: 'Mindful', customerPhone: null, leadEmail: null, website: null, domainName: 'none.com' }
  assert.equal(automationPrefill({ ...src, intake }).quoteLink, 'https://mindful-old.example/')
  assert.equal(automationPrefill({ ...src, siteUrl: 'https://mindful.example', intake }).quoteLink, 'https://mindful.example/')
})
