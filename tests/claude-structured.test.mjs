import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import ts from 'typescript'

// structured() must put image blocks on the request for both providers.
// The HTTP client is a mock: nothing is sent, and the Vault is not read.

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const absPath = join(root, 'src/lib/seo/claude.ts')
const { outputText } = ts.transpileModule(readFileSync(absPath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
})
const m = { exports: {} }
const real = createRequire(pathToFileURL(absPath))
const req = (name) => {
  if (name === './secrets') return { requireSecret: async () => 'sk-ant-test-key-not-sent' }
  if (name === './retrieval') return { gatherEvidence: async () => { throw new Error('tests must not retrieve pages') } }
  return real(name)
}
new Function('module', 'exports', 'require', outputText)(m, m.exports, req)
const { ClaudeSession } = m.exports
const z = real('zod')

const IMAGES = [
  { label: 'Photo 1 (IMG_1.jpeg):', url: 'https://files.example.test/intake/IMG_1.jpeg?token=one' },
  { label: 'Photo 2 (IMG_2.jpeg):', url: 'https://files.example.test/intake/IMG_2.jpeg?token=two' },
]
const schema = z.object({ ok: z.literal(true) })

function sse(events) {
  return events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('')
}

function messageStart() {
  return {
    type: 'message_start',
    message: {
      id: 'msg_test',
      type: 'message',
      role: 'assistant',
      content: [],
      model: 'claude-opus-5-5',
      stop_reason: null,
      stop_sequence: null,
      usage: { input_tokens: 20, output_tokens: 1 },
    },
  }
}

function textReply() {
  return sse([
    messageStart(),
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '{"ok":true}' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ])
}

function toolReply() {
  return sse([
    messageStart(),
    { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_test', name: 'emit_result', input: {} } },
    { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"ok":true}' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ])
}

/** A fetch that records the JSON body and answers with a canned SSE stream. */
function capturingFetch(reply) {
  const calls = []
  const fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init)
    calls.push({ url: request.url, body: JSON.parse(await request.text()) })
    return new Response(reply(), { status: 200, headers: { 'content-type': 'text/event-stream' } })
  }
  return { fetch, calls }
}

function assertImagesInPayload(body, images) {
  const content = body.messages?.[0]?.content
  assert.ok(Array.isArray(content), 'the user message is a content array')
  assert.equal(content[0]?.type, 'text', 'context stays first')
  assert.equal(content.at(-1)?.type, 'text', 'the task stays last')
  assert.equal(content.at(-1)?.text, 'describe each photo')
  const middle = content.slice(1, -1)
  assert.equal(middle.length, images.length * 2, 'each photo is a label and an image block')
  images.forEach((img, i) => {
    assert.equal(middle[i * 2]?.type, 'text')
    assert.equal(middle[i * 2]?.text, img.label)
    assert.equal(middle[i * 2 + 1]?.type, 'image')
    assert.equal(middle[i * 2 + 1]?.source?.type, 'url')
    assert.equal(middle[i * 2 + 1]?.source?.url, img.url)
  })
  assert.equal(content.filter((b) => b.type === 'image').length, images.length)
}

async function ask(provider, fetchImpl, images) {
  const session = await ClaudeSession.open({
    model: 'claude-opus-5-5',
    budgetUsd: 4,
    provider,
    fetch: fetchImpl,
  })
  const out = await session.structured({
    label: 'site one-shot',
    system: 'Fill the brief.',
    context: 'the dossier',
    task: 'describe each photo',
    schema,
    effort: 'high',
    ...(images ? { images } : {}),
  })
  assert.deepEqual(out, { ok: true })
}

test('structured() sends each image on the Anthropic path and on the MWAPI path', async () => {
  const anthropic = capturingFetch(textReply)
  await ask('anthropic', anthropic.fetch, IMAGES)
  assert.equal(anthropic.calls.length, 1)
  assert.match(anthropic.calls[0].url, /^https:\/\/api\.anthropic\.com\/v1\/messages/)
  assertImagesInPayload(anthropic.calls[0].body, IMAGES)

  const mwapi = capturingFetch(toolReply)
  await ask('mwapi', mwapi.fetch, IMAGES)
  assert.equal(mwapi.calls.length, 1, 'a shape miss would retry; one call means the tool result was accepted')
  assert.match(mwapi.calls[0].url, /^https:\/\/api\.mwapi\.dev\/v1\/messages/)
  assertImagesInPayload(mwapi.calls[0].body, IMAGES)
  assert.equal(mwapi.calls[0].body.tool_choice?.name, 'emit_result')
})

test('structured() adds no image blocks when none were passed', async () => {
  const anthropic = capturingFetch(textReply)
  await ask('anthropic', anthropic.fetch)
  const content = anthropic.calls[0].body.messages[0].content
  assert.deepEqual(content.map((b) => b.type), ['text', 'text'])
  assert.equal(content.some((b) => b.type === 'image'), false)

  const mwapi = capturingFetch(toolReply)
  await ask('mwapi', mwapi.fetch, [])
  const again = mwapi.calls[0].body.messages[0].content
  assert.deepEqual(again.map((b) => b.type), ['text', 'text'])
  assert.equal(again.some((b) => b.type === 'image'), false)
})
