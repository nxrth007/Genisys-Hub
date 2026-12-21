/**
 * Owner alerts that didn't get through, in plain words, and what the Office says about them (Alex,
 * 2026-12-21). An owner alert is the text or email that tells a client about a lead: until now a failed one
 * only left a line in the automation's log. 13 alert texts failed between 2026-11-17 and 2026-12-15 and
 * nobody knew. Pure (tests load it); ./alert-failures.ts keeps the rows, the Office shows the items.
 */
export type AlertChannel = 'sms' | 'email'

export type AlertFailure = {
  id: string
  accountId: string
  accountName: string
  channel: AlertChannel
  reason: string
  /** The phone itself can't get our texts, so every alert to it will fail until someone fixes that. */
  blocked: boolean
  /** The phone is still one the client is alerted on. */
  current: boolean
  contactId: string | null
  at: Date
}

/** Whose alert a text is, and the lead it's about. */
export type AlertTag = { accountId: string; contactId?: string | null }

/** Added to the delivery receipt's URL. */
export const alertQuery = (t: AlertTag) => `?${new URLSearchParams({ alert: t.accountId, ...(t.contactId ? { lead: t.contactId } : {}) })}`

export function readAlertQuery(params: URLSearchParams): AlertTag | null {
  const accountId = params.get('alert')
  return accountId ? { accountId, contactId: params.get('lead') } : null
}

export type AlertItem = { id: string; text: string; at: Date; link: string | null }

const DAY = 24 * 60 * 60_000
/** A failed alert stays in the Office this long. */
export const FAILED_SHOW_MS = 3 * DAY
/** A phone that can't get texts stays longer: it's still broken. A text that does arrive, or a new phone on the account, clears it sooner. */
export const BLOCKED_SHOW_MS = 14 * DAY
/** The same trouble at this many clients is one item, not one each. */
export const GROUP_AT = 3

const ON_HOLD = 'Twilio has our account on hold'

/** Why, from Twilio's error code (or what Gmail said). Reads on from "…didn't get an alert text: ". */
export function alertReason(o: { channel: AlertChannel; to: string; code?: number | null; status?: number | null; message?: string | null }): { reason: string; blocked: boolean } {
  const said = (o.message ?? '').replace(/\s+/g, ' ').trim().replace(/\.+$/, '')
  const short = said.length > 90 ? `${said.slice(0, 89)}…` : said
  if (!o.to) return { reason: o.channel === 'sms' ? 'there’s no alert phone on their Business Profile' : 'there’s no alert email on their Business Profile', blocked: false }
  if (o.channel === 'email') return { reason: short ? `Gmail didn’t send it (${short})` : 'Gmail didn’t send it', blocked: false }
  switch (o.code) {
    case 21610:
      return { reason: 'their phone texted STOP, so nothing arrives until it texts START', blocked: true }
    case 21211:
    case 21614:
    case 30005:
    case 30006:
      return { reason: 'their alert phone can’t get texts (a landline, or not in service)', blocked: true }
    case 30003:
      return { reason: 'their phone was off or out of reach', blocked: false }
    case 30007:
      return { reason: 'the carrier blocked it as spam', blocked: false }
    case 30032:
    case 30034:
      return { reason: 'the number it was sent from isn’t approved to text', blocked: false }
    case 21606:
    case 21659:
    case 21660:
      return { reason: 'Twilio refused the number it was sent from', blocked: false }
    case 20003:
    case 20005:
    case 30002:
      return { reason: ON_HOLD, blocked: false }
  }
  if (o.status === 401) return { reason: ON_HOLD, blocked: false }
  if (o.code) return { reason: `Twilio couldn’t deliver it (error ${o.code})`, blocked: false }
  return { reason: short || 'Twilio couldn’t deliver it', blocked: false }
}

const isOpen = (f: AlertFailure, now: Date) => {
  const age = now.getTime() - f.at.getTime()
  return age <= FAILED_SHOW_MS || (f.blocked && f.current && age <= BLOCKED_SHOW_MS)
}

/** "an alert text", "3 alert emails", "4 alert texts and emails". */
function what(list: AlertFailure[]): string {
  const kinds = new Set(list.map((f) => f.channel))
  if (list.length === 1) return kinds.has('sms') ? 'an alert text' : 'an alert email'
  return `${list.length} alert ${kinds.size > 1 ? 'texts and emails' : kinds.has('sms') ? 'texts' : 'emails'}`
}

const newest = (list: AlertFailure[]) => list.reduce((a, b) => (b.at > a.at ? b : a))

/**
 * What the Office lists: one item per client, or one for all of them when the same thing went wrong at
 * several. An item's id names its newest failure, so hiding one never hides a later one.
 */
export function alertItems(failures: AlertFailure[], now: Date): AlertItem[] {
  const open = failures.filter((f) => isOpen(f, now))
  const items: AlertItem[] = []
  const grouped = new Set<string>()
  for (const reason of new Set(open.map((f) => f.reason))) {
    const list = open.filter((f) => f.reason === reason)
    const names = [...new Map(list.map((f) => [f.accountId, f.accountName])).values()]
    if (names.length < GROUP_AT) continue
    grouped.add(reason)
    const last = newest(list)
    const more = names.length > 3 ? ` and ${names.length - 3} more` : ''
    items.push({ id: `oa:${last.id}`, text: `${names.length} clients didn’t get ${what(list)}: ${reason}. ${names.slice(0, 3).join(', ')}${more}.`, at: last.at, link: '/genisys-os/agency/settings' })
  }
  const byAccount = new Map<string, AlertFailure[]>()
  for (const f of open) if (!grouped.has(f.reason)) byAccount.set(f.accountId, [...(byAccount.get(f.accountId) ?? []), f])
  for (const [accountId, list] of byAccount) {
    const last = newest(list)
    const leads = new Set(list.map((f) => f.contactId).filter(Boolean))
    const check = leads.size ? ` Check they know about the lead${leads.size > 1 ? 's' : ''}.` : ''
    items.push({
      id: `oa:${last.id}`,
      text: `${last.accountName} didn’t get ${what(list)}: ${last.reason}.${check}`,
      at: last.at,
      // A phone that can't get texts is fixed on the Business Profile; otherwise the lead is what matters.
      link: last.blocked || !last.contactId ? `/genisys-os/${accountId}/settings?tab=business-profile` : `/genisys-os/${accountId}/conversations?contact=${last.contactId}`,
    })
  }
  return items.sort((a, b) => b.at.getTime() - a.at.getTime())
}
