import { createHmac, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'
import { clip, type ChangeKind, type TicketStatus } from './plan'

/**
 * Sites → Changes Board, Phase 2: Implement. The rules, kept pure so they're tested without
 * Lovable, GitHub, Claude or a database (tests/site-changes-implement.test.mjs); ./implement.ts
 * does the work.
 *
 * Implement is two presses and then a third:
 *   1. "Write it for Lovable": Claude turns the ticket into one plain instruction for Lovable's
 *      agent (cents of Claude). A person reads it and can edit it.
 *   2. "Send to Lovable" (admin): the instruction goes to the client's Lovable project, which costs
 *      Lovable credits. The ticket moves to "Lovable working"; the Hub checks on it every minute.
 *      When Lovable finishes, the Hub compares the site's GitHub repo before and after, because
 *      Lovable's own "done" note has claimed changes it never made (2026-12-02), and the ticket
 *      moves to "Check it".
 *   3. "Publish" (admin): the project's latest version goes live, same as Publish → Update in
 *      Lovable. Nothing a client sees changes before this press.
 */

// ---------------------------------------------------------------------------
// What's kept on the ticket (SiteChangeTicket.implement)
// ---------------------------------------------------------------------------

export type Draft = { text: string; questions: string[]; at: string; by: string; costUsd: number | null }
export type Send = { messageId: string; threadId: string | null; projectId: string; text: string; at: string; by: string; repo: string | null; branch: string | null; baseSha: string | null }
export type LovableState = 'working' | 'waiting' | 'done' | 'stopped' | 'error'
export type LovableSeen = { state: LovableState; note: string | null; credits: number | null; previewUrl: string | null; checkedAt: string; doneAt: string | null }
/** changed: GitHub shows site files changed. nothing: it doesn't. pending: Lovable's commit hasn't reached GitHub yet. unchecked: no repo to look in. */
export type GithubCheck = { status: 'changed' | 'nothing' | 'pending' | 'unchecked'; repo: string | null; base: string | null; head: string | null; files: string[]; noise: string[]; why: string | null; checkedAt: string }
export type Published = { at: string; by: string; deploymentId: string | null; status: string }

export type ImplementState = {
  draft?: Draft
  sends?: Send[]
  lovable?: LovableSeen
  github?: GithubCheck
  published?: Published
  /** The last thing that went wrong, in words for the board. Cleared by the next press that works. */
  problem?: { at: string; what: string } | null
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)

export function readImplement(raw: unknown): ImplementState {
  const r = rec(raw)
  if (!r) return {}
  const out: ImplementState = {}
  const d = rec(r.draft)
  if (d && typeof d.text === 'string') out.draft = d as unknown as Draft
  if (Array.isArray(r.sends)) out.sends = r.sends.filter((s) => !!rec(s) && typeof (s as Send).messageId === 'string' && typeof (s as Send).projectId === 'string') as Send[]
  const l = rec(r.lovable)
  if (l && typeof l.state === 'string') out.lovable = l as unknown as LovableSeen
  const g = rec(r.github)
  if (g && typeof g.status === 'string') {
    const gc = g as unknown as GithubCheck
    out.github = { ...gc, files: Array.isArray(gc.files) ? gc.files : [], noise: Array.isArray(gc.noise) ? gc.noise : [] }
  }
  const p = rec(r.published)
  if (p && typeof p.at === 'string') out.published = p as unknown as Published
  const pr = rec(r.problem)
  if (pr && typeof pr.what === 'string') out.problem = pr as unknown as { at: string; what: string }
  return out
}

export const lastSend = (s: ImplementState): Send | null => (s.sends?.length ? s.sends[s.sends.length - 1] : null)

// ---------------------------------------------------------------------------
// Which tickets can go to Lovable
// ---------------------------------------------------------------------------

/** Why this ticket can't be written for Lovable or sent, or null when it can. */
export function implementBlock(t: { status: TicketStatus; kind: ChangeKind | null; clientId: string | null }): string | null {
  if (!t.clientId) return 'Choose whose site this is first.'
  if (t.kind === 'domain') return 'Lovable can’t connect a domain (it has no way to do it but its own editor): use Connect domain in the client’s Sites folder.'
  if (t.status === 'working') return 'Lovable is already working on it.'
  if (t.status === 'done' || t.status === 'parked') return 'Move it back to To do first.'
  return null
}

/** Lovable runs one site's messages in order; one ticket at a time per site keeps each GitHub check to its own change. */
export function busyWith(others: { number: number; status: string }[]): string | null {
  const w = others.find((o) => o.status === 'working')
  return w ? `Lovable is still working on #${w.number} for this site: send this one when it’s done, so each change is checked on its own.` : null
}

// ---------------------------------------------------------------------------
// The instruction Claude writes for Lovable
// ---------------------------------------------------------------------------

export const DRAFT_SYSTEM = `You write instructions for Lovable's AI agent, which edits small-business websites built with Lovable (React, TanStack Start, Tailwind). The site is live; a person at the web agency reads your instruction and sends it, then checks the result before publishing.

Write ONE instruction in plain words that makes exactly the change the client asked for, and nothing else:
- Say where (page and section) and give the exact new text, numbers, names or list items. Use the client's own words for facts; fix only obvious typos.
- Keep everything else as it is: layout, colors, other text, photos, SEO tags, the blog, the privacy and terms pages, the quote form and chat embeds, and any CSS that hides the Lovable badge.
- For images: give each image link and say to download it into the project's src/assets folder and use that copy (never hotlink). Say where each one goes. A logo goes in the header and footer at a sensible size, keeping its proportions.
- When something is removed, say to remove it everywhere it appears (header, footer, pages, meta tags, structured data) and to change nothing else.
- Business name, phone number, email and address must match everywhere on the site, including the footer, the contact page, meta tags and structured data.
- Never invent facts (licenses, years, prices, reviews, cities) the client didn't give.
- Don't ask Lovable to publish, connect a domain, add packages, or change the privacy or terms pages unless that is the change.
- End with: "When done, list the files you changed."

If the request is unclear or a fact is missing (which photo, which page, what exact wording), still write the best instruction you can, and put each open point in "questions" for the person to settle first. No questions when it's clear.`

export const DRAFT_SCHEMA = z.object({
  instruction: z.string().describe('The instruction for Lovable’s agent, plain words, at most about 300 words.'),
  questions: z.array(z.string()).describe('What the person should settle before sending; empty when the request is clear.'),
})
export type DraftAnswer = z.infer<typeof DRAFT_SCHEMA>

export type DraftInput = {
  clientName: string
  siteUrl: string | null
  summary: string
  details: string
  page: string | null
  kind: ChangeKind | null
  quote: string | null
  original: string | null
  caution: string | null
  /** Image links Lovable can download (texted photos, or signed Hub links to emailed ones). */
  images: { name: string; url: string }[]
  /** Attachments Lovable can't use (PDFs, documents), by name. */
  otherFiles: string[]
}

export function draftTask(i: DraftInput): string {
  return [
    `Client: ${i.clientName}`,
    `Live site: ${i.siteUrl ?? 'unknown'}`,
    `Change asked for: ${i.summary}`,
    `Details: ${i.details}`,
    i.page ? `Page: ${i.page}` : null,
    i.caution ? `Careful: ${i.caution}` : null,
    i.quote ? `The client's words: "${i.quote}"` : null,
    i.images.length ? `Images the client sent:\n${i.images.map((m) => `- ${m.name}: ${m.url}`).join('\n')}` : null,
    i.otherFiles.length ? `Other files the client sent (Lovable can't use them; mention only if the change needs them): ${i.otherFiles.join(', ')}` : null,
    i.original ? `The whole message:\n${clip(i.original, 4000)}` : null,
    '',
    'Write the instruction for Lovable.',
  ]
    .filter((l) => l !== null)
    .join('\n')
}

/** A person's edit of the instruction: 10 to 20,000 characters, as the live-site edit route takes. */
export function checkInstruction(v: unknown): { ok: true; text: string } | { ok: false; error: string } {
  const text = typeof v === 'string' ? v.trim() : ''
  if (text.length < 10) return { ok: false, error: 'Write what Lovable should do (at least a sentence).' }
  if (text.length > 20_000) return { ok: false, error: 'That’s too long for one Lovable message (20,000 characters).' }
  return { ok: true, text }
}

// ---------------------------------------------------------------------------
// Signed links so Lovable can download a photo the client emailed
// ---------------------------------------------------------------------------

/** Lovable downloads emailed photos from the Hub through this; the link works for 3 days. */
export const FILE_LINK_MS = 3 * 86_400_000
/** What a signed link serves: pictures only, never a document. */
export const LINKABLE_MIME = /^image\/(png|jpeg|gif|webp)$/i

const fileSig = (ticketId: string, n: number, exp: number, secret: string) =>
  createHmac('sha256', secret).update(`site-change-file:${ticketId}:${n}:${exp}`).digest('base64url').slice(0, 32)

export function signFileLink(base: string, ticketId: string, n: number, now: number, secret: string): string {
  const exp = Math.floor((now + FILE_LINK_MS) / 1000)
  return `${base.replace(/\/+$/, '')}/api/public/site-change-file/${encodeURIComponent(ticketId)}/${n}?e=${exp}&s=${fileSig(ticketId, n, exp, secret)}`
}

export function verifyFileLink(ticketId: string, n: number, e: string | null, s: string | null, now: number, secret: string | null): boolean {
  if (!secret || !e || !s || !/^\d{9,11}$/.test(e) || !/^[A-Za-z0-9_-]{32}$/.test(s)) return false
  const exp = Number(e)
  if (exp * 1000 < now) return false
  const want = Buffer.from(fileSig(ticketId, n, exp, secret))
  const got = Buffer.from(s)
  return want.length === got.length && timingSafeEqual(want, got)
}

// ---------------------------------------------------------------------------
// Following Lovable, and checking its work in GitHub
// ---------------------------------------------------------------------------

/** How often the sweep asks Lovable about one ticket. */
export const CHECK_EVERY_MS = 45_000
/** Lovable pushes its commit to GitHub a little after it says done: wait this long before saying nothing changed. */
export const GITHUB_GRACE_MS = 15 * 60_000
/** A send this old that Lovable still calls working gets a word on the board (it stays where it is). */
export const SLOW_MS = 90 * 60_000

export type AgentSeen = { state: LovableState; note: string | null; credits: number | null; previewUrl: string | null }

/** Where a working ticket goes after Lovable answers. */
export function afterAgent(a: AgentSeen, sentAt: number, now: number): { status: TicketStatus; history: string | null; problem: string | null } {
  if (a.state === 'done') return { status: 'review', history: `Lovable finished${a.credits != null ? ` (${a.credits} credits)` : ''}`, problem: null }
  if (a.state === 'stopped' || a.state === 'error') {
    return { status: 'todo', history: `Lovable ${a.state === 'stopped' ? 'stopped' : 'ran into an error'} without finishing`, problem: `Lovable ${a.state === 'stopped' ? 'stopped' : 'failed'}${a.note ? `: ${a.note}` : ''}. Nothing went live.` }
  }
  if (a.state === 'waiting') return { status: 'working', history: null, problem: `Lovable is waiting for a person in its editor${a.note ? `: ${a.note}` : ''}` }
  return { status: 'working', history: null, problem: now - sentAt > SLOW_MS ? 'Lovable has been on this for over 90 minutes. Open it in Lovable to see why.' : null }
}

/** Files every Lovable edit touches on its own (it bumps its own build package): not evidence of the change. */
const NOISE = /(^|\/)(package\.json|package-lock\.json|bun\.lockb?|yarn\.lock|pnpm-lock\.yaml|\.lovable\/.*|roadmap\.md)$/i

/** What GitHub's compare says about a Lovable edit. */
export function githubVerdict(o: {
  repo: string | null
  base: string | null
  head: string | null
  files: string[] | null
  error: string | null
  doneAt: number
  now: number
}): Omit<GithubCheck, 'checkedAt'> {
  const empty = { repo: o.repo, base: o.base, head: o.head, files: [], noise: [] }
  if (!o.repo) return { ...empty, status: 'unchecked', why: 'The Hub doesn’t know this site’s GitHub repo (connect GitHub in Lovable, then it’s on the SEO seat).' }
  if (!o.base) return { ...empty, status: 'unchecked', why: o.error ?? 'GitHub wasn’t readable when this was sent, so there’s nothing to compare with.' }
  if (o.error) return { ...empty, status: 'unchecked', why: o.error }
  const all = o.files ?? []
  const files = all.filter((f) => !NOISE.test(f))
  const noise = all.filter((f) => NOISE.test(f))
  if (files.length) return { repo: o.repo, base: o.base, head: o.head, files, noise, status: 'changed', why: null }
  if (o.now - o.doneAt < GITHUB_GRACE_MS) return { repo: o.repo, base: o.base, head: o.head, files, noise, status: 'pending', why: 'Waiting for Lovable’s commit to reach GitHub.' }
  return {
    repo: o.repo,
    base: o.base,
    head: o.head,
    files,
    noise,
    status: 'nothing',
    why: noise.length ? 'Lovable only touched its own build files: the site’s code didn’t change.' : 'GitHub shows no change since this was sent.',
  }
}

export const compareUrl = (repo: string, base: string, head: string) => `https://github.com/${repo}/compare/${base.slice(0, 12)}...${head.slice(0, 12)}`
export const editorUrl = (projectId: string) => `https://lovable.dev/projects/${projectId}`

// ---------------------------------------------------------------------------
// What the board shows
// ---------------------------------------------------------------------------

export type ImplementView = {
  draft: Draft | null
  sent: { at: string; by: string; text: string; editorUrl: string; count: number } | null
  lovable: LovableSeen | null
  github: (GithubCheck & { compareUrl: string | null }) | null
  published: Published | null
  problem: string | null
}

export function implementView(raw: unknown): ImplementView | null {
  const s = readImplement(raw)
  if (!s.draft && !s.sends?.length && !s.problem) return null
  const last = lastSend(s)
  const g = s.github
  return {
    draft: s.draft ?? null,
    sent: last ? { at: last.at, by: last.by, text: last.text, editorUrl: editorUrl(last.projectId), count: s.sends!.length } : null,
    lovable: s.lovable ?? null,
    github: g ? { ...g, compareUrl: g.repo && g.base && g.head && g.base !== g.head ? compareUrl(g.repo, g.base, g.head) : null } : null,
    published: s.published ?? null,
    problem: s.problem?.what ?? null,
  }
}
