import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

// Which sites may be edited or published through the Hub (src/lib/hl/site-project.ts), with the database,
// Lovable and the live site as stand-ins.

const file = join(dirname(fileURLToPath(import.meta.url)), '..', 'src/lib/hl/site-project.ts')

const DEPLOYMENT = '830c8592-e3fe-5a21-ac9b-b53e56701e9c'

function load({ siteUrl = 'https://smith.org', published = true, project = 'lovp_smith123', live = 'lovp_smith123', serves = 'p1' } = {}) {
  const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const calls = { checked: 0 }
  const stubs = {
    '@/lib/prisma': { prisma: { client: { findUnique: async () => ({ siteUrl }) } } },
    '@/lib/hl/site-plan': { DEFAULT_TEMPLATE_PROJECT: 'template' },
    '@/lib/hl/widget-swap': { liveCode: async () => (calls.checked++, live === undefined ? null : { code: '', lovableId: live }) },
    '@/lib/seo/lovable-mcp': { lovableProjectPublic: async () => ({ isPublished: published, publicId: project, screenshotUrl: null }), lovableRestGet: async (p, d) => ({ status: d === DEPLOYMENT && p === serves ? 200 : 404, body: null }) },
  }
  const m = { exports: {} }
  const page = async () => new Response(null, { headers: serves ? { 'x-deployment-id': `psr2.${DEPLOYMENT}.1798509048.sig` } : {} })
  new Function('module', 'exports', 'require', 'fetch', outputText)(m, m.exports, (id) => stubs[id] ?? createRequire(file)(id), page)
  return { calls, why: (status) => m.exports.notLiveReason('c1', { projectId: 'p1', build: status ? { id: 'b1', status, messageId: null, threadId: null } : null }) }
}

test('a site Forge finished is live; one still being built or waiting for Publish is not, whatever the domain shows', async () => {
  const w = load()
  for (const s of ['published', 'connected']) assert.equal(await w.why(s), null)
  for (const s of ['awaiting_approval', 'declined', 'filling', 'building', 'waiting_on_lovable', 'built', 'held', 'publishing', 'connecting']) assert.match(await w.why(s), /isn’t live yet/, s)
  assert.equal(w.calls.checked, 0)
})

test('a failed build whose project is what the live site shows can be published', async () => {
  assert.equal(await load().why('failed'), null)
  assert.equal(await load({ live: null }).why('failed'), null, 'its preview image replaced by SEO work')
})

test('a failed build stays refused unless the live site is a version of this same project', async () => {
  assert.match(await load({ live: 'lovp_other999' }).why('failed'), /another Lovable project/)
  assert.match(await load({ live: null, serves: 'p2' }).why('failed'), /by hand in Lovable/)
  assert.match(await load({ live: null, serves: null }).why('failed'), /by hand in Lovable/)
  assert.match(await load({ published: false }).why('failed'), /isn’t published/)
  assert.match(await load({ siteUrl: null }).why('failed'), /No site link/)
})

test('a site from before Forge passes as it did: only a different project is refused', async () => {
  assert.equal(await load({ live: null }).why(null), null)
  assert.match(await load({ live: 'lovp_other999' }).why(null), /another Lovable project/)
})
