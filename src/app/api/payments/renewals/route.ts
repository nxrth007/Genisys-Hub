import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { canAccessPayments } from '@/lib/payments-access'
import { renewalPaid } from '@/lib/renewals/paid'
import { previewInvoice, retryInvoice, sendInvoice } from '@/lib/renewals/send'
import { decide, matchClient, payingElsewhere, renewalList, switchRenewals } from '@/lib/renewals/store'

/**
 * The $297 invoices (src/lib/renewals), for Payments → Renewals. Alex and Ethan only.
 *
 * GET                                       the list: who's due when, who's held and why, who paid
 * GET ?preview=<id>                         the email, text and page one would get right now; sends nothing
 * POST { action: 'on' | 'off' }             the switch
 * POST { action: 'skip' | 'approve' | 'reset', id, note? }   a person's word on one
 * POST { action: 'match', id, clientId }    which client a Stripe customer is
 * POST { action: 'sendNow' | 'retry' | 'markPaid', id }
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 120

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
const no = () => bad('Only Alex and Ethan can see the invoices.', 403)

export async function GET(req: Request) {
  if (!canAccessPayments((await auth())?.user?.email)) return no()
  const id = new URL(req.url).searchParams.get('preview')
  if (id) {
    const p = await previewInvoice(id)
    return p.ok ? NextResponse.json(p, { headers: { 'Cache-Control': 'no-store' } }) : bad(p.why, 409)
  }
  return NextResponse.json(await renewalList(), { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request) {
  const by = (await auth())?.user?.email ?? null
  if (!canAccessPayments(by)) return no()
  const b = (await req.json().catch(() => ({}))) as { action?: unknown; id?: unknown; note?: unknown; clientId?: unknown }
  if (b.action === 'on' || b.action === 'off') {
    await switchRenewals(b.action === 'on')
    return NextResponse.json(await renewalList())
  }
  if (typeof b.id !== 'string') return bad('Which invoice?')
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 300) || null : null
  let error: string | null = null
  if (b.action === 'skip') error = await decide(b.id, 'skip', note, by)
  else if (b.action === 'approve') error = await decide(b.id, 'send', note, by)
  else if (b.action === 'reset') error = await decide(b.id, null, null, by)
  else if (b.action === 'match' && typeof b.clientId === 'string') error = await matchClient(b.id, b.clientId)
  else if (b.action === 'retry') error = await retryInvoice(b.id)
  else if (b.action === 'markPaid') error = (await renewalPaid({ membershipId: `by hand: ${b.id}`, email: null, name: null }, b.id)) ? null : 'That one is already marked paid.'
  else if (b.action === 'sendNow') {
    const r = await sendInvoice(b.id, await payingElsewhere())
    if (!r.ok) error = r.why
  } else return bad('Nothing to do.')
  return error ? bad(error, 409) : NextResponse.json(await renewalList())
}
