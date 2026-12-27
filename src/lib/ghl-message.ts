/** What the CRM's send route can ask GHL for. No imports: tests read it as is. */
export type OutgoingMessage = {
  conversationId: string
  contactId?: string
  message: string
  type?: 'Email' | 'SMS'
  /** Optional E.164 sender number — same fromNumber semantics as
   *  sendSmsToPhone. Manual SMS replies pass this so they go from
   *  the agency reminder line, not GHL's location default. */
  fromNumber?: string
  /** When GHL sends it (GHL holds it on its side, so the Hub can be down). Now when left out. */
  sendAt?: Date
  /** Emails only. */
  subject?: string
  emailTo?: string
}

const escapeHtml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** A plain-text email as HTML: a paragraph per blank line, links that click. */
export function emailHtml(text: string): string {
  return text
    .trim()
    .split(/\n\s*\n/)
    .map((p) => {
      const body = escapeHtml(p)
        .replace(/https:\/\/[^\s<]+[^\s<.,)]/g, (url) => `<a href="${url}">${url}</a>`)
        .replace(/\n/g, '<br>')
      return `<p style="margin:0 0 14px">${body}</p>`
    })
    .join('')
}

/** The body of GHL's POST /conversations/messages. `scheduledTimestamp` is in seconds, not milliseconds. */
export function messageBody(m: OutgoingMessage): Record<string, unknown> {
  const type = m.type ?? 'Email'
  return {
    type,
    conversationId: m.conversationId,
    contactId: m.contactId,
    message: m.message,
    ...(m.fromNumber ? { fromNumber: m.fromNumber } : {}),
    ...(m.sendAt ? { scheduledTimestamp: Math.floor(m.sendAt.getTime() / 1000) } : {}),
    ...(type === 'Email' && m.subject ? { subject: m.subject, html: emailHtml(m.message) } : {}),
    ...(type === 'Email' && m.emailTo ? { emailTo: m.emailTo } : {}),
  }
}
