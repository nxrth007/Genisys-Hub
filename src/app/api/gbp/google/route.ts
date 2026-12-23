import { NextResponse } from 'next/server'
import { auth } from '@/auth'
import { requireAdmin, requireStaff } from '@/lib/auth-helpers'
import { connectSettings, setConnectMode } from '@/lib/gbp-connect'

/**
 * Connect Google's switch (src/lib/gbp-connect.ts).
 *   GET  → { mode, app, connected } (staff)
 *   POST → { mode: 'off' | 'test' | 'on' } (admin)
 */
export const dynamic = 'force-dynamic'

export async function GET() {
  const denied = await requireStaff()
  if (denied) return denied
  return NextResponse.json(await connectSettings(), { headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request) {
  const denied = await requireAdmin()
  if (denied) return denied
  const body = (await req.json().catch(() => ({}))) as { mode?: unknown }
  if (body.mode !== 'off' && body.mode !== 'test' && body.mode !== 'on') return NextResponse.json({ error: 'send { "mode": "off" | "test" | "on" }' }, { status: 400 })
  await setConnectMode(body.mode, ((await auth())?.user?.email as string | undefined) ?? null)
  return NextResponse.json(await connectSettings())
}
