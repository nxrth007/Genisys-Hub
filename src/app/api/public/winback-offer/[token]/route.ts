import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { paymentsStripeKey, stripeRead } from '@/lib/stripe-billing'
import { canWriteOffer, log, stripeWrite } from '@/lib/winback/engine'

/**
 * The link the first win-back drafts carried: /api/public/winback-offer/<token>.
 * Since 2026-12-21 the message links Stripe's own invoice page instead (a
 * Render address read as phishing); this stays so any old link still works.
 * Stripe's own payment pages expire, so the message links the Hub and the Hub
 * sends them on, fresh, when they click:
 *
 *   1. the open invoice's hosted page (after the offer it reads $150), else
 *   2. a new Billing Portal session to update their card (needs the write key), else
 *   3. a plain page asking them to reply to the text.
 *
 * Token-scoped and unguessable (a cuid per campaign); it reveals nothing and
 * only redirects to Stripe pages for that customer. Every click is logged on
 * the campaign, so Alex can see who bit.
 */
export const dynamic = 'force-dynamic'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)

const fallbackPage = (text: string) =>
  new NextResponse(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Lead Genisys</title></head><body style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:480px;margin:80px auto;padding:0 20px;color:#1a1a1a;line-height:1.6"><h2 style="font-size:18px">Lead Genisys</h2><p>${text}</p></body></html>`, {
    headers: { 'content-type': 'text/html; charset=utf-8' },
  })

export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params
  if (!token || token.length > 64) return fallbackPage('This link is not valid. Reply to our text or email and we’ll sort it out.')
  const campaign = await prisma.winbackCampaign.findUnique({ where: { offerToken: token } })
  if (!campaign) return fallbackPage('This link is not valid. Reply to our text or email and we’ll sort it out.')
  await log(campaign.id, 'offer_click', { ua: req.headers.get('user-agent')?.slice(0, 200) ?? null, status: campaign.status })

  // The open invoice's own payment page: after the offer is applied it reads $150.
  const key = await paymentsStripeKey()
  if (key) {
    const invoice = await stripeRead(key.value, `/invoices/${encodeURIComponent(campaign.stripeInvoiceId)}`)
    const hosted = invoice.ok && isObj(invoice.data) && typeof invoice.data.hosted_invoice_url === 'string' && invoice.data.status === 'open' ? invoice.data.hosted_invoice_url : null
    if (hosted) return NextResponse.redirect(hosted, 302)
  }

  // No open invoice to show (paid, voided, or unreadable): let them fix the card instead.
  if (await canWriteOffer()) {
    const portal = await stripeWrite('/billing_portal/sessions', { customer: campaign.stripeCustomerId, 'flow_data[type]': 'payment_method_update', return_url: 'https://free.leadgenisys.com' }, `winback-portal-${token}-${Date.now()}`)
    const url = portal.ok && isObj(portal.data) && typeof portal.data.url === 'string' ? portal.data.url : null
    if (url) return NextResponse.redirect(url, 302)
  }

  return fallbackPage(campaign.status === 'stopped_paid' ? 'You’re all set — this invoice has been paid. Nothing more to do.' : 'This link needs a hand from us. Reply to our text or email and we’ll take care of it.')
}
