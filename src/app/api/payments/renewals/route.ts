import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { canAccessPayments } from '@/lib/payments-access'
import { chaseLine, holdChase, previewChase } from '@/lib/renewals/chase'
import { renewalPaid } from '@/lib/renewals/paid'
import { checkoutPreview, offerSpecial, previewInvoice, retryInvoice, sendInvoice } from '@/lib/renewals/send'
import { addLapsed, decide, limitRenewals, matchClient, payingElsewhere, renewalList, switchChase, switchEarly, switchRenewals } from '@/lib/renewals/store'

/**
 * The monthly invoices (src/lib/renewals), for Payments → Renewals. Alex and Ethan only.
 *
 * GET                                       the list: who's due when, who's held and why, who paid
 * GET ?preview=<id>                         the email, text and page one would get right now; sends nothing
 * GET ?chase=<id>                           the three follow-ups one would get; sends nothing
 * POST { action: 'on' | 'off' }             the switch
 * POST { action: 'early' | 'notEarly' }     whether it also reaches people whose 30 days haven't ended
 * POST { action: 'through', date }         only dates up to this one go out by themselves; null: no limit
 * POST { action: 'lapsed' }                 adds clients whose last Whop payment failed
 * POST { action: 'checkout', id }           their Whop checkout link, to look at; contacts nobody
 * POST { action: 'skip' | 'approve' | 'reset', id, note? }   a person's word on one
 * POST { action: 'match', id, clientId }    which client a Stripe customer is
 * POST { action: 'special', id }           an unpaid $297 invoice goes again as the New Year's special, with the next ones due
 * POST { action: 'chase' | 'noChase' }      follow-ups on unpaid invoices, on or off
 * POST { action: 'hold' | 'carryOn', id }   stops one client's follow-ups, or carries on once they've been answered
 * POST { action: 'sendNow' | 'retry' | 'markPaid', id }
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 120

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status })
const list = () => renewalList(chaseLine)
const no = () => bad('Only Alex and Ethan can see the invoices.', 403)

export async function GET(req: Request) {
  if (!canAccessPayments((await auth())?.user?.email)) return no()
  const chase = new URL(req.url).searchParams.get('chase')
  if (chase) {
    const messages = await previewChase(chase)
    return messages ? NextResponse.json({ messages }, { headers: { 'Cache-Control': 'no-store' } }) : bad('Their invoice hasn’t gone out yet.', 409)
  }
  const id = new URL(req.url).searchParams.get('preview')
  if (id) {
    const p = await previewInvoice(id)
    return p.ok ? NextResponse.json(p, { headers: { 'Cache-Control': 'no-store' } }) : bad(p.why, 409)
  }
  return NextResponse.json(await list(), { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request) {
  const by = (await auth())?.user?.email ?? null
  if (!canAccessPayments(by)) return no()
  const b = (await req.json().catch(() => ({}))) as { action?: unknown; id?: unknown; note?: unknown; clientId?: unknown; date?: unknown }
  if (b.action === 'on' || b.action === 'off') {
    await switchRenewals(b.action === 'on')
    return NextResponse.json(await list())
  }
  if (b.action === 'early' || b.action === 'notEarly') {
    await switchEarly(b.action === 'early')
    return NextResponse.json(await list())
  }
  if (b.action === 'chase' || b.action === 'noChase') {
    await switchChase(b.action === 'chase')
    return NextResponse.json(await list())
  }
  if (b.action === 'through') {
    if (b.date !== null && !(typeof b.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.date))) return bad('Which date?')
    await limitRenewals(b.date)
    return NextResponse.json(await list())
  }
  if (b.action === 'lapsed') {
    await addLapsed()
    return NextResponse.json(await list())
  }
  if (typeof b.id !== 'string') return bad('Which invoice?')
  if (b.action === 'checkout') {
    try {
      return NextResponse.json({ url: await checkoutPreview(b.id) })
    } catch (err) {
      return bad(err instanceof Error ? err.message : 'Whop didn’t answer.', 502)
    }
  }
  const note = typeof b.note === 'string' ? b.note.trim().slice(0, 300) || null : null
  let error: string | null = null
  if (b.action === 'skip') error = await decide(b.id, 'skip', note, by)
  else if (b.action === 'approve') error = await decide(b.id, 'send', note, by)
  else if (b.action === 'reset') error = await decide(b.id, null, null, by)
  else if (b.action === 'match' && typeof b.clientId === 'string') error = await matchClient(b.id, b.clientId)
  else if (b.action === 'retry') error = await retryInvoice(b.id)
  else if (b.action === 'special') error = await offerSpecial(b.id)
  else if (b.action === 'hold' || b.action === 'carryOn') error = await holdChase(b.id, b.action === 'hold', by)
  else if (b.action === 'markPaid') error = (await renewalPaid({ membershipId: `by hand: ${b.id}`, email: null, name: null }, b.id)) ? null : 'That one is already marked paid.'
  else if (b.action === 'sendNow') {
    const r = await sendInvoice(b.id, await payingElsewhere())
    if (!r.ok) error = r.why
  } else return bad('Nothing to do.')
  return error ? bad(error, 409) : NextResponse.json(await list())
}
