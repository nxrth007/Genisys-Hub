/**
 * Once (2026-12-21): every client sub-account's "Auto Missed Call Text-Back" tells the owner before it texts
 * the caller, so a night-time missed call reaches the owner right away, not at 9 AM (./missed-call-kit.ts).
 *
 * Patched in place, like ./optout-fixes.ts: only the links between its steps change, a workflow someone
 * rebuilt is left alone (and logged), the kit is NOT applied again and KIT_VERSION doesn't change. A run
 * already waiting for the morning goes to the owner's alerts now, then waits for the morning as before.
 */
import type { Prisma } from '@/generated/prisma/client'
import { prisma } from '@/lib/prisma'
import { asSteps } from './automation'
import { MISSED_CALL_OWNER_EMAIL, MISSED_CALL_TEXT, ownerTold, patchMissedCall } from './missed-call-kit'

const KEY = 'hl.missedCallFix.v1'
let settled = false

const json = (v: unknown) => v as Prisma.InputJsonValue

export async function maybeFixMissedCallAlerts(): Promise<number> {
  if (settled) return 0
  if (await prisma.appSetting.findUnique({ where: { key: KEY }, select: { id: true } })) {
    settled = true
    return 0
  }
  try {
    await prisma.appSetting.create({ data: { key: KEY, value: 'running' } })
  } catch {
    return 0 // another container got there first
  }
  settled = true
  let changed = 0
  let told = 0
  const kept: string[] = []
  try {
    const workflows = await prisma.hlWorkflow.findMany({
      where: { deletedAt: null, template: 'missed_call' },
      select: { id: true, name: true, steps: true, account: { select: { name: true } } },
    })
    for (const w of workflows) {
      const steps = asSteps(w.steps)
      const p = patchMissedCall(steps)
      if (!p.changed) {
        if (p.note !== 'already up to date') kept.push(`${w.account.name}: ${w.name} (${p.note})`)
        continue
      }
      const at = steps.findIndex((s) => s.id === MISSED_CALL_TEXT)
      const to = steps.findIndex((s) => s.id === MISSED_CALL_OWNER_EMAIL)
      const parked = await prisma.hlWorkflowRun.findMany({ where: { workflowId: w.id, status: 'waiting', step: at }, select: { id: true, log: true } })
      const untold = parked.filter((r) => !ownerTold(r.log)).map((r) => r.id)
      // Together: a run can't wake between the two and go past the owner's alerts.
      const [, moved] = await prisma.$transaction([
        prisma.hlWorkflow.update({ where: { id: w.id }, data: { steps: json(p.value) } }),
        prisma.hlWorkflowRun.updateMany({ where: { id: { in: untold }, status: 'waiting', step: at }, data: { step: to, nextRunAt: new Date() } }),
      ])
      changed++
      told += moved.count
    }
    if (kept.length) console.log(`[missed-call-fixes] left as they are:\n  ${kept.join('\n  ')}`)
    await prisma.appSetting.update({ where: { key: KEY }, data: { value: `done ${new Date().toISOString()}: ${changed} of ${workflows.length} workflows updated, ${kept.length} left as they are, ${told} waiting run(s) sent to the owner now`.slice(0, 500) } })
  } catch (err) {
    await prisma.appSetting.update({ where: { key: KEY }, data: { value: `failed ${new Date().toISOString()} after ${changed}: ${err instanceof Error ? err.message : String(err)}`.slice(0, 500) } }).catch(() => undefined)
    throw err
  }
  return changed
}
