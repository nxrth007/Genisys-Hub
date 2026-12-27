import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { auth } from '@/auth'
import { cancelScheduledMessage, getConversationMessage, getEmailMessage, sendMessage } from '@/lib/ghl'

const BodySchema = z.object({
  conversationId: z.string().min(1),
  contactId: z.string().optional(),
  message: z.string().min(1).max(20000),
  type: z.enum(['Email', 'SMS']).default('Email'),
  /** The number the thread already uses; GHL's default line when left out. */
  fromNumber: z.string().regex(/^\+\d{8,15}$/).optional(),
  /** ISO time with its offset: GHL holds the message until then. */
  sendAt: z
    .string()
    .datetime({ offset: true })
    .transform((s) => new Date(s))
    .refine((d) => d.getTime() > Date.now(), 'sendAt is in the past')
    .optional(),
  subject: z.string().min(1).max(200).optional(),
  emailTo: z.string().email().optional(),
})

const HeldSchema = z.object({ messageId: z.string().min(1), type: z.enum(['Email', 'SMS']) })

/**
 * POST /api/crm/messages/[subName]
 * Sends a reply in the specified sub-account's GHL. `subName` is the
 * URL-encoded vault entry name of the sub-account.
 */
export async function POST(
  req: NextRequest,
  ctx: { params: Promise<{ subName: string }> }
) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const { subName } = await ctx.params
  const vaultName = decodeURIComponent(subName)

  const body = await req.json().catch(() => null)
  const parsed = BodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message || 'invalid body' }, { status: 400 })
  }

  try {
    const result = await sendMessage(vaultName, parsed.data)
    return NextResponse.json(result)
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Failed to send message'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

/** GET ?messageId=&type= — one message as GHL has it now, to check a held one. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ subName: string }> }) {
  return onHeld(req, ctx, (vaultName, m) =>
    m.type === 'Email' ? getEmailMessage(m.messageId, vaultName) : getConversationMessage(m.messageId, vaultName),
  )
}

/** DELETE ?messageId=&type= — takes back a message held for later. */
export async function DELETE(req: NextRequest, ctx: { params: Promise<{ subName: string }> }) {
  return onHeld(req, ctx, (vaultName, m) => cancelScheduledMessage(vaultName, m.messageId, m.type))
}

async function onHeld(
  req: NextRequest,
  ctx: { params: Promise<{ subName: string }> },
  run: (vaultName: string, m: z.infer<typeof HeldSchema>) => Promise<unknown>,
) {
  const session = await auth()
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }
  const parsed = HeldSchema.safeParse(Object.fromEntries(req.nextUrl.searchParams))
  if (!parsed.success) {
    return NextResponse.json({ error: 'messageId and type are needed' }, { status: 400 })
  }
  try {
    return NextResponse.json(await run(decodeURIComponent((await ctx.params).subName), parsed.data))
  } catch (err) {
    const message = err instanceof Error ? err.message : 'GHL refused'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
