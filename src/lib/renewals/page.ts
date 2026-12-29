/** What a client's invoice link opens (/invoice/<token>). The report is the one that was sent, so the page and the email agree. */
import { prisma } from '@/lib/prisma'
import { dayOf } from '../keep/plan'
import { checkoutFor } from './checkout'
import { cancelLine, chargeCents, dealLine, figures, invoiceLines, osLines, payLabel, periodLine, RENEWAL_CENTS, startsOn, WHY_KEEP_GOING, whyPayHere, type Figure, type Report } from './plan'
import { ROW } from './store'

const gone = (c: { archivedAt: Date | null; lifecycle: string } | null) => !c || !!c.archivedAt || ['churned', 'denied'].includes(c.lifecycle)

async function find(token: string) {
  if (!/^[\w-]{16,64}$/.test(token)) return null
  const r = await prisma.renewalInvoice.findUnique({ where: { token }, include: ROW })
  return r && r.decision !== 'skip' && !gone(r.client) && r.report ? r : null
}

export type InvoicePage = { report: Report; figures: Figure[]; period: string; dueOn: string; paid: boolean; draft: boolean; words: InvoiceWords }
/** Every line about the price, for this client's price and dates. */
export type InvoiceWords = {
  cents: number
  deal: string | null
  lines: [string, string][]
  why: string
  cancel: string
  pay: string
  app: string[]
  keepGoing: readonly { title: string; text: string }[]
  /** Their card is saved: the day it's first charged. */
  savedFor: string | null
}

export async function invoicePage(token: string): Promise<InvoicePage | null> {
  const r = await find(token)
  if (!r) return null
  const report = r.report as unknown as Report
  const cents = chargeCents(r)
  const o = { dueOn: r.dueOn, today: dayOf(new Date()), kind: r.kind, cents }
  const deal = cents < RENEWAL_CENTS
  return {
    report,
    figures: figures(report),
    period: periodLine(o),
    dueOn: r.dueOn,
    paid: !!r.paidAt,
    draft: !r.sendingAt,
    words: { cents, deal: deal ? dealLine(cents) : null, lines: invoiceLines(o), why: whyPayHere(o), cancel: cancelLine(cents), pay: payLabel(o), app: deal ? osLines(report.os) : [], keepGoing: deal ? WHY_KEEP_GOING : [], savedFor: r.cardSavedAt ? (startsOn(r, o.today) ?? r.dueOn) : null },
  }
}

/** Whop's checkout for this invoice, or null when there's nothing to pay here. */
export async function payLinkFor(token: string): Promise<string | null> {
  const r = await find(token)
  return r && !r.paidAt && !r.cardSavedAt ? checkoutFor(r) : null
}

/** They opened it. The page says so itself, so link previews and mail scanners don't count. */
export async function invoiceOpened(token: string): Promise<void> {
  if (!(await find(token))) return
  await prisma.renewalInvoice.updateMany({ where: { token }, data: { opens: { increment: 1 }, lastOpenedAt: new Date() } })
}
