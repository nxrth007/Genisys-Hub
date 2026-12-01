/**
 * Claude access (Alex, 2026-11-30: "we need to have some sort of way you don't need to sign in all
 * the time and just use the API"). Settings → API tokens → Create Claude access mints a Hub sign-in
 * for Claude Code on Alex's computer: an ordinary session token, acting as the admin who made it, so
 * every route works as it does in the browser. It is saved once in a file on that computer
 * (%USERPROFILE%\.genisys\hub-session) and used by scripts/hub.mjs. Each one has a row in the API
 * tokens list (scope `claude_cli`); the sign-in check (src/auth.ts) reads that row on every request,
 * so Revoke there ends it at once. A Claude sign-in can't make more Claude access or API tokens.
 * Pure: the tests load it.
 */

/** The API tokens list's scope for a Claude access row. */
export const CLAUDE_ACCESS_SCOPE = 'claude_cli'
/** How long one lasts; then Settings makes a new one. */
export const CLAUDE_ACCESS_DAYS = 365

/** Where Claude Code keeps it on Alex's computer (scripts/hub.mjs reads it). */
export const CLAUDE_ACCESS_FILE = '%USERPROFILE%\\.genisys\\hub-session'

/**
 * The one PowerShell line that saves the copied sign-in into that file. It checks the clipboard holds
 * one and never shows it, so nothing with it lands in a chat or a log.
 */
export const SAVE_COMMAND =
  "$c = Get-Clipboard -Raw; if ($c -match '^\\s*(__Secure-)?authjs\\.session-token=') { New-Item -ItemType Directory -Force \"$env:USERPROFILE\\.genisys\" | Out-Null; Set-Content -NoNewline -Path \"$env:USERPROFILE\\.genisys\\hub-session\" -Value $c.Trim(); 'Saved the Claude access.' } else { 'The clipboard has no Claude access in it: press Create Claude access (or Copy again) in the Hub first.' }"

/** Whether a Claude access row still lets its sign-in in: the right kind, not revoked, not past its date. */
export function claudeAccessOpen(row: { scope: string; revokedAt: Date | null; expiresAt: Date | null } | null | undefined, now: Date = new Date()): boolean {
  return !!row && row.scope === CLAUDE_ACCESS_SCOPE && !row.revokedAt && (!row.expiresAt || row.expiresAt.getTime() > now.getTime())
}

/**
 * The Hub's session cookie name: the one the admin's own browser sent (Auth.js names it
 * `__Secure-…` on https), else by the Hub's address. The minted sign-in has to be sealed for that name.
 */
export function sessionCookieName(sent: string[], authUrl: string | undefined): string {
  if (sent.includes('__Secure-authjs.session-token')) return '__Secure-authjs.session-token'
  if (sent.includes('authjs.session-token')) return 'authjs.session-token'
  return (authUrl ?? '').startsWith('https://') ? '__Secure-authjs.session-token' : 'authjs.session-token'
}
