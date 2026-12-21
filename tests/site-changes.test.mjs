import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// Sites → Changes Board (src/lib/site-changes/plan.ts): the pure rules for reading messages,
// matching senders to clients, turning Claude's answer into tickets and checking board edits.
// Nothing here reaches Gmail, GHL, Claude or a database.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')

function loadTs(absPath, cache = new Map()) {
  if (cache.has(absPath)) return cache.get(absPath)
  const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  })
  const m = { exports: {} }
  cache.set(absPath, m.exports)
  const localRequire = createRequire(pathToFileURL(absPath))
  const req = (id) => {
    const path = id.startsWith('@/') ? join(root, 'src', `${id.slice(2)}.ts`) : id.startsWith('.') ? join(dirname(absPath), `${id}.ts`) : null
    return path ? loadTs(path, cache) : localRequire(id)
  }
  new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
  return m.exports
}

const plan = loadTs(join(root, 'src/lib/site-changes/plan.ts'))

test('a reply keeps only the new words: quoted history, > lines and the signature go', () => {
  const body = [
    'Hi Alex,',
    '',
    'Can you change the phone number on the site to 603-555-0142?',
    '',
    'Thanks',
    'Rob',
    '-- ',
    'Rob Smith | Smith Roofing',
    '',
    'On Mon, Dec 15, 2026 at 9:02 AM Alex at Lead Genisys <alex@leadgenisys.com> wrote:',
    '> Hey Rob. We’ve got the first draft of your website ready',
  ].join('\r\n')
  assert.equal(plan.newPart(body), 'Hi Alex,\n\nCan you change the phone number on the site to 603-555-0142?\n\nThanks\nRob')
})

test('a reply from a phone drops "Sent from my iPhone" and what follows', () => {
  assert.equal(plan.newPart('Swap the logo for the attached one\n\nSent from my iPhone\n\nOn Dec 1 Alex wrote:\n> hi'), 'Swap the logo for the attached one')
})

test('an HTML-only email becomes readable text', () => {
  const html = '<html><head><style>p{color:red}</style></head><body><p>Please add &quot;Gutter cleaning&quot;</p><div>to services&nbsp;page</div></body></html>'
  assert.equal(plan.htmlToText(html).trim(), 'Please add "Gutter cleaning"\nto services page')
})

test('mailings, receipts and robots are skipped; a person is not', () => {
  assert.equal(plan.isAutomated({ from: 'Stripe <receipts@stripe.com>' }), true)
  assert.equal(plan.isAutomated({ from: 'noreply@somebank.com' }), true)
  assert.equal(plan.isAutomated({ from: 'news@shop.com' }), false)
  assert.equal(plan.isAutomated({ from: 'deals@shop.com', listUnsubscribe: '<mailto:u@shop.com>' }), true)
  assert.equal(plan.isAutomated({ from: 'x@y.com', precedence: 'bulk' }), true)
  assert.equal(plan.isAutomated({ from: 'x@y.com', autoSubmitted: 'auto-replied' }), true)
  assert.equal(plan.isAutomated({ from: 'x@y.com', autoSubmitted: 'no' }), false)
  assert.equal(plan.isAutomated({ from: 'Rob <rob.smith@gmail.com>' }), false)
  assert.equal(plan.isAutomated({ from: 'hello@smithroofing.com' }), false)
})

test('a sender matches one client by address or by the client’s own domain, never by free mail or two clients', () => {
  const index = plan.emailIndex([
    { clientId: 'c1', emails: ['Rob.Smith@gmail.com', null], siteUrl: 'https://www.smithroofing.org' },
    { clientId: 'c2', emails: ['office@acmepaint.com'], siteUrl: 'https://acme-paint.lovable.app' },
    { clientId: 'c3', emails: ['shared@gmail.com'], siteUrl: null },
    { clientId: 'c4', emails: ['shared@gmail.com', 'alex@leadgenisys.com'], siteUrl: null },
  ])
  assert.equal(plan.clientForEmail(index, 'Rob <rob.smith@gmail.com>'), 'c1')
  assert.equal(plan.clientForEmail(index, 'jane@smithroofing.org'), 'c1')
  assert.equal(plan.clientForEmail(index, 'bob@acmepaint.com'), 'c2')
  assert.equal(plan.clientForEmail(index, 'someone@gmail.com'), null)
  assert.equal(plan.clientForEmail(index, 'shared@gmail.com'), null)
  assert.equal(plan.clientForEmail(index, 'alex@leadgenisys.com'), null)
  assert.equal(plan.clientForEmail(index, 'x@acme-paint.lovable.app'), null)
})

test('an email from someone unknown needs a website word to be read', () => {
  assert.equal(plan.mentionsSite('can you swap the photo on the home page'), true)
  assert.equal(plan.mentionsSite('Lunch on Friday?'), false)
})

const item = {
  source: 'email',
  anchor: 'msg1',
  threadRef: 'thr1',
  clientId: null,
  fromLabel: 'Rob <rob@example.com>',
  receivedAt: '2026-12-20T14:00:00.000Z',
  subject: 'Website',
  body: 'Change the phone to 603-555-0142 and use the attached logo',
  earlier: [],
  attachments: [
    { name: 'logo.png', mime: 'image/png', gmail: { messageId: 'msg1', attachmentId: 'a1' } },
    { name: 'card.pdf', mime: 'application/pdf', gmail: { messageId: 'msg1', attachmentId: 'a2' } },
  ],
  team: false,
}

test('Claude’s answer becomes tickets: unsure ones dropped, attachments by number, the guess kept apart', () => {
  const answer = {
    clientId: 'c1',
    why: 'Phone and logo',
    changes: [
      { summary: 'Change phone number to (603) 555-0142', details: 'Header and footer', page: 'Whole site', kind: 'contact_info', quote: 'Change the phone to 603-555-0142', attachments: [], confidence: 0.95 },
      { summary: 'Use the new logo', details: 'Attachment 1', page: null, kind: 'design', quote: 'use the attached logo', attachments: [1, 1, 7], confidence: 0.9 },
      { summary: 'Maybe redo the colors', details: 'x', page: null, kind: 'design', quote: 'x', attachments: [], confidence: 0.2 },
    ],
  }
  const drafts = plan.draftsFrom(item, answer, new Set(['c1']))
  assert.equal(drafts.length, 2)
  assert.deepEqual(drafts.map((d) => d.sourceKey), ['email:msg1:0', 'email:msg1:1'])
  assert.equal(drafts[0].clientId, null)
  assert.equal(drafts[0].clientGuess, 'c1')
  assert.match(drafts[0].caution, /phone number/)
  assert.deepEqual(drafts[1].attachments.map((a) => a.name), ['logo.png'])
  assert.equal(drafts[1].caution, null)
  assert.match(drafts[0].original, /^Subject: Website\n\nChange the phone/)
})

test('a guess outside the client list, or for an already-matched sender, is dropped', () => {
  const answer = { clientId: 'nope', why: '', changes: [{ summary: 'Fix typo', details: 'x', page: null, kind: 'text', quote: 'x', attachments: [], confidence: 0.8 }] }
  assert.equal(plan.draftsFrom(item, answer, new Set(['c1']))[0].clientGuess, null)
  const matched = { ...item, clientId: 'c9' }
  const d = plan.draftsFrom(matched, { ...answer, clientId: 'c1' }, new Set(['c1']))[0]
  assert.equal(d.clientId, 'c9')
  assert.equal(d.clientGuess, null)
})

test('the business name, legal pages, domain and embeds need a person', () => {
  assert.ok(plan.cautionFor('business_name', ''))
  assert.ok(plan.cautionFor('legal', ''))
  assert.ok(plan.cautionFor('domain', ''))
  assert.ok(plan.cautionFor('form_or_chat', ''))
  assert.equal(plan.cautionFor('contact_info', 'new email address'), null)
  assert.equal(plan.cautionFor('text', 'fix typo'), null)
})

test('the prompt names the match, the earlier texts and the open tickets', () => {
  const t = plan.itemText({ ...item, source: 'text', subject: null, earlier: [{ from: 'agency', at: 'Dec 1', text: 'Your site is ready' }] }, 'Smith Roofing', [{ number: 4, summary: 'Add gutter cleaning' }])
  assert.match(t, /Sender matched to client: Smith Roofing/)
  assert.match(t, /Agency: Your site is ready/)
  assert.match(t, /#4: Add gutter cleaning/)
  assert.match(t, /1\. logo\.png \(image\/png\)/)
})

test('a scan is due once a day from 7 AM New York time; the first looks back 30 days', () => {
  const at = (iso) => Date.parse(iso)
  // 6:30 AM EST = 11:30 UTC; 7:05 AM EST = 12:05 UTC.
  assert.equal(plan.scanDue(null, at('2026-12-21T11:30:00Z')), false)
  assert.equal(plan.scanDue(null, at('2026-12-21T12:05:00Z')), true)
  assert.equal(plan.scanDue(at('2026-12-20T12:05:00Z'), at('2026-12-21T12:06:00Z')), true)
  assert.equal(plan.scanDue(at('2026-12-21T09:00:00Z'), at('2026-12-21T15:00:00Z')), false)
  const now = at('2026-12-21T12:00:00Z')
  assert.equal(plan.readFrom(null, now), now - 30 * plan.DAY_MS)
  assert.equal(plan.readFrom(now - 3 * plan.DAY_MS, now), now - 3 * plan.DAY_MS)
  assert.equal(plan.readFrom(now - 90 * plan.DAY_MS, now), now - 30 * plan.DAY_MS)
})

test('"ok", "thanks!" and emoji-only texts aren’t worth reading; a request is', () => {
  for (const s of ['ok', 'Thanks!', 'thank you so much', '👍', ' sounds good. ']) assert.equal(plan.trivialText(s), true, s)
  for (const s of ['ok can you change the phone number', 'Thanks, also add gutters']) assert.equal(plan.trivialText(s), false, s)
})

test('board edits: parking needs a reason, Lovable columns are Implement’s, blanks refused', () => {
  assert.equal(plan.checkPatch({ status: 'new' }, { status: 'parked' }).ok, false)
  const parked = plan.checkPatch({ status: 'new' }, { status: 'parked', parkReason: 'not_a_change' })
  assert.equal(parked.ok, true)
  assert.equal(parked.patch.parkReason, 'not_a_change')
  assert.equal(plan.checkPatch({ status: 'new' }, { status: 'working' }).ok, false)
  assert.equal(plan.checkPatch({ status: 'todo' }, { status: 'todo' }).ok, false)
  const reopened = plan.checkPatch({ status: 'parked' }, { status: 'todo' })
  assert.equal(reopened.ok, true)
  assert.equal(reopened.patch.parkReason, null)
  assert.equal(plan.checkPatch({ status: 'new' }, { summary: '   ' }).ok, false)
  assert.equal(plan.checkPatch({ status: 'new' }, {}).ok, false)
  assert.deepEqual(plan.checkPatch({ status: 'new' }, { clientId: 'c1' }).patch, { clientId: 'c1' })
})

test('a ticket added by hand needs a client and what to change', () => {
  assert.equal(plan.checkManual({ summary: 'x' }).ok, false)
  assert.equal(plan.checkManual({ clientId: 'c1', summary: ' ' }).ok, false)
  const ok = plan.checkManual({ clientId: 'c1', summary: 'Add  gutter   cleaning' })
  assert.equal(ok.ok, true)
  assert.equal(ok.t.summary, 'Add gutter cleaning')
  assert.equal(ok.t.details, 'Add gutter cleaning')
})

test('seen ids survive a round trip and old ones are pruned', () => {
  const now = Date.parse('2026-12-21T12:00:00Z')
  const seen = plan.readSeenIds(JSON.stringify({ a: now, b: now - 40 * plan.DAY_MS, c: 'x' }))
  assert.deepEqual(Object.keys(seen), ['a', 'b'])
  assert.deepEqual(Object.keys(plan.pruneSeenIds(seen, now)), ['a'])
  assert.deepEqual(plan.readSeenIds('nope'), {})
})
