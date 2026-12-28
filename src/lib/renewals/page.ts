/** What a client's invoice link opens (/invoice/<token>). The report is the one that was sent, so the page and the email agree. */
import { prisma } from '@/lib/prisma'
import { dayOf } from '../keep/plan'
import { figures, periodLine, whopCheckout, type Figure, type Report } from './plan'
import { ROW } from './store'

const gone = (c: { archivedAt: Date | null; lifecycle: string } | null) => !c || !!c.archivedAt || ['churned', 'denied'].includes(c.lifecycle)

async function find(token: string) {
  if (!/^[\w-]{16,64}$/.test(token)) return null
  const r = await prisma.renewalInvoice.findUnique({ where: { token }, include: ROW })
  return r && r.decision !== 'skip' && !gone(r.client) && r.report ? r : null
}

export type InvoicePage = { report: Report; figures: Figure[]; period: string; dueOn: string; paid: boolean; draft: boolean }

export async function invoicePage(token: string): Promise<InvoicePage | null> {
  const r = await find(token)
  if (!r) return null
  const report = r.report as unknown as Report
  return { report, figures: figures(report), period: periodLine({ dueOn: r.dueOn, today: dayOf(new Date()), kind: r.kind }), dueOn: r.dueOn, paid: !!r.paidAt, draft: !r.sendingAt }
}

/** Whop's checkout for this invoice, or null when there's nothing to pay here. */
export async function payLinkFor(token: string): Promise<string | null> {
  const r = await find(token)
  return r && !r.paidAt ? whopCheckout(r.email) : null
}

/** They opened it. The page says so itself, so link previews and mail scanners don't count. */
export async function invoiceOpened(token: string): Promise<void> {
  if (!(await find(token))) return
  await prisma.renewalInvoice.updateMany({ where: { token }, data: { opens: { increment: 1 }, lastOpenedAt: new Date() } })
}
