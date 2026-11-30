/**
 * An onboarding answer that says nothing: "Don't know", "N/A", "idk", "?".
 *
 * Clinton Cook (2026-11-30) answered "Don't know" for his legal business name
 * and his EIN, and N/A for what his business does. The client was named
 * "Don't know", and Forge was asked to build "Don't know's website". Pure
 * (tests load it).
 */
const NON_ANSWER =
  /^(?:n\/?a|n\.a|na|none|no|nope|nothing|nil|null|nada|unknown|unsure|not sure|not known|no idea|idk|dunno|(?:i )?(?:don'?t|do not) know(?: yet)?|tbd|tba|pending|not yet|none yet|not applicable|no (?:business )?name(?: yet)?|[-?.x0]+)$/i

/** True for a blank answer or one that says nothing. Only the whole answer counts: "No Limits Roofing" is a name. */
export function isNonAnswer(s: string | null | undefined): boolean {
  const t = (s ?? '')
    .replace(/[’‘`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[.!]+$/, '')
    .trim()
  return !t || NON_ANSWER.test(t)
}
