import { NextResponse, after } from 'next/server'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'
import { FORM_PHOTOS_KEY } from '@/lib/hl/form-photo-limits'
import { cappedFormData } from '@/lib/hl/form-photos'
import { publicForm, submitForm } from '@/lib/hl/forms'
import { screenSubmission } from '@/lib/hl/form-screen'

type Ctx = { params: Promise<{ formId: string }> }

/**
 * The public side of a Genisys OS form. Open to any website (CORS *) so a
 * client's Lovable site can post its own form here as well as embed ours.
 *   GET:  the form's fields and wording.
 *   POST: a submission (JSON or form-encoded). Rate-limited per IP. Stored and
 *         thanked at once; then screened for sales pitches (src/lib/hl/form-screen.ts)
 *         before the owner hears of it or any automation runs. On a form with
 *         photos switched on, a multipart post may carry them as `_photos`.
 */

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
}

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS })
}

export async function GET(req: Request, { params }: Ctx) {
  const { formId } = await params
  // The site asking (its Referer) decides the policy links, as for the embedded form.
  const form = await publicForm(formId, req.headers.get('referer'))
  if (!form) return NextResponse.json({ error: 'Form not found' }, { status: 404, headers: CORS })
  // Everything but the sub-account id.
  return NextResponse.json({ form: { id: form.id, kind: form.kind, name: form.name, business: form.business, fields: form.fields, settings: form.settings, legal: form.legal } }, { headers: CORS })
}

export async function POST(req: Request, { params }: Ctx) {
  const { formId } = await params
  const ip = clientIp(req)
  const limit = checkRateLimit(`hl-form:${ip ?? 'unknown'}`, 10, 10 * 60_000)
  if (!limit.ok) return NextResponse.json({ error: 'Too many submissions. Please try again in a few minutes.' }, { status: 429, headers: CORS })
  let raw: Record<string, unknown> = {}
  const files: Blob[] = []
  const type = req.headers.get('content-type') ?? ''
  try {
    if (type.includes('application/json')) raw = (await req.json()) as Record<string, unknown>
    else {
      const form = await cappedFormData(req)
      if (!form) return NextResponse.json({ error: 'Those photos are too big to send together. Remove one or two and try again.' }, { status: 413, headers: CORS })
      form.forEach((v, k) => {
        if (typeof v === 'string') raw[k] = v
        else if (k === FORM_PHOTOS_KEY && v.size) files.push(v)
      })
    }
  } catch {
    return NextResponse.json({ error: 'Couldn’t read the form.' }, { status: 400, headers: CORS })
  }
  // A filled honeypot means a bot.
  if (typeof raw._hp === 'string' && raw._hp) return NextResponse.json({ ok: true, thankYou: 'Thanks!' }, { headers: CORS })
  const pageUrl = typeof raw._page === 'string' ? raw._page.slice(0, 500) : req.headers.get('referer')
  try {
    const r = await submitForm(formId, raw, { ip: ip ?? null, pageUrl }, files)
    if (!r.ok) return NextResponse.json({ error: r.error, field: r.field }, { status: 400, headers: CORS })
    // A sales pitch is held here; a customer becomes a lead (contact, inbox line, automations). Any a restart
    // drops are picked up by the scheduler's minute (sweepScreening).
    after(() => screenSubmission(r.submissionId).catch((err) => console.error('[genisys-os] form screen failed:', err)))
    // The same thanks either way: a scalper can't tell they were held.
    return NextResponse.json({ ok: true, thankYou: r.thankYou, ...(r.photosFailed ? { photosFailed: r.photosFailed } : {}) }, { headers: CORS })
  } catch (err) {
    console.error('[genisys-os] form submit failed:', err)
    return NextResponse.json({ error: 'Something went wrong. Please call us instead.' }, { status: 500, headers: CORS })
  }
}
