# leadgenisys.com/os, and the Hub's own address

## The page at leadgenisys.com/os

The page lives in this repo (`src/app/os`, pictures in `public/os`) and the Hub serves it at `/os`.

www.leadgenisys.com is a second Render service, the free static site `leadgenisys-site`, since 2026-12-24
(it was on Vercel). It builds the Lovable project "New Genisys Website" from `nxrth007/newgenisys`:
`bun install --frozen-lockfile && bun run build`, folder `dist`. npm does not work there, its lock file is stale.

Its Redirects/Rewrites page holds these, and the order matters:

| Source | Destination | Action |
| --- | --- | --- |
| `/os` | `https://os.leadgenisys.com/os` | Rewrite |
| `/os/*` | `https://os.leadgenisys.com/os/*` | Rewrite |
| `/_next/*` | `https://os.leadgenisys.com/_next/*` | Rewrite |
| `/terms-of-service` | `/terms` | Redirect |
| `/terms-and-conditions` | `/terms` | Redirect |
| `/privacy` | `/privacy-policy` | Redirect |
| `/*` | `/index.html` | Rewrite |

Every picture on the page must sit under `/os/`, and every link must be a full address, or it lands on the
main site instead.

Cloudflare holds the DNS: A `leadgenisys.com` is `216.24.57.1` and CNAME `www` is `leadgenisys-site.onrender.com`,
both DNS only. To go back to Vercel, put back `216.198.79.1` and `d2ebf2a2a867aac5.vercel-dns-017.com`.

**Never unpublish the Lovable project.** The site loads its logo and some videos from newgenisys.lovable.app.

## Moving the Hub to os.leadgenisys.com

**Done 2026-12-24.** These are the steps as they were done, and the way back.

The order matters. Nothing changes for anyone until step 4.

1. **Deploy the code first.** `src/lib/hl/hub-address.ts` makes the Hub accept calls and texts on both
   addresses. Without it, step 4 stops every client's calls and texts.
2. **Render**, the Hub's Custom Domains: add `os.leadgenisys.com`. **Cloudflare**, DNS for
   leadgenisys.com: CNAME, name `os`, target `genisys-hub.onrender.com`, proxy off (grey cloud).
   Wait until Render says the certificate is issued.
3. **Google**: nothing to change. Google still returns every sign-in to genisys-hub.onrender.com, the address its
   console has, and the Hub hands it to the new one (`googleReturnBase` in `src/lib/hl/hub-address.ts`). A Google
   app made after the move, such as the Google Profile one (`/api/public/gbp/callback`), gets the new address.
4. **Render**, Environment: `AUTH_URL` = `https://os.leadgenisys.com`. Press "Show secret" on every row
   before saving, or Render can save blanks.
5. Check: sign in at the new address, call a test number, text it, and open a client's website form.

Going back is step 4 with the old address. That also switches the redirects below off.

### Old links

Once `AUTH_URL` is the new address, a page opened on genisys-hub.onrender.com goes to the same page on the
new one: Hub pages, sign-in and choose-your-password links, setup pages, review and booking links in texts.
The rule is `movedTo` in `src/lib/hl/hub-address.ts`, asked first by the middleware; `tests/hub-address.test.mjs`
locks it. It is a temporary redirect (307) that browsers do not remember.

What programs use does not move, because a redirect would break it: `/api` (calls, texts, Stripe, the
onboarding form, Grok), except Google's returns, and the forms, chat, photos and scripts client websites load from `/hl`.

**Never remove genisys-hub.onrender.com, in Render or anywhere else.** All of that still runs on it.

What people notice: everyone signs in once more at the new address. A phone app added to a home screen
before the move stays on the old address while it is signed in, so its lead alerts keep coming. After signing
out, it has to be added again from the new address.
