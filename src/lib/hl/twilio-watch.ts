import { prisma } from '@/lib/prisma'
import { twilioClient } from './twilio'
import { accountOnHold } from './twilio-errors'
import { emptyWatch, nextWatch, type TwilioReading, type TwilioWatch } from './twilio-watch-plan'

/**
 * Asks Twilio every 15 minutes how our account is: active, and how much money is left. Read-only. What it
 * found is kept in one AppSetting; the Office warns from it (./twilio-watch-plan.ts) and Agency Settings
 * shows the balance.
 */
const KEY = 'hl.twilio.watch'
const EVERY_MS = 15 * 60_000
const DAY = 24 * 60 * 60_000

export async function readTwilioWatch(): Promise<TwilioWatch | null> {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } })
  if (!row) return null
  try {
    return { ...emptyWatch(), ...(JSON.parse(row.value) as Partial<TwilioWatch>) }
  } catch {
    return null
  }
}

async function readTwilio(now: Date): Promise<TwilioReading> {
  try {
    const client = await twilioClient()
    const account = client.api.v2010.accounts(client.accountSid)
    const { status } = await account.fetch()
    if (status !== 'active') return { ok: true, status, balance: null, perDay: null }
    const [balance, usage] = await Promise.all([
      account.balance.fetch(),
      // The last 7 full days. Nice to know, so its failure doesn't matter.
      account.usage.records.daily.list({ category: 'totalprice', startDate: new Date(now.getTime() - 7 * DAY), endDate: new Date(now.getTime() - DAY), limit: 10 }).catch(() => []),
    ])
    const amount = Number(balance.balance)
    if (!balance.balance || !Number.isFinite(amount)) return { ok: false, hold: false, error: 'Twilio didn’t say what the balance is' }
    const spent = usage.reduce((n, u) => n + (Number(u.price) || 0), 0)
    return { ok: true, status, balance: amount, perDay: usage.length ? spent / usage.length : null }
  } catch (err) {
    return { ok: false, hold: accountOnHold(err), error: err instanceof Error ? err.message : String(err) }
  }
}

let lastRun = 0
let inFlight = false

/** Scheduler hook: every 15 minutes, on the live Hub only. */
export async function maybeWatchTwilio(): Promise<TwilioWatch | null> {
  if (process.env.NODE_ENV !== 'production' || inFlight || Date.now() - lastRun < EVERY_MS) return null
  lastRun = Date.now()
  inFlight = true
  try {
    const now = new Date()
    const next = nextWatch((await readTwilioWatch()) ?? emptyWatch(), await readTwilio(now), now)
    const value = JSON.stringify(next)
    await prisma.appSetting.upsert({ where: { key: KEY }, create: { key: KEY, value }, update: { value } })
    return next
  } finally {
    inFlight = false
  }
}
