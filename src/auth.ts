/**
 * Auth.js (NextAuth v5) configuration.
 *
 * Two providers:
 * - Google OAuth: team SSO for staff (alex, ethan@leadgenisys.com).
 *   Domain-allowlisted in the signIn callback.
 * - Credentials: email/password for offshore call-center agents. Agents
 *   register via /signin/agent/register, which creates a User row with
 *   role="agent_pending" and a bcrypt passwordHash. Alex approves them
 *   from /admin/agents, flipping the role to "agent". Only agents with
 *   role="agent" can actually sign in via Credentials — pending/denied
 *   are bounced.
 *
 * Session strategy is 'jwt' because NextAuth's Credentials provider
 * cannot use the database session strategy. The JWT token embeds id +
 * role; the jwt callback refreshes role from the DB on every request
 * so approvals take effect without requiring the agent to re-login.
 *
 * First signup is auto-promoted to "admin" so Alex can set up the workspace.
 */
import NextAuth, { CredentialsSignin, type DefaultSession } from 'next-auth'
import Google from 'next-auth/providers/google'
import Credentials from 'next-auth/providers/credentials'
import { PrismaAdapter } from '@auth/prisma-adapter'
import bcrypt from 'bcryptjs'
import { prisma } from '@/lib/prisma'
import { googleReturnBase, hubAddresses } from '@/lib/hl/hub-address'
import { MEMBER_OPEN_ACCOUNT } from '@/lib/hl/open-account'
import { checkRateLimit, clientIp } from '@/lib/rate-limit'
import { QUEUE_ACCESS_SCOPE, QUEUE_WORKER_ROLE, claudeAccessOpen } from '@/lib/claude-access-plan'

declare module 'next-auth' {
  interface Session {
    user: {
      id: string
      role: string
      // Set for role=client_* users only — drives the /client master-
      // tracker filter and the forced password-change redirect.
      clientId?: string | null
      mustChangePassword?: boolean
      /** A Claude access sign-in (Settings → API tokens), not a browser one. */
      viaClaude?: boolean
    } & DefaultSession['user']
  }

  interface User {
    role?: string
    clientId?: string | null
    mustChangePassword?: boolean
  }
}

/**
 * A refusal the sign-in page can explain: signIn() hands it back as `code`
 * (a plain Error reaches the page only as "Configuration").
 */
class SignInRefused extends CredentialsSignin {
  constructor(code: string) {
    super()
    this.code = code
  }
}

function allowedDomains(): string[] {
  const raw = process.env.AUTH_ALLOWED_DOMAINS || 'leadgenisys.com'
  return raw
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .filter(Boolean)
}

const googleReturn = googleReturnBase(hubAddresses()[0])

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma) as never,
  // JWT required for Credentials provider. Session data is in a signed
  // cookie, not the Session table. Role is refreshed from DB on every
  // request via the jwt callback (see below).
  session: { strategy: 'jwt' },
  // After the Hub moves, Google still returns to the first address, the one it knows (src/lib/hl/hub-address.ts).
  redirectProxyUrl: googleReturn === hubAddresses()[0] ? undefined : `${googleReturn}/api/auth`,
  providers: [
    Google({
      clientId: process.env.AUTH_GOOGLE_ID,
      clientSecret: process.env.AUTH_GOOGLE_SECRET,
      authorization: {
        params: {
          scope: 'openid email profile',
          prompt: 'select_account',
        },
      },
    }),
    Credentials({
      name: 'Credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        // 2026-06-03 addition for the Team #1 cutover. Team users
        // sign in with a call-center number (digits only) instead
        // of an email. The credential is optional at the provider
        // level so the agent/client flows keep working with email.
        callCenterNumber: {
          label: 'Call-center number',
          type: 'text',
        },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(creds, request) {
        const email = typeof creds?.email === 'string' ? creds.email.toLowerCase().trim() : ''
        // Strip non-digits server-side so any client-side
        // canonicalization that drifts (older clients, raw
        // curl) still matches the canonical column.
        const callCenterNumber =
          typeof creds?.callCenterNumber === 'string'
            ? creds.callCenterNumber.replace(/\D/g, '')
            : ''
        const password = typeof creds?.password === 'string' ? creds.password : ''
        if (!password) return null
        // Must provide exactly one of email / callCenterNumber.
        // Both empty → fail; both filled → use callCenterNumber as
        // the more specific Team #1 path.
        if (!email && !callCenterNumber) return null

        // Password guessing: 10 tries per login per 15 minutes from one
        // address, 60 across logins (a call-center office shares one), and
        // 30 per login from anywhere (the address header can be faked).
        const ip = request ? clientIp(request) : 'unknown'
        const login = callCenterNumber || email
        if (
          !checkRateLimit(`signin:${ip}:${login}`, 10, 15 * 60_000).ok ||
          !checkRateLimit(`signin:${ip}`, 60, 15 * 60_000).ok ||
          !checkRateLimit(`signin-login:${login}`, 30, 15 * 60_000).ok
        ) {
          throw new SignInRefused('rate_limited')
        }

        const user = callCenterNumber
          ? await prisma.user.findUnique({
              where: { callCenterNumber },
              select: {
                id: true,
                email: true,
                name: true,
                role: true,
                passwordHash: true,
                clientId: true,
                mustChangePassword: true,
              },
            })
          : await prisma.user.findUnique({
              where: { email },
              select: {
                id: true,
                email: true,
                name: true,
                role: true,
                passwordHash: true,
                clientId: true,
                mustChangePassword: true,
              },
            })
        if (!user || !user.passwordHash) return null

        const ok = await bcrypt.compare(password, user.passwordHash)
        if (!ok) return null

        // Agents in pending/denied states can't session at all. Clients
        // in pending/onboarding CAN session, because the multi-step
        // signup flow (register → onboarding form → admin approval)
        // needs them logged in to fill out the next screen. Middleware
        // routes them to the right place; they can't reach /client
        // until role flips to client_active. Only client_denied is
        // hard-blocked.
        const allowedRoles = new Set([
          'agent',
          'admin',
          'member',
          'client_active',
          'client_pending',
          'client_onboarding',
          // Mary's Team #1 (and future Team #N) — approved members can
          // session and reach /team/*. Pending/denied are bounced below.
          'team_member',
          // A contractor (or their staff) on their own Genisys OS
          // sub-account, invited from Settings → My Staff and signing
          // in at /login (src/lib/hl/logins.ts). Middleware keeps them
          // to their sub-account's day-to-day screens.
          'hl_user',
        ])
        if (!allowedRoles.has(user.role)) {
          if (user.role === 'agent_pending') throw new SignInRefused('pending')
          if (user.role === 'agent_denied') throw new SignInRefused('denied')
          if (user.role === 'client_denied') throw new SignInRefused('client_denied')
          if (user.role === 'team_pending') throw new SignInRefused('team_pending')
          if (user.role === 'team_denied') throw new SignInRefused('team_denied')
          throw new SignInRefused('denied')
        }
        if (user.role === 'hl_user') {
          // A login with no sub-account left (archived, or its client churned) has nowhere to go.
          const seen = await prisma.hlMember.updateMany({ where: { userId: user.id, account: MEMBER_OPEN_ACCOUNT }, data: { lastLoginAt: new Date() } })
          if (!seen.count) throw new SignInRefused('no_account')
        }

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          role: user.role,
          clientId: user.clientId,
          mustChangePassword: user.mustChangePassword,
        }
      },
    }),
  ],
  callbacks: {
    async signIn({ user, account }) {
      // Google sign-in: enforce domain allowlist so randos can't SSO in.
      if (account?.provider === 'google') {
        const email = user.email?.toLowerCase()
        if (!email) return false
        const domain = email.split('@')[1]
        if (!domain || !allowedDomains().includes(domain)) {
          console.warn(`[auth] rejected Google sign-in for ${email} (domain not allowed)`)
          return false
        }
      }
      // Credentials: authorize() already validated the user has access.
      return true
    },
    async jwt({ token, user }) {
      // On first sign-in, `user` is populated. Copy fields into the token.
      if (user) {
        const u = user as {
          id?: string
          role?: string
          clientId?: string | null
          mustChangePassword?: boolean
        }
        token.id = u.id || token.sub
        token.role = u.role || 'member'
        token.clientId = u.clientId ?? null
        token.mustChangePassword = u.mustChangePassword ?? false
      }
      // Claude access (src/lib/claude-access-plan.ts): a sign-in minted in
      // Settings → API tokens for Claude Code on Alex's computer. Its row in
      // that list is read on every request, so Revoke (or its date passing)
      // ends it at once.
      let queueOnly = false
      if (token.claudeAccess) {
        const id = String(token.claudeAccess)
        const row = await prisma.apiToken.findUnique({ where: { id }, select: { scope: true, revokedAt: true, expiresAt: true, lastUsedAt: true } })
        if (!claudeAccessOpen(row)) return null
        queueOnly = row?.scope === QUEUE_ACCESS_SCOPE
        if (!row?.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 10 * 60_000) {
          void prisma.apiToken.update({ where: { id }, data: { lastUsedAt: new Date() } }).catch(() => {})
        }
      }
      // On subsequent requests refresh role/clientId from DB so admin
      // approvals, denials, and password-change clears take effect
      // without forcing a sign-out.
      //
      // If the User row is gone (admin manually deleted it via
      // Prisma Studio / SQL), invalidate the session — returning
      // null from this callback drops the JWT cookie. Prevents a
      // deleted User from continuing to access /client (or any
      // gated route) until the natural JWT expiry.
      if (token.id) {
        const fresh = await prisma.user.findUnique({
          where: { id: token.id as string },
          select: {
            role: true,
            clientId: true,
            mustChangePassword: true,
          },
        })
        if (!fresh) {
          // Force re-login. NextAuth treats a null return from jwt
          // as "session is invalid".
          return null
        }
        token.role = fresh.role
        token.clientId = fresh.clientId
        token.mustChangePassword = fresh.mustChangePassword
      }
      // A queue-only sign-in (Claude's build worker) is never staff, whatever
      // its admin's role: every staff and admin check refuses it, and the
      // middleware keeps it to /api/pending-builds. Set after the refresh
      // above, on every request, so the admin's role never carries over.
      if (queueOnly) {
        token.role = QUEUE_WORKER_ROLE
        token.clientId = null
        token.mustChangePassword = false
      }
      return token
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = (token.id as string) || session.user.id
        session.user.role = (token.role as string) || 'member'
        session.user.clientId = (token.clientId as string | null) ?? null
        session.user.mustChangePassword =
          (token.mustChangePassword as boolean) ?? false
        session.user.viaClaude = !!token.claudeAccess
      }
      return session
    },
  },
  events: {
    async signIn({ user }) {
      const u = user as { id?: string; email?: string | null; role?: string | null }
      if (!u.id) return
      const role = u.role ?? ''
      if (role !== 'hl_user' && !role.startsWith('client_')) return
      const { recordDashboardLogin } = await import('@/lib/disputes/activity')
      await recordDashboardLogin({ userId: u.id, email: u.email ?? null, role }).catch((err) => {
        console.error('[auth] dashboard login log failed:', err instanceof Error ? err.message : 'failed')
      })
    },
    async createUser({ user }) {
      // Promote the first user to admin — workspace founder (Alex). Subsequent
      // Google signups default to "member"; agents come in as "agent_pending"
      // via our /api/auth/register endpoint which sets the role directly.
      const count = await prisma.user.count()
      if (count === 1 && user.id) {
        await prisma.user.update({
          where: { id: user.id },
          data: { role: 'admin' },
        })
      }
    },
  },
  pages: {
    signIn: '/signin',
  },
})
