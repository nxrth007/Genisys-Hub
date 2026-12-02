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
3. For each entry, Claude sets `in_progress`, opens a PR in the entry's `repoUrl`, then posts back
   on the entry (`PATCH /api/pending-builds/<ticket>`): what it built, the PR link, and any
   blockers or questions for Alex.
4. **Claude does not merge unless Alex says so.** Once the PR is merged, Claude posts
   `merged: true` (the date defaults to now).
5. Genisys Hub Bot reads the entries (`GET /api/pending-builds`) and reports back to Alex.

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
| `status` | Claude | `pending` → `in_progress` → `built` (PR open, waiting for Alex) → `merged`, or `blocked` |
| `builtSummary` | Claude | what was built |
| `prUrl` | Claude | `https://github.com/<owner>/<repo>/pull/<n>` |
| `merged`, `mergedAt` (+ `mergedAtEt`) | Claude | yes/no, and when |
| `blockers` | Claude | blockers or questions for Alex; send `null` once answered |
| `reportedAt` (+ `reportedAtEt`) | the Hub | when Claude last posted back |

Rules the API enforces: `merged: true` sets status `merged` and needs `prUrl`. Status `blocked`
needs `blockers`. Unknown fields are refused, so a typo can't be silently ignored. A repeat of the same
request within 10 minutes returns the first ticket (`duplicate: true`).

## Calls

**Genisys Hub Bot** sends its sign-in the way it already does (the `GENISYS_HUB_API_TOKEN` secret, as
the cookie `__Secure-authjs.session-token`):

```sh
curl -s -X POST https://genisys-hub.onrender.com/api/pending-builds \
  -H "Cookie: __Secure-authjs.session-token=$GENISYS_HUB_API_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"clientName":"…","repoUrl":"https://github.com/nxrth007/…","request":"…","clientQuote":"…","priority":"normal"}'

curl -s "https://genisys-hub.onrender.com/api/pending-builds?status=built,blocked,merged" \
  -H "Cookie: __Secure-authjs.session-token=$GENISYS_HUB_API_TOKEN"
```

**Claude**, on Alex's computer, uses `scripts/hub.mjs`. Use the ticket number without `#`, since a `#` in a URL is cut off.
From PowerShell, put the JSON in a file and pass `@file.json`, because PowerShell 5.1 strips the quotes inside JSON arguments.

```sh
node scripts/hub.mjs GET "/api/pending-builds?status=pending"
node scripts/hub.mjs PATCH /api/pending-builds/7 '{"status":"in_progress"}'
node scripts/hub.mjs PATCH /api/pending-builds/7 '{"status":"built","builtSummary":"…","prUrl":"https://github.com/nxrth007/…/pull/12"}'
node scripts/hub.mjs PATCH /api/pending-builds/7 '{"status":"blocked","blockers":"Question for Alex: …"}'
node scripts/hub.mjs PATCH /api/pending-builds/7 '{"merged":true}'   # only after Alex merged it, or said to
```
