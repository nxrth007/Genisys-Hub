#!/usr/bin/env node
/**
 * Call the live Hub's API from Claude Code on Alex's computer, with no browser sign-in.
 *
 * The sign-in is "Claude access" (Hub → Settings → API tokens → Create full access), saved once
 * in %USERPROFILE%\.genisys\hub-session by the save command that page shows. It acts as the admin
 * who made it, so every route answers as it does in the browser. This script never prints it.
 *
 *   node scripts/hub.mjs claim ABCD-EFGH-JKMN-PQRS-TUVW   (once: saves new Claude access)
 *   node scripts/hub.mjs GET /api/clients/roster
 *   node scripts/hub.mjs POST /api/admin/widget-swap '{"clientIds":["cm..."]}'
 *   node scripts/hub.mjs PATCH /api/hl/accounts/<id> @body.json
 *   node scripts/hub.mjs POST /api/hl/accounts/<id>/media --file logo.png setLogo=1
 *
 * --file <path> sends the file as a form upload (field "file"), with any key=value after the
 * path as more fields: the last line above makes logo.png the Genisys OS logo, so every form
 * and the chat bubble show it.
 *
 * Prints the response body; exits 0 on a 2xx, 1 otherwise. GENISYS_HUB_URL points it elsewhere.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

const BASE = (process.env.GENISYS_HUB_URL || 'https://genisys-hub.onrender.com').replace(/\/+$/, '')
const FILE = process.env.GENISYS_HUB_SESSION_FILE || join(homedir(), '.genisys', 'hub-session')
const MAKE_ONE = 'In the Hub: Settings → API tokens → Create full access, then run: node scripts/hub.mjs claim <the one-time code it shows>.'

// `claim <code>`: save new Claude access from the one-time code Settings shows, straight into the file.
if ((process.argv[2] || '').toLowerCase() === 'claim') {
  const res = await fetch(`${BASE}/api/public/claude-access/claim`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({ code: process.argv.slice(3).join('') }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok || typeof data.cookie !== 'string' || !/^(__Secure-)?authjs\.session-token=\S+$/.test(data.cookie)) {
    console.error(`Not saved: ${data.error || `the Hub answered ${res.status}`}`)
    process.exit(1)
  }
  mkdirSync(dirname(FILE), { recursive: true })
  writeFileSync(FILE, data.cookie, { encoding: 'utf8', mode: 0o600 })
  console.log(`Saved the Claude access to ${FILE}.`)
  process.exit(0)
}

const [rawMethod, rawPath, ...rest] = process.argv.slice(2)
const method = (rawMethod || '').toUpperCase()
const USAGE = 'Usage: node scripts/hub.mjs <GET|POST|PATCH|PUT|DELETE> </api/...> [json | @file.json | --file <path> [key=value ...]]'
// `--file <path> [key=value ...]`: a form upload instead of a JSON body.
const fileAt = rest.indexOf('--file')
const upload = fileAt >= 0 ? { path: rest[fileAt + 1], fields: rest.filter((_, i) => i !== fileAt && i !== fileAt + 1) } : null
const bodyArg = upload ? undefined : rest[0]
if (upload && (!upload.path || upload.fields.some((f) => !/^[^=\s]+=/.test(f)))) {
  console.error(USAGE)
  process.exit(2)
}
// Git Bash turns a leading "/api/..." into "C:/Program Files/Git/api/...": take it back. "api/..." works too.
let path = rawPath || ''
const rewritten = /^[A-Za-z]:[\\/].*?([\\/]api[\\/].*)$/.exec(path)
if (rewritten) path = rewritten[1].replace(/\\/g, '/')
if (path && !path.startsWith('/')) path = `/${path}`
if (!['GET', 'POST', 'PATCH', 'PUT', 'DELETE'].includes(method) || !path.startsWith('/api/')) {
  console.error(USAGE)
  process.exit(2)
}

let cookie = ''
try {
  cookie = readFileSync(FILE, 'utf8').trim()
} catch {
  console.error(`No Claude access saved at ${FILE}. ${MAKE_ONE}`)
  process.exit(3)
}
if (!/^(__Secure-)?authjs\.session-token=\S+$/.test(cookie)) {
  console.error(`${FILE} doesn't hold Claude access. ${MAKE_ONE}`)
  process.exit(3)
}

let body
if (bodyArg !== undefined) body = bodyArg.startsWith('@') ? readFileSync(bodyArg.slice(1), 'utf8') : bodyArg
if (upload) {
  let bytes
  try {
    bytes = readFileSync(upload.path)
  } catch {
    console.error(`Can't read ${upload.path}.`)
    process.exit(2)
  }
  // fetch sets the multipart content-type (with its boundary) itself.
  body = new FormData()
  body.append('file', new Blob([bytes]), basename(upload.path))
  for (const f of upload.fields) body.append(f.slice(0, f.indexOf('=')), f.slice(f.indexOf('=') + 1))
}

const res = await fetch(BASE + path, {
  method,
  headers: { cookie, accept: 'application/json', origin: BASE, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
  body,
  redirect: 'manual',
})
const text = await res.text()
if (res.status === 401) console.error(`The Hub refused Claude access (401): it was revoked or ran out. ${MAKE_ONE}`)
else if (res.status >= 300 && res.status < 400) console.error(`The Hub redirected (${res.status}) to ${res.headers.get('location')}: that's a page, not an API route, or the sign-in was refused.`)
process.stdout.write(text.endsWith('\n') ? text : `${text}\n`)
process.exit(res.ok ? 0 : 1)
