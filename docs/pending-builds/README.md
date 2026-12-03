# Pending builds: Genisys Hub Bot → Claude Code

> **BILLING RULE (hard rule).** This work runs on Alex's **Claude Max plan only**. No direct Anthropic
> API calls with API keys, no API credit usage, and no code, env vars or Render jobs that call the
> Anthropic API, in the Hub, in a client repo, or anywhere else for this queue. Every API answer
> below repeats this rule as `billingRule`.

## How it works

1. **Genisys Hub Bot (Grok) is the filter.** When a client request is too heavy for a quick
   endpoint-level edit, it queues an entry: `POST /api/pending-builds`. The entry gets the next
   ticket number (`#001`, `#002`…) and status `pending`.
2. **Claude picks entries up only when Alex starts it by hand**, on Alex's own schedule. Nothing
   picks them up automatically: no cron, no weekly job, no Render job, no scheduled task.
   (Genisys Hub Bot may *read* the queue on its own schedule; that's reporting, not pickup.)
3. For each entry, Claude sets `in_progress`, opens a PR in the entry's `repoUrl`, then posts back
   on the entry (`PATCH /api/pending-builds/<ticket>`): what it built, the PR link, and any
   blockers or questions for Alex.
4. **Questions go through Genisys Hub Bot.** It passes Claude's `blockers` to Alex, then writes
   Alex's reply in `answers`. Claude reads them the next time Alex starts it.
5. **Claude does not merge unless Alex says so.** Once the PR is merged, Claude posts
   `merged: true` (the date defaults to now).
6. Genisys Hub Bot reads the entries (`GET /api/pending-builds`, with `?since=` for what's new) and
   reports back to Alex. If a client takes a request back, the bot sets status `canceled`.

## Where it lives

- Table `PendingBuild` in `prisma/schema.prisma`, migration `20261202200000_pending_builds`.
- Rules (checks, ticket numbers, ET times): `src/lib/pending-builds-plan.ts`, tested in `tests/pending-builds.test.mjs`.
- Routes: `src/app/api/pending-builds/route.ts` and `[id]/route.ts`. Staff only. Genisys Hub Bot's
  and Claude's full-access sign-ins (Settings → API tokens) both act as Alex, so both can use them.
- [`example-entry.json`](example-entry.json): one entry as the API returns it. **It's an example only; there's no such client or request.**

## An entry

| Field | Written by | What it holds |
|---|---|---|
| `id`, `ticket` (`#001`), `ticketNumber` | the Hub | set on creation, never reused |
| `clientName` | Genisys Hub Bot | the client's name |
| `repoUrl` | Genisys Hub Bot | `https://github.com/<owner>/<repo>` (`owner/repo` works too) |
| `request` | Genisys Hub Bot | what was asked for, in plain words |
| `clientQuote` | Genisys Hub Bot | the client's exact words, if it has them (optional) |
| `priority` | Genisys Hub Bot | `low` / `normal` (default) / `high` / `urgent` |
| `receivedAt` (+ `receivedAtEt`) | Genisys Hub Bot | when it came in; a time with no offset is read as ET (default: now) |
| `status` | Claude, and the bot for `canceled` / reopening | `pending` → `in_progress` → `built` (PR open, waiting for Alex) → `merged`; or `blocked`; or `canceled` |
| `cancelReason` | Genisys Hub Bot | why it was canceled (optional, only with `canceled`) |
| `builtSummary` | Claude | what was built |
| `prUrl` | Claude | `https://github.com/<owner>/<repo>/pull/<n>` |
| `merged`, `mergedAt` (+ `mergedAtEt`) | Claude | yes/no, and when |
| `blockers` | Claude | blockers or questions for Alex; send `null` once answered |
| `reportedAt` (+ `reportedAtEt`) | the Hub | when Claude last posted back (the bot's own changes never set it) |
| `answers`, `answeredAt` (+ `answeredAtEt`) | Genisys Hub Bot | Alex's replies to Claude's questions, and when they were written. Each PATCH replaces the text, so send every reply that still matters |

Rules the API enforces:
- `merged: true` sets status `merged` and needs `prUrl`. Status `blocked` needs `blockers`.
- A merged entry can't be canceled. A canceled entry takes no more work until it's reopened with status `pending`. Reopening clears `cancelReason`.
- `DELETE` works only on an entry Claude never posted on, still `pending` or `canceled`: a test or a mistake. Deleted ticket numbers aren't reused. A request the client takes back is `canceled`, not deleted, so there's a record.
- Unknown fields are refused, so a typo can't be silently ignored.
- A repeat of the same request within 10 minutes returns the first ticket (`duplicate: true`), unless that one was canceled.

## Genisys Hub Bot

It sends its sign-in the way it already does: the `GENISYS_HUB_API_TOKEN` secret, as the cookie
`__Secure-authjs.session-token`. Use the ticket number without `#` in a URL, since a `#` is cut off.

```sh
H="https://genisys-hub.onrender.com"; C="Cookie: __Secure-authjs.session-token=$GENISYS_HUB_API_TOKEN"; J="Content-Type: application/json"

# Queue a request (look the repo up first: GET /api/clients/repo-context → seo.repoFullName)
curl -s -X POST $H/api/pending-builds -H "$C" -H "$J" \
  -d '{"clientName":"…","repoUrl":"nxrth007/…","request":"…","clientQuote":"…","priority":"normal","receivedAt":"2026-12-02 15:04"}'

# What Claude posted since the last look (a time with no offset is ET)
curl -s "$H/api/pending-builds?since=2026-12-02T09:00" -H "$C"

# Relay Alex's answer to Claude's question on #7
curl -s -X PATCH $H/api/pending-builds/7 -H "$C" -H "$J" -d '{"answers":"Alex: use the blue from the logo."}'

# The client took it back (reopen later with {"status":"pending"})
curl -s -X PATCH $H/api/pending-builds/7 -H "$C" -H "$J" -d '{"status":"canceled","cancelReason":"Client changed their mind."}'

# Remove a test entry Claude never touched
curl -s -X DELETE $H/api/pending-builds/7 -H "$C"
```

## Claude, when Alex starts it

Claude uses `scripts/hub.mjs` on Alex's computer. From PowerShell, put the JSON in a file and pass
`@file.json`, because PowerShell 5.1 strips the quotes inside JSON arguments.

1. `node scripts/hub.mjs GET /api/pending-builds` lists every entry, open work first. By status:
   - `pending`: build it.
   - `in_progress`: an earlier run didn't finish. Look for its branch or PR in the repo, then finish it.
   - `blocked`, or `built` with a question in `blockers`: carry on only if `answeredAt` is later than
     `reportedAt` (Alex has answered). Otherwise it's still waiting on Alex.
   - `built`: check the PR on GitHub. If Alex merged it, post `merged: true` with the merge time as `mergedAt`.
   - `canceled`: build nothing. If its PR is still open, close it without merging and say so in `builtSummary`.
   - `merged`: nothing to do.
2. For each entry worked on:

```sh
node scripts/hub.mjs PATCH /api/pending-builds/7 '{"status":"in_progress","blockers":null}'
node scripts/hub.mjs PATCH /api/pending-builds/7 '{"status":"built","builtSummary":"…","prUrl":"https://github.com/nxrth007/…/pull/12"}'
node scripts/hub.mjs PATCH /api/pending-builds/7 '{"status":"blocked","blockers":"Question for Alex: …"}'
node scripts/hub.mjs PATCH /api/pending-builds/7 '{"merged":true}'   # only after Alex merged it, or said to
```
