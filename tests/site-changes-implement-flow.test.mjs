import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// The Changes Board's Implement (src/lib/site-changes/implement.ts) end to end, with Lovable,
// GitHub, Claude and the database as stand-ins: draft → send → Lovable working → GitHub check →
// publish, and the presses it refuses. Nothing here reaches the network.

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


const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

function world(o = {}) {
  const tickets = new Map()
  const add = (t) =>
    tickets.set(t.id, {
      number: tickets.size + 1,
      status: 'todo',
      kind: 'services',
      clientId: 'c1',
      summary: 'Add gutter guards to services',
      details: 'Add a Gutter guards card on Services',
      page: 'Services',
      quote: 'we also do gutter guards now',
      original: 'we also do gutter guards now',
      caution: null,
      attachments: [],
      history: [],
      implement: null,
      ...t,
    })
  add({ id: 't1', attachments: [{ name: 'logo.png', mime: 'image/png', gmail: { messageId: 'm1', attachmentId: 'a1' } }, { name: 'job.jpg', mime: 'image/jpeg', url: 'https://ghl.test/job.jpg' }, { name: 'card.pdf', mime: 'application/pdf', gmail: { messageId: 'm1', attachmentId: 'a2' } }] })
  add({ id: 't2' })
  add({ id: 't3', kind: 'domain' })
  const client = { id: 'c1', name: 'Smith Roofing', siteUrl: 'https://smithroofing.org', seoSite: { repoFullName: 'nxrth007/smith', defaultBranch: 'main' } }
  const statusOk = (t, s) => s === undefined || (typeof s === 'string' ? t.status === s : s.in ? s.in.includes(t.status) : true)
  const prisma = {
    siteChangeTicket: {
      findUnique: async ({ where }) => {
        const t = tickets.get(where.id)
        return t ? { ...t, client: t.clientId ? client : null } : null
      },
      findMany: async ({ where }) =>
        [...tickets.values()].filter((t) => (!where.clientId || t.clientId === where.clientId) && (!where.id?.not || t.id !== where.id.not) && statusOk(t, where.status)),
      updateMany: async ({ where, data }) => {
        const t = tickets.get(where.id)
        if (!t || !statusOk(t, where.status)) return { count: 0 }
        Object.assign(t, data)
        return { count: 1 }
      },
      update: async ({ where, data }) => Object.assign(tickets.get(where.id), data),
    },
  }
  const calls = { sent: [], published: 0, log: [], claudeTask: null }
  let agent = { state: 'working', note: null, credits: null, previewUrl: null }
  let head = A
  const stubs = {
    '@/lib/prisma': { prisma },
    '@/lib/hl/site-project': {
      siteProject: async () => (o.noProject ? null : { projectId: 'proj-1', build: { id: 'b1', status: o.buildStatus ?? 'published', messageId: null, threadId: null } }),
      // Its own rules: tests/site-project.test.mjs.
      notLiveReason: async (_id, { build }) => (['published', 'connected'].includes(build.status) ? null : 'Their site isn’t live yet.'),
    },
    '@/lib/hl/site-request': { logSiteRequest: async (_id, line) => calls.log.push(line) },
    '@/lib/seo/claude': {
      FatalClaudeError: class extends Error {},
      ClaudeSession: {
        open: async () => ({
          spentUsd: 0.03,
          structured: async (q) => {
            calls.claudeTask = q.task
            return { instruction: 'On the Services page, add a card “Gutter guards”. When done, list the files you changed.', questions: o.questions ?? [] }
          },
        }),
      },
    },
    '@/lib/seo/github': {
      getBranchHead: async () => ({ sha: head }),
      compareCommits: async (_r, base, h) => ({ status: 'ahead', files: base === A && h === B ? ['src/routes/services.tsx', 'package.json'] : [] }),
    },
    '@/lib/seo/lovable-mcp': {
      lovableMcpSend: async (projectId, text) => {
        calls.sent.push({ projectId, text })
        return { messageId: `msg-${calls.sent.length}`, threadId: 'main', status: 'queued' }
      },
      lovableMcpAgentState: async () => agent,
      lovableMcpDeploy: async () => {
        calls.published++
        return { url: 'https://smith.lovable.app', deploymentId: 'dep-1', status: 'completed', detail: '' }
      },
    },
    '@/lib/tracker/token': { linkSecret: () => 'a-secret-of-enough-length' },
    './board': { ticketView: async (id) => ({ id, status: tickets.get(id).status }) },
  }
  const im = loadTs(join(root, 'src/lib/site-changes/implement.ts'), stubs)
  return {
    im,
    tickets,
    calls,
    setAgent: (a) => (agent = { note: null, credits: null, previewUrl: null, ...a }),
    setHead: (h) => (head = h),
  }
}

const state = (w, id) => JSON.parse(JSON.stringify(w.tickets.get(id).implement))

test('draft → send → Lovable working → done with GitHub showing the change → publish', async () => {
  const w = world()
  const d = await w.im.draftForLovable('t1', 'Alex')
  assert.equal(d.ok, true)
  // Emailed picture: a signed Hub link; texted photo: GHL's link; a PDF: named only.
  assert.match(w.calls.claudeTask, /- logo\.png: https:\/\/genisys-hub\.onrender\.com\/api\/public\/site-change-file\/t1\/0\?e=\d+&s=/)
  assert.match(w.calls.claudeTask, /- job\.jpg: https:\/\/ghl\.test\/job\.jpg/)
  assert.match(w.calls.claudeTask, /Other files.*card\.pdf/)
  assert.match(state(w, 't1').draft.text, /Gutter guards/)
  assert.equal(w.tickets.get('t1').status, 'todo')

  assert.equal((await w.im.sendToLovable('t1', { instruction: 'x' }, 'Alex')).status, 400)
  const s = await w.im.sendToLovable('t1', { instruction: state(w, 't1').draft.text }, 'Alex')
  assert.equal(s.ok, true)
  assert.equal(w.tickets.get('t1').status, 'working')
  assert.equal(w.calls.sent[0].projectId, 'proj-1')
  assert.match(w.calls.log[0], /sent Lovable change #1 from the Changes Board \(message msg-1\)/)
  assert.equal(state(w, 't1').sends[0].baseSha, A)

  // Another change for the same site waits its turn.
  const busy = await w.im.sendToLovable('t2', { instruction: 'Change the hours to 8 to 5.' }, 'Alex')
  assert.equal(busy.status, 409)
  assert.match(busy.error, /#1/)

  await w.im.checkTicket('t1')
  assert.equal(w.tickets.get('t1').status, 'working')

  w.setAgent({ state: 'done', note: 'Added the Gutter guards card.', credits: 1.4 })
  w.setHead(B)
  await w.im.checkTicket('t1')
  assert.equal(w.tickets.get('t1').status, 'review')
  const g = state(w, 't1').github
  assert.equal(g.status, 'changed')
  assert.deepEqual(g.files, ['src/routes/services.tsx'])
  assert.deepEqual(g.noise, ['package.json'])
  assert.match(w.tickets.get('t1').history.at(-1).what, /Lovable finished \(1\.4 credits\)/)

  const p = await w.im.publishTicket('t1', 'Alex')
  assert.equal(p.ok, true)
  assert.equal(w.calls.published, 1)
  assert.equal(w.tickets.get('t1').status, 'done')
  assert.equal(state(w, 't1').published.deploymentId, 'dep-1')
  assert.match(w.calls.log.at(-1), /published change #1/)
})

test('Lovable says done but GitHub shows nothing yet: Checking GitHub, then the commit arrives', async () => {
  const w = world()
  await w.im.sendToLovable('t2', { instruction: 'Change the hours to 8 to 5.' }, 'Alex')
  w.setAgent({ state: 'done', note: 'Changed the hours.' })
  await w.im.checkTicket('t2')
  assert.equal(w.tickets.get('t2').status, 'review')
  assert.equal(state(w, 't2').github.status, 'pending')
  w.setHead(B)
  await w.im.checkTicket('t2')
  assert.equal(state(w, 't2').github.status, 'changed')
})

test('Lovable stops: back to To do with the reason, nothing published', async () => {
  const w = world()
  await w.im.sendToLovable('t2', { instruction: 'Change the hours to 8 to 5.' }, 'Alex')
  w.setAgent({ state: 'stopped', note: 'Out of credits' })
  await w.im.checkTicket('t2')
  assert.equal(w.tickets.get('t2').status, 'todo')
  assert.match(state(w, 't2').problem.what, /Out of credits/)
  assert.equal((await w.im.publishTicket('t2', 'Alex')).status, 409)
  assert.equal(w.calls.published, 0)
})

test('refused: a domain change, a site that isn’t live, no Lovable project', async () => {
  const w = world()
  assert.equal((await w.im.draftForLovable('t3', 'Alex')).status, 409)
  assert.equal((await w.im.sendToLovable('t3', { instruction: 'Connect smith.com please.' }, 'Alex')).status, 409)
  const notLive = world({ buildStatus: 'built' })
  const r = await notLive.im.sendToLovable('t2', { instruction: 'Change the hours to 8 to 5.' }, 'Alex')
  assert.equal(r.status, 409)
  assert.match(r.error, /isn’t live/)
  assert.equal(notLive.calls.sent.length, 0)
  const none = world({ noProject: true })
  assert.equal((await none.im.sendToLovable('t2', { instruction: 'Change the hours to 8 to 5.' }, 'Alex')).status, 409)
})
