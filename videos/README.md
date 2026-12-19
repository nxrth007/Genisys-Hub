# Walkthrough videos

The short videos clients watch instead of calling us. This folder builds them; only the finished files are committed, in the Hub's `public/videos/`:

| Video | File | Shown on |
| --- | --- | --- |
| Google Business Profile setup (~106 s) | `public/videos/gbp-setup.mp4` | `/gbp-setup/<token>`, the top of the wizard |
| Put Genisys OS on your phone | `public/videos/genisys-os/install-app.mp4` | Genisys OS Help → On your phone |
| Answer a new lead | `public/videos/genisys-os/conversations.mp4` | Help → Conversations |
| Book an appointment yourself | `public/videos/genisys-os/manual-appointment.mp4` | Help → Calendars |
| Contacts and your jobs board | `public/videos/genisys-os/contacts-pipeline.mp4` | Help → Contacts & tasks, and Opportunities |

Each has a poster next to it (same name, `.jpg`). Each video is H.264 with `+faststart`, 1080 × 1350, burned-in captions and a voiceover, and kept under 5 MB.

This folder has its own `package.json` on purpose: Remotion, its Chrome and FFmpeg never go in the Hub's root `package.json`, so Render's deploys don't install them. The root `tsconfig.json` and `eslint.config.mjs` skip this folder.

## Build them

```sh
cd videos
npm install
pip install edge-tts        # the free voice (no key). Or set OPENAI_API_KEY to use OpenAI's voices instead.
npm run render:all          # narration → Genisys OS screen captures → Remotion → FFmpeg, all five videos
```

Then commit `public/videos/`. When a video's length changes, update the duration shown beside it: `WALKTHROUGH.seconds` in `src/app/gbp-setup/[token]/setup-view.tsx`, and the `video(…, '0:35')` lines in `src/components/genisys-os/help-guide.ts`.

Needs Node 20+, Python 3 with `edge-tts` (unless `OPENAI_API_KEY` is set), and Google Chrome (or set `REMOTION_BROWSER` to a Chrome binary; without either, Remotion downloads its own). FFmpeg comes with Remotion.

### One video, or a quick look

```sh
node scripts/render.mjs gbp-setup                       # one video (ids: gbp-setup, manual-appointment, conversations, contacts-pipeline, install-app)
node scripts/render.mjs conversations --stills 2,10,20  # just those seconds as PNGs in out/stills
node scripts/render.mjs --all --skip-capture            # reuse the last screen captures
node scripts/render.mjs --all --skip-voice              # reuse the last narration
npm run studio                                          # Remotion Studio, to scrub through a video
```

## What's where

- `src/narration.js`: every word of every voiceover, one line per scene. The scenes are timed to the voice, so editing a line re-times its video.
- `scripts/voice.mjs`: records each line (edge-tts `en-US-AndrewNeural`, or OpenAI when `OPENAI_API_KEY` is set; `--engine`, `--voice`, `--rate` override) with when each word is said. Cached by the words in `.cache/voice`, so only changed lines are re-recorded.
- `scripts/capture.mjs` + `capture/`: records the real Genisys OS screens on a phone-sized browser (390 × 844 at 3×). `capture/seed.mjs` makes the demo account, Summit Ridge Roofing: a made-up contractor with made-up customers, never a real client. `capture/flows.mjs` is what each video taps through.
- `src/videos/`: one Remotion composition per video. The Google setup video draws its phone screens (`src/videos/gbp/screens.tsx`); the other four use the captures, with zooms, tap rings and callouts placed from where each element sat on the screen.
- `scripts/render.mjs`: renders, then encodes with FFmpeg (stepping the quality down until the file is under 4.8 MB) and takes the poster.

## Screen captures: how the app is run

By default `capture.mjs` boots the Hub itself: a throwaway Postgres (Prisma's dev server), the schema pushed, the demo seeded, and `next dev` with only that database and a random sign-in secret. It needs the root dependencies installed (`npm install` at the repo root).

- **It refuses to start if the repo has a `.env` file.** `next dev` would load it and hand the recording real Twilio and Stripe keys. Run it from a clean worktree or clone.
- The throwaway database takes one connection at a time, so the app is started with `capture/one-connection.cjs` preloaded, which caps the database pool at one.
- The Conversations video's reply is answered by the script itself. It never reaches the app or Twilio.

Or point it at a local app you already run, on a throwaway database:

```sh
node scripts/render.mjs --all --base-url http://localhost:3107 --cookie <authjs.session-token> --database-url <that database's URL>
```

With `--database-url` the demo is re-seeded before each video. Never point this at a real database: the recording books an appointment and moves a job.

## Remotion's license

Remotion is free for individuals and companies with up to three employees. Bigger companies need a company license (remotion.pro). Check this before Genisys grows past three people.
