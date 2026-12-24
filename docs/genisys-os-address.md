# leadgenisys.com/os, and the Hub's own address

## The page at leadgenisys.com/os

The page lives in this repo (`src/app/os`, pictures in `public/os`) and the Hub serves it at `/os`.
www.leadgenisys.com is another project on Vercel, so that project passes the address through.
In its `vercel.json`, these three go **first** in `rewrites`, above the catch-all to `/index.html`:

```json
{ "source": "/os", "destination": "https://genisys-hub.onrender.com/os" },
{ "source": "/os/:path*", "destination": "https://genisys-hub.onrender.com/os/:path*" },
{ "source": "/_next/:path*", "destination": "https://genisys-hub.onrender.com/_next/:path*" }
```

The Hub has to be live with the page before that change goes out. Every picture on the page must sit
under `/os/`, and every link must be a full address, or it lands on the old site.

## Moving the Hub to os.leadgenisys.com

The order matters. Nothing changes for anyone until step 4.

1. **Deploy the code first.** `src/lib/hl/hub-address.ts` makes the Hub accept calls and texts on both
   addresses. Without it, step 4 stops every client's calls and texts.
2. **Render**, the Hub's Custom Domains: add `os.leadgenisys.com`. **Cloudflare**, DNS for
   leadgenisys.com: CNAME, name `os`, target `genisys-hub.onrender.com`, proxy off (grey cloud).
   Wait until Render says the certificate is issued.
3. **Google Cloud**, add the new return addresses beside the old ones (keep the old ones):
   - the staff sign-in app (`AUTH_GOOGLE_ID`): `/api/auth/callback/google`, `/api/drive/callback`, `/api/gmail/callback`
   - Genisys OS's calendar app: `/api/hl/public/google-calendar/callback`
   - the Google Profile app, if it exists yet: `/api/public/gbp/callback`
4. **Render**, Environment: `AUTH_URL` = `https://os.leadgenisys.com`. Press "Show secret" on every row
   before saving, or Render can save blanks.
5. Check: sign in at the new address, call a test number, text it, and open a client's website form.

Going back is step 4 with the old address.

**Never remove genisys-hub.onrender.com.** Client websites load their forms, chat and photos from it,
clients' numbers call it, texts already sent link to it, and Stripe, the onboarding form and Grok post to it.

What people notice: everyone signs in once more at the new address. A phone app added to a home screen
before the move keeps working on the old address, notifications included, until it is signed out;
then it has to be added again from the new one.
