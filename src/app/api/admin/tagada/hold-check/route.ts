import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import { requireAdmin } from '@/lib/auth-helpers'
import { cancelHold, createCustomer, createHold, getPayment, listPayments, listPolicies, type PayMode } from '@/lib/tagada-pay'

/**
 * POST: can our key do the $1 card check on Tagada? Admin only. It reads in live mode, and in TEST mode makes a
 * made-up customer and a $1 payment nobody confirms, then cancels it. No card, no bank, no money.
 */
export const dynamic = 'force-dynamic'
export const maxDuration = 60

type Obj = Record<string, unknown>
const pick = (o: Obj, keys: string[]): Obj => Object.fromEntries(keys.map((k) => [k, o[k] ?? null]))
const PAYMENT = ['id', 'status', 'mode', 'amount', 'currency', 'capture_method', 'amount_capturable', 'amount_captured', 'purpose', 'future_usage', 'customer']

export async function POST() {
  const denied = await requireAdmin()
  if (denied) return denied
  const steps: Obj[] = []
  const step = async <T,>(name: string, run: () => Promise<T>, show: (v: T) => unknown): Promise<T | null> => {
    try {
      const v = await run()
      steps.push({ step: name, ok: true, got: show(v) })
      return v
    } catch (err) {
      steps.push({ step: name, ok: false, why: err instanceof Error ? err.message : String(err) })
      return null
    }
  }
  const policies = (v: Obj) => (Array.isArray(v.data) ? (v.data as Obj[]) : []).map((p) => pick(p, ['id', 'name', 'bindings']))
  await Promise.all(
    (['live', 'test'] as PayMode[]).flatMap((mode) => [
      step(`${mode}: read payments`, () => listPayments(mode), (v) => (Array.isArray(v.data) ? v.data.length : null)),
      step(`${mode}: read the payment flow`, () => listPolicies(mode), policies),
    ]),
  )
  const run = randomUUID()
  const customer = await step('test: make a customer', () => createCustomer({ mode: 'test', email: 'card-check@example.com', firstName: 'Card', lastName: 'Check', key: `${run}-c` }), (v) => pick(v, ['id', 'object', 'email']))
  if (typeof customer?.id === 'string') {
    const hold = await step('test: make the $1 hold', () => createHold({ mode: 'test', cents: 100, customer: customer.id as string, reference: run, returnUrl: 'https://free.leadgenisys.com/signup', key: `${run}-h` }), (v) => ({ ...pick(v, PAYMENT), client_secret: !!v.client_secret }))
    if (typeof hold?.id === 'string') {
      await step('test: cancel it', () => cancelHold(hold.id as string, 'test', `${run}-x`), (v) => pick(v, PAYMENT))
      await step('test: read it back', () => getPayment(hold.id as string, 'test'), (v) => pick(v, PAYMENT))
    }
  }
  return NextResponse.json({ steps })
}
