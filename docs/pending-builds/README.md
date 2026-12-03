# Pending builds: Genisys Hub Bot → Claude Code

> **BILLING RULE (hard rule).** This work runs on Alex's **Claude Max plan only**. No direct Anthropic
> API calls with API keys, no API credit usage, and no code, env vars or Render jobs that call the
> Anthropic API, in the Hub, in a client repo, or anywhere else for this queue. Claude's build worker
> is a Claude Code cloud task on that plan, with extra usage (usage credits) kept off, so a run never
> bills beyond it. Every API answer below repeats this rule as `billingRule`.

## How it works

1. **Genisys Hub Bot (Grok) is the filter.** When a client request is too heavy for a quick
   endpoint-level edit, it queues an entry: `POST /api/pending-builds`. The entry gets the next
   ticket number (`#001`, `#002`…) and status `pending`. Then it starts Claude's build worker.
2. **Claude's build worker** is a Claude Code cloud task on Alex's Max plan
   ([`worker-prompt.md`](worker-prompt.md)). Genisys Hub Bot starts it through the task's HTTP
   trigger, and Alex can start it by hand (Run now). **The Hub itself never starts a run**: no cron,
   weekly job, Render job or scheduler here, and the trigger's address and token live only in
   Genisys Hub Bot.
3. **Each run records merges first**: for every `built` entry whose PR Alex has merged on GitHub, it
   posts `merged: true` with the merge time. A PR closed without merging becomes `blocked`, with the
   question for Alex.
4. **Then it claims requests one at a time**: `POST /api/pending-builds/claim` moves the next
   `pending` request (most urgent, then oldest) to `in_progress` in one step only one run can win,
   so two runs never build the same request. For each, it opens a PR in the entry's `repoUrl`
   against that repo's default branch, then posts back (`PATCH /api/pending-builds/<ticket>`):
   `built` with what it built and the PR link, or `blocked` with the question for Alex.
5. **Questions go through Genisys Hub Bot.** It passes Claude's `blockers` to Alex, writes Alex's
   reply in `answers` and puts the entry back to `pending` in the same PATCH, then starts the worker.
   The claim clears the old question; the worker reads `answers` and carries on, on the same PR
   while it's still open.
6. **Claude never merges.** Alex merges on GitHub, and the next run records it. For a Lovable site,
   a merge isn't live until the site is published in Lovable.
7. Genisys Hub Bot reads the entries (`GET /api/pending-builds`, with `?since=` for what's new) and
   reports back to Alex. If a client takes a request back, the bot sets status `canceled`.

## Where it lives

- Table `PendingBuild` in `prisma/schema.prisma`, migration `20261202200000_pending_builds`.
- Rules (checks, ticket numbers, the claim, ET times): `src/lib/pending-builds-plan.ts`, tested in `tests/pending-builds.test.mjs`.
- Routes: `src/app/api/pending-builds/route.ts`, `[id]/route.ts` and `claim/route.ts`. Staff, or the build worker.
- Sign-ins (Settings → API tokens):
  - Genisys Hub Bot's **full access** acts as Alex.
  - The build worker's **pending builds only** sign-in (`src/lib/claude-access-plan.ts`) reaches
    `/api/pending-builds` and nothing else: every other route and page answers 403. It can read
    entries and claim them, and it changes only Claude's fields (status `built`, `merged` or
    `blocked`, `builtSummary`, `prUrl`, `merged`, `mergedAt`, `blockers`), only on an entry it claimed
    (`in_progress`) or one waiting for Alex's merge (`built`). It can't queue, cancel, reopen or delete
    a request, or write `answers`, so nothing a client writes can talk it into more. It goes into the
    worker's environment as `GENISYS_HUB_QUEUE_TOKEN`.
- [`worker-prompt.md`](worker-prompt.md): the task's two prompts (the first-run billing check, then the worker) and its setup.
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
| `status` | the claim (`in_progress`), Claude (`built`, `merged`, `blocked`), and the bot (`canceled`, or back to `pending`) | `pending` → `in_progress` → `built` (PR open, waiting for Alex) → `merged`; or `blocked`; or `canceled` |
| `cancelReason` | Genisys Hub Bot | why it was canceled (optional, only with `canceled`) |
| `builtSummary` | Claude | what was built |
| `prUrl` | Claude | `https://github.com/<owner>/<repo>/pull/<n>` |
| `merged`, `mergedAt` (+ `mergedAtEt`) | Claude, after Alex merges | yes/no, and when |
| `blockers` | Claude | the question for Alex, or what's in the way. A claim clears it |
| `reportedAt` (+ `reportedAtEt`) | the Hub | when Claude last posted back or claimed it (the bot's own changes never set it) |
| `answers`, `answeredAt` (+ `answeredAtEt`) | Genisys Hub Bot | Alex's replies to Claude's questions, and when they were written. Each PATCH replaces the text, so send every reply that still matters |

Rules the API enforces:
- A request goes `in_progress` only through the claim, and only a `pending` one can be claimed.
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

# Queue a request (look the repo up first: GET /api/clients/repo-context → seo.repoFullName), then start the worker
curl -s -X POST $H/api/pending-builds -H "$C" -H "$J" \
  -d '{"clientName":"…","repoUrl":"nxrth007/…","request":"…","clientQuote":"…","priority":"normal","receivedAt":"2026-12-02 15:04"}'

# What Claude posted since the last look (a time with no offset is ET)
curl -s "$H/api/pending-builds?since=2026-12-02T09:00" -H "$C"

# Relay Alex's answer to Claude's question on #7 and put it back in line, then start the worker
curl -s -X PATCH $H/api/pending-builds/7 -H "$C" -H "$J" -d '{"answers":"Alex: use the blue from the logo.","status":"pending"}'

# The client took it back (reopen later with {"status":"pending"})
curl -s -X PATCH $H/api/pending-builds/7 -H "$C" -H "$J" -d '{"status":"canceled","cancelReason":"Client changed their mind."}'

# Remove a test entry Claude never touched
curl -s -X DELETE $H/api/pending-builds/7 -H "$C"
```

**Starting the worker.** POST to the task's trigger address with its token (both from Alex, kept
only in Genisys Hub Bot). The trigger starts a run on Alex's Max plan; it's not paid API usage.

```sh
curl -s -X POST "$WORKER_TRIGGER_URL" -H "Authorization: Bearer $WORKER_TRIGGER_TOKEN" \
  -H "anthropic-beta: experimental-cc-routine-2026-04-01" -H "anthropic-version: 2023-06-01" \
  -H "Content-Type: application/json" -d '{"text":"#007 queued"}'
```

- Start it once after queuing a request, and once after putting an answered entry back to `pending`.
  Each start is a new run; runs share the queue safely through the claim. The task allows about 30
  starts an hour.
- `text` is only a note. The worker never takes instructions from it: what to build comes from the queue.
- An entry `in_progress` with no news (`reportedAt`) for 3 hours has probably lost its run (a usage
  limit, a crash). Tell Alex; on his OK, set `{"status":"pending"}` and start the worker. The next run
  carries on from the entry's branch or PR.

## By hand on Alex's computer

Alex can press Run now on the task, or ask Claude Code on his computer to work the queue. That
Claude follows [`worker-prompt.md`](worker-prompt.md)'s steps with `node scripts/hub.mjs` (Alex's
full access) in place of the queue-only cookie: claim with
`node scripts/hub.mjs POST /api/pending-builds/claim`, post back with `PATCH`. From PowerShell, put
JSON in a file and pass `@file.json`, because PowerShell 5.1 strips the quotes inside JSON arguments.
