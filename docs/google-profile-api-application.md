# Google Business Profile API: the application

What Connect Google needs from Google, in order. Google says it answers within about 14 days.
The code is `src/lib/gbp-connect.ts`; it stays off until the switch on Google Profiles is changed.

## Before applying

Google wants the applicant's email to be an owner or manager of a Business Profile that is:

- verified and active for 60 days or more,
- for a business with a website, filled in and up to date.

It can be a client's profile. Checked on 2026-12-23:

| Profile | Our email on it | Fits |
|---|---|---|
| A1M Construction | yes, live on Google since Oct 23 | No: its website is gone (404), and it isn't an active client |
| Clogbusters | manager since Dec 19 | No: not an active client, claimed this month |
| Roof Rejuvenate of Southeast Georgia | owner since Nov 23 | No: verification still open |
| Hayes Lawn and Landscaping | invited Dec 13 | Not yet: created this month |
| Lead Genisys (our own) | | No: Google disabled it in July 2025 as not eligible |

So one current client with an older, verified profile has to add `alex@leadgenisys.com` as a manager.
Ask **Botnari Construction** (David) first: the profile links only to our site, has its hours, and David was already
answering reviews on it six months ago. Second is Buckeye Fencing (Dennis): 16 reviews over three years, but no hours yet.

How the owner does it: search their business name on Google while signed in, tap the three dots,
**Business Profile settings**, **People and access**, **Add**, type `alex@leadgenisys.com`, choose **Manager**, **Invite**.
Then accept the invitation from the alex@ inbox.

## 1. The project number

Signed in as `alex@leadgenisys.com`:

1. Open https://console.cloud.google.com/projectcreate
2. Project name: `Genisys Profile Manager`. Press **Create**.
3. On the project's Dashboard, copy the **Project number** (digits only) from the Project info card.

## 2. The form

Open https://support.google.com/business/contact/api_default signed in as the same account and choose
**Application for Basic API Access**. Google only shows the questions after signing in, so the wording may differ
from this list.

| Asked for | Answer |
|---|---|
| Project number | from step 1 |
| Email | `alex@leadgenisys.com` |
| Company name | Lead Genisys LLC |
| Company website | https://www.leadgenisys.com |
| Business Profile | the client's profile from "Before applying" |
| Relationship to that business | We are its website and marketing agency, and a manager on its profile |
| App home page | https://genisys-hub.onrender.com/hl/google-profile |
| Privacy policy | https://genisys-hub.onrender.com/hl/google-profile/privacy |

How we'll use the API:

> Lead Genisys builds and maintains websites for home-service contractors in the United States. We want to keep each client's own Business Profile in step with the website we built for them.
>
> Each business owner gets a private link. The page lists exactly what we will do, the owner agrees, and then signs in with their own Google account through OAuth. With that consent our internal tool sets the profile's website link, adds the services and service-area towns the owner gave us, uploads job photos the owner sent us, and publishes one update a week from the guides on the owner's website.
>
> We email the owner after changes are made, within 48 hours. We never revert a change made by the owner or by Google. We don't create or verify listings, reply to reviews, or change a business's name, address, phone, category or hours. Owners can disconnect at any time on the same page, which revokes our access immediately. Sign-in tokens are encrypted, and we don't keep profile content for more than 30 days.
>
> The tool is used only by our own staff for our own clients. We don't resell API access or offer it to third parties.

Which APIs, if asked: Account Management, Business Information, and the Google My Business API v4 (media and local posts).

How many profiles, if asked: under 100.

## 3. After Google says yes

The project's quota changes from 0 to 300 requests a minute. Then:

1. Enable in the project: My Business Account Management API, My Business Business Information API, Google My Business API.
2. Google Auth Platform: External app, name `Lead Genisys Profile Manager`, the two pages above, scope `https://www.googleapis.com/auth/business.manage`.
3. Create an OAuth client (Web application) with this redirect address:
   `https://genisys-hub.onrender.com/api/public/gbp/callback`
4. In the Vault: client ID as **Google Profile App**, client secret as **Google Profile App Secret**.
5. Google Profiles, Connect Google: **Test**. Connect one client who agreed to go first, press **Preview an update**, then **Update now**.
6. Submit the app for Google's verification. Until it passes, owners see a "Google hasn't verified this app" warning, and only 100 people can connect. Google may ask for the pages to be on our own domain instead of onrender.com.
7. Publish the onboarding form in Lovable, so its last page can show Connect Google (nxrth007/genisysclientonboarding 7f4c81e). Genisys OS needs nothing: the card shows on owners' dashboards once the switch is On.
8. Switch to **On**.

Check on the first real connection: that Google accepts our added services under the profile's category, and that posts with a guide's picture go through. Both are only tested against a pretend Google so far.
