# Genisys Hub

## Keep the Knowledge Base current

The Hub has a staff Knowledge Base (`/knowledge`): what we built or decided, where it is, and why, in plain English. It only stays useful if every session adds to it.

After something staff would notice is live (a new feature, a real change to one, a decision by Alex or Ethan), record it:

1. Search first: `node scripts/hub.mjs GET "/api/knowledge?q=renewal"`
2. It has an entry: `node scripts/hub.mjs PATCH /api/knowledge/<id> @entry.json` with only the fields that changed.
3. It has none: `node scripts/hub.mjs POST /api/knowledge @entry.json` with `title`, `what`, and when known `place` ("Payments → Renewals"), `href` ("/payments"), `why`, `day` ("2026-12-28").

- Say whether it is on or off, if it has a switch.
- Leave `why` out when the reason isn't known. Never guess one.
- Never a password, key, card number, or a client's private details.
- Skip small fixes and refactors. Skip this step if you have no Hub access, and say so.
