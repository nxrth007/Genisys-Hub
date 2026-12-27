import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { payLink } from '../src/lib/pay-links.ts'

test('each plan opens its own Tagada price', () => {
  const items = (plan) => JSON.parse(new URL(payLink(plan)).searchParams.get('items'))
  assert.deepEqual(items('website'), [{ variantId: 'variant_f69f1679fba5', priceId: 'price_b09ec8f29134', quantity: 1 }])
  assert.deepEqual(items('CRM-w7k3p'), [{ variantId: 'variant_8d233848d32a', priceId: 'price_ef89b6dfc12e', quantity: 1 }])
  assert.equal(new URL(payLink('website')).origin, 'https://api.tagada.io')
})

test('an unknown plan gets no link', () => {
  for (const plan of ['', 'crm', 'constructor', '__proto__', 'toString']) assert.equal(payLink(plan), null)
})

test('clients reach /pay signed out, and /payments stays behind the login', () => {
  const src = readFileSync(new URL('../src/middleware.ts', import.meta.url), 'utf8')
  const block = src.match(/const PUBLIC_PATHS = \[([\s\S]*?)\n\]/)[1]
  assert.match(block, /^\s*'\/pay',/m)
  assert.doesNotMatch(block, /'\/payments'/)
})
