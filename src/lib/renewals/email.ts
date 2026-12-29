/**
 * The invoice email, drawn for mail apps: one 600-wide column, tables and inline styles, no scripts, nothing that
 * needs an image to make sense. Every value that came from a client or their site is escaped. Pure.
 */
import { KEEP_INCLUDES, longDay, price } from '../keep/plan'
import { againLine, cancelLine, dealLine, figures, invoiceLines, osLines, payLabel, periodLine, RENEWAL_CENTS, shortDay, spot, subjectOf, WHY_KEEP_GOING, whyPayHere, type Invoice } from './plan'

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"
const INK = '#111111'
const GREY = '#5f5f5f'
const LINE = '#e4e4e4'
const ORANGE = '#e8590c'

const row = (html: string, pad = '0 32px') => `<tr><td style="padding:${pad};${FONT};color:${INK};font-size:16px;line-height:1.55">${html}</td></tr>`
const h2 = (s: string) => row(`<h2 style="margin:0;${FONT};font-size:19px;line-height:1.3;font-weight:700;color:${INK}">${esc(s)}</h2>`, '34px 32px 10px')
const button = (href: string, label: string) =>
  `<table role="presentation" cellpadding="0" cellspacing="0" width="100%"><tr><td align="center" bgcolor="${ORANGE}" style="border-radius:8px"><a href="${esc(href)}" style="display:block;padding:17px 24px;${FONT};font-size:18px;font-weight:700;color:#ffffff;text-decoration:none">${esc(label)}</a></td></tr></table>`
const table = (rows: string) => `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border-collapse:collapse">${rows}</table>`
const link = (href: string, text: string) => `<a href="${esc(href)}" style="color:${INK};text-decoration:underline">${esc(text)}</a>`

/** How many articles the email names; the page has them all. */
const ARTICLES = 6

export function invoiceEmail(o: Invoice): { subject: string; body: string } {
  const r = o.report
  const parts: string[] = []
  const pay = button(o.payUrl, payLabel(o.special))
  const deal = o.special
  const lines = invoiceLines(o.special)

  parts.push(row(`<span style="font-size:15px;font-weight:700;letter-spacing:.02em">Lead Genisys</span>`, '30px 32px 0'))
  parts.push(row(`<h1 style="margin:0;${FONT};font-size:27px;line-height:1.25;font-weight:800;color:${INK}">Here’s what we’ve done for ${esc(r.business)}</h1>`, '20px 32px 14px'))
  parts.push(row(`Hi ${esc(r.firstName || 'there')},<br><br>It’s Alex with Lead Genisys. ${o.again ? `${esc(againLine)}<br><br>` : ''}${esc(periodLine(o))}, ${deal ? 'so here’s what we’ve done so far, what’s next, and a New Year’s special to keep it going' : 'so here’s where everything stands, what we’re doing next, and your invoice for the month ahead'}.${deal ? `<br><br><b>${esc(dealLine)}</b>` : ''}`))

  // The invoice
  const cell = (a: string, b: string, strong = false) =>
    `<tr><td style="padding:9px 0;${FONT};font-size:15px;color:${strong ? INK : GREY};${strong ? 'font-weight:700' : ''}">${a}</td><td align="right" style="padding:9px 0;${FONT};font-size:15px;color:${INK};${strong ? 'font-weight:700' : ''}">${b}</td></tr>`
  parts.push(
    row(
      `<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="border:1px solid ${LINE};border-radius:12px"><tr><td style="padding:20px 22px 22px">
${table(`<tr><td style="${FONT};font-size:17px;font-weight:700;color:${INK};padding-bottom:6px">Your invoice</td><td align="right" style="${FONT};font-size:14px;color:${GREY};padding-bottom:6px">${esc(longDay(o.dueOn))}</td></tr>
${cell('For', esc(r.business))}
${lines.slice(0, -1).map(([a, b]) => cell(esc(a), esc(b))).join('\n')}
<tr><td colspan="2" style="border-top:1px solid ${LINE};font-size:0;line-height:0;height:1px">&nbsp;</td></tr>
${cell(esc(lines[lines.length - 1][0]), esc(lines[lines.length - 1][1]), true)}`)}
<div style="height:14px;line-height:14px">&nbsp;</div>
${pay}
<p style="margin:14px 0 0;${FONT};font-size:14px;line-height:1.5;color:${GREY}">${esc(whyPayHere(o))}</p>
</td></tr></table>`,
      '24px 32px 0',
    ),
  )

  const nums = figures(r)
  if (nums.length) {
    parts.push(h2('Your numbers so far'))
    parts.push(
      row(
        table(
          nums.map((f) => `<tr><td width="96" style="padding:11px 14px 11px 0;border-top:1px solid ${LINE};${FONT};font-size:25px;font-weight:800;color:${INK};white-space:nowrap">${esc(f.figure)}</td><td style="padding:11px 0;border-top:1px solid ${LINE};${FONT};font-size:16px;color:${INK}">${esc(f.text)}</td></tr>`).join('\n'),
        ),
      ),
    )
  }

  if (r.searches.length) {
    parts.push(h2('Searches you’re showing up for'))
    parts.push(
      row(
        table(
          r.searches.map((s) => `<tr><td style="padding:10px 14px 10px 0;border-top:1px solid ${LINE};${FONT};font-size:16px;color:${INK}">${esc(s.query)}</td><td align="right" style="padding:10px 0;border-top:1px solid ${LINE};${FONT};font-size:15px;color:${GREY};white-space:nowrap">${esc(spot(s.position))}</td></tr>`).join('\n'),
        ) + `<p style="margin:8px 0 0;${FONT};font-size:13px;color:${GREY}">From Google’s own report: your average spot over the last 4 weeks.</p>`,
      ),
    )
  }

  if (r.work.length || r.articles.length) {
    parts.push(h2('The SEO work we’ve done'))
    parts.push(
      row(
        table(
          r.work.map((w) => `<tr><td style="padding:10px 14px 10px 0;border-top:1px solid ${LINE};${FONT};font-size:16px;color:${INK}">${esc(w.text)}</td><td align="right" valign="top" style="padding:10px 0;border-top:1px solid ${LINE};${FONT};font-size:14px;color:${GREY};white-space:nowrap">${esc(shortDay(w.on))}</td></tr>`).join('\n'),
        ),
      ),
    )
    if (r.articles.length) {
      const more = r.articles.length - ARTICLES
      parts.push(
        row(
          `<p style="margin:0 0 8px;font-weight:700">${r.articles.length === 1 ? 'The article' : `The ${r.articles.length} articles`} on your site</p>` +
            r.articles.slice(0, ARTICLES).map((a) => `<p style="margin:0 0 7px;${FONT};font-size:15px;line-height:1.45">${link(a.url, a.title)}</p>`).join('\n') +
            (more > 0 ? `<p style="margin:0;${FONT};font-size:15px">${link(o.pageUrl, `and ${more} more`)}</p>` : ''),
          '18px 32px 0',
        ),
      )
    }
  }

  const app = deal ? osLines(r.os) : []
  if (app.length) {
    parts.push(h2('What your Genisys OS app does for you'))
    parts.push(row(app.map((x) => `<p style="margin:0 0 7px;${FONT};font-size:15px">&#10003;&nbsp; ${esc(x)}</p>`).join('\n')))
  }

  if (deal) {
    parts.push(h2('Why it pays to keep going'))
    parts.push(row(WHY_KEEP_GOING.map((x) => `<p style="margin:0 0 13px"><b>${esc(x.title)}.</b> ${esc(x.text)}</p>`).join('\n')))
  }

  parts.push(h2('Our plan for the next month'))
  parts.push(row(r.next.map((x, i) => `<p style="margin:0 0 13px"><b>${i + 1}. ${esc(x.title)}.</b> ${esc(x.text)}</p>`).join('\n')))

  parts.push(h2(`What your ${price(RENEWAL_CENTS)} covers`))
  parts.push(row(KEEP_INCLUDES.map((x) => `<p style="margin:0 0 7px;${FONT};font-size:15px">&#10003;&nbsp; ${esc(x)}</p>`).join('\n')))

  parts.push(row(pay, '26px 32px 0'))
  parts.push(row(`<p style="margin:0;text-align:center;font-size:15px">${link(o.pageUrl, 'See the full breakdown')}</p>`, '16px 32px 0'))
  parts.push(row(`${esc(cancelLine(o.special))} If you have any questions, reply to this email and it comes straight to me.<br><br>Alex<br>Lead Genisys`, '26px 32px 0'))
  parts.push(row(`<p style="margin:0;font-size:12.5px;line-height:1.5;color:${GREY}">Whop is the company that handles our payments, so you’ll see its name at checkout.<br>Lead Genisys LLC</p>`, '26px 32px 34px'))

  const body = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subjectOf(o))}</title></head>
<body style="margin:0;padding:0;background:#f3f3f3">
<div style="display:none;max-height:0;overflow:hidden">${esc(`${periodLine(o)}. Your site, your Google numbers, and what we’re doing next.`)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" width="100%" bgcolor="#f3f3f3"><tr><td align="center" style="padding:20px 10px">
<table role="presentation" cellpadding="0" cellspacing="0" width="600" style="width:100%;max-width:600px;background:#ffffff;border-radius:14px">
${parts.join('\n').replace(/(?=<(?:table|tr|td|p|h1|h2)\b)/g, '\n')}
</table>
</td></tr></table>
</body></html>`
  return { subject: subjectOf(o), body }
}

/** Something in the words that must never reach a client: an unfilled value. */
export const broken = (s: string): boolean => !s.trim() || /\bundefined\b|\bnull\b|\bNaN\b|\[object|\$\{/.test(s)
