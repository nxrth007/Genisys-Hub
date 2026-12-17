/**
 * Ethan's Lovable one-shot for a new client site (pure; no imports).
 *
 * Ethan remixes Robert Taylor's Lovable site and sends the copy this prompt,
 * filled from the client's onboarding answers. His template ("With
 * Variables.txt", 2026-11-13) is kept word for word except:
 *   - sections 4, 5 and 8 put the client's Genisys OS quote form and chat
 *     widget on the site instead of GHL's (wording from
 *     src/components/genisys-os/embed.ts), and the GHL form-height rule is
 *     gone: the iframe sizes itself;
 *   - "his photos" reads "the client's photos" (owners aren't all men);
 *   - an optional line for other facts the owner supplied (financing, free
 *     estimates…), which Ethan's filled examples add by hand;
 *   - each photo link carries what it shows, so Lovable can place it;
 *   - the hero's "don't claim" line allows what section 1 says the owner
 *     offers (Ethan's filled examples adapt that line per client);
 *   - a line telling Lovable nobody is watching: no questions, choices or
 *     next-step offers (Cnc's build sat on "Which should I tackle next?",
 *     2026-11-14);
 *   - section 7 no longer sets the canonical URL from the onboarding
 *     answers' domain: Lovable blanks SITE_URL and the Hub's domain guard
 *     (src/lib/seo/domain-guard.ts) sets it once the site is live on its own
 *     domain. A guessed domain had sent every page's canonical link and
 *     sitemap entry to a domain that wasn't the site's (Stable Lift,
 *     2026-11-20). Blank, not "as it is": the template is a live client
 *     site whose own SITE_URL names its own domain.
 *   - section 3's Reviews block only put a button to their Google profile
 *     "if the template has a reviews area", and the template shows none
 *     (ReviewsStrip renders nothing; its review button opens an email), so
 *     no site got reviews. With a profile link it now builds a Google
 *     Reviews section (2026-11-28): their real reviews, read live through
 *     Lovable's Google Maps connector (Places API, cached for a day), shown
 *     the way Google's Places policies require, and a Leave us a review
 *     button to Google. Section 1's review rule, the no-new-sections rule,
 *     the structured data and the final check make room for it.
 *   - a line hiding Lovable's "Edit with Lovable" badge, so nobody has to
 *     turn on Project settings → Publishing → Hide Lovable badge for every
 *     new site (Alex, 2026-12-01). Lovable's API and MCP have no setting
 *     for it, but its hosting adds the badge to each published page as
 *     <aside id="lovable-badge"> styled with a plain `display: flex`, so one
 *     `display: none !important` rule in the site's own stylesheet hides
 *     it. The workspace's paid plan includes hiding the badge.
 *   - a line for the name the client wants on the website, when it isn't
 *     their legal name (the form's "Business Name for Your Website (DBA)",
 *     2026-12-17): it becomes the display name, the legal name stays on the
 *     legal pages and the footer ©, and each legal page's contact line says
 *     the one does business as the other. Clients had been putting that name
 *     in Legal Business Name instead of what's on their CP-575.
 *
 * Fill it with renderOneShot(vars): {{NAME}} takes a value, and
 * [IF NAME] … [/IF] / [IF NO NAME] … [/IF] / [IF A OR B] … [/IF] keep their
 * text only when the condition holds (a value counts when it isn't blank).
 */

export const ONE_SHOT_TEMPLATE = `# LOVABLE ONE-SHOT — {{LEGAL_NAME}}

Keep this project exactly the same, but swap out the current information with the following.
- You can generate AI images where needed. Make sure they make sense for the actual section and its description. Do not mess this up.
- Make sure you use the client's photos and match each photo with the correct service and description.
- Every section must use different photos. Never reuse the same photo (real or generated) in more than one section, so no section looks like a copy of another.
- AI-generated photos must look like real, professional job-site photography, not AI art: natural lighting, realistic textures and imperfections, true-to-life proportions, real-world settings, and believable details (tools, materials, homes). People may appear only if their faces are not visible: show them from behind, cropped at the shoulders, or as hands and arms at work. Never show a face, even partially or blurred. No glossy or plastic surfaces, no over-saturated colors, no warped hands, text, or logos, and no fantasy-perfect scenes.
- Never add captions, labels, badges, or disclaimers to any image. Do not write "Illustrative image," "Illustration," "Stock photo," "AI-generated," "Representative image," "Example," or any similar text under, over, or near an image, or anywhere else on the site, including alt text, tooltips, and footers. Images should appear clean, with no text attached.
- You'll have to generate the client's logo. Make it an icon logo (a clean, original icon mark next to the business name) that's legible at small sizes, plus a matching favicon from the icon.
- Make "Our Services" centered, and center anything that isn't 3 across in the rest of the project.
- Image layout: if a section has 4 images, put all 4 on one row. If a section has 6 images, show them as two rows of 3. On mobile, let them stack so they stay readable.
- Do not add any sections that aren't currently in this project template. Just replace content. If a section mentioned below doesn't exist in the template, skip it.
[IF GBP_LINK] - The one exception: build the Google Reviews section in section 3, even though the template doesn't show reviews yet. [/IF]
- Make sure it has a map in the proper section, exactly like it is in this project. If they have many service areas, zoom the map out to cover most of the service area.
- Make sure every service in the service dropdowns has an icon.
- Only create 9 blog posts.
- Hide Lovable's "Edit with Lovable" badge on the published site. Our workspace's plan includes hiding it, so add this rule to the site's global stylesheet, exactly as written: #lovable-badge { display: none !important; }
- Use as few credits as possible while still completing every task in this prompt. Make all changes in as few passes as possible, edit existing components instead of rebuilding them, and only generate AI images where a real photo isn't available.
- Nobody is watching this chat while you work, so finish the whole prompt in one go. Don't stop to ask questions or offer choices: where something isn't specified here, keep what the template already has. When the final check passes, end with a short summary of what you changed. Don't ask about or suggest next steps.

## 1. BUSINESS INFORMATION — USE THESE DETAILS EXACTLY

- **Business name:** {{LEGAL_NAME}}
- **Display name:** {{DISPLAY_NAME}}
[IF DBA_NAME] - **Name on the website:** the client does business as "{{DBA_NAME}}" and wants that name on the site. Use "{{DBA_NAME}}" everywhere a visitor reads the business's name: the header, logo, page titles, hero, About, services, blog posts, footer and structured data. "{{LEGAL_NAME}}" is the legal name: use it only in the Terms of Service, Privacy Policy and SMS program text below and in the footer ©. Spell both exactly as written here. [/IF]
- **Owner/contact:** {{OWNER_NAME}}
- **Phone:** {{PHONE_DISPLAY}} (tel:{{PHONE_E164}})
- **Email:** {{EMAIL}}
- **Business address (Terms and Privacy pages only):** {{FULL_ADDRESS}}. Everywhere else on the site, show the location as "{{CITY_STATE}}" only. Do not invent a ZIP code or coordinates.
- **Service area:** {{SERVICE_AREA_SUMMARY}}
- **Time zone:** {{TIME_ZONE}}
- **Domain:** {{DOMAIN}}
[IF YEAR_STARTED] - **Year established:** {{YEAR_STARTED}}. Display as "Serving {{SERVICE_AREA_SUMMARY}} since {{YEAR_STARTED}}." [/IF]
[IF NO YEAR_STARTED] - **Year established:** Not provided. Do not display a founding year or years in business. [/IF]
[IF EXPERIENCE_LINE] - **Experience:** {{EXPERIENCE_LINE}}. Always describe this as experience, never as the company's age. [/IF]
[IF LICENSE_LINE] - **License/registration:** {{LICENSE_LINE}}. Display it exactly as written in the footer and contact section. Do not add insurance, bonding, or other license claims. [/IF]
[IF NO LICENSE_LINE] - **License information:** None provided. Do not claim the business is licensed, insured, bonded, or certified, and do not invent a license number. [/IF]
[IF SOCIAL_LINKS] - **Social media:** {{SOCIAL_LINKS}} [/IF]
[IF NO SOCIAL_LINKS] - **Social media:** None. Remove any social icons from the template. [/IF]
[IF GBP_LINK] - **Google Business Profile:** {{GBP_LINK}} [/IF]
[IF GBP_LINK] - **Reviews:** Only their real Google reviews, shown the way "Google Reviews" in section 3 describes. Do not write or invent testimonials, star ratings, review counts, or reviews anywhere on the site. [/IF]
[IF NO GBP_LINK] - **Reviews:** Do not create testimonials, star ratings, or review counts. [/IF]
[IF EXTRA_FACTS] - **Also supplied by the owner (use exactly as written; don't add terms, rates or conditions):** {{EXTRA_FACTS}} [/IF]

**About (supplied by the owner):** {{ABOUT}}

**Why choose us (supplied by the owner):**
{{WHY_CHOOSE_US}}

[IF PROMO] **Current promotion (use exactly):** {{PROMO}}. Do not invent other discounts, eligibility rules, or expiration dates. [/IF]
[IF NO PROMO] **Special offer:** None. Remove any promotions or discounts from the template. [/IF]

[IF TRADE_CLAIM_RULES]
## 1B. TRADE CLAIM RULES — STRICT
{{TRADE_CLAIM_RULES}}
[/IF]

## 2. COLORS AND DESIGN SYSTEM — MATCH THE LOGO

The client's colors are: {{BRAND_COLORS}}. {{COLOR_DIRECTION}} Create the icon logo in these colors, then pull the exact colors from that logo and build the entire design system around them:
- All buttons and CTAs (primary and secondary), including hover and active states
- All banners, hero overlays, promo strips, and section header bars
- Header, navigation, footer, and the fixed mobile call bar
- Links, icons (including the service dropdown icons), dividers, and accent elements
- Section backgrounds: white and light tints of the logo colors, with charcoal text

Define the logo colors once as CSS variables/design tokens and use them everywhere, so the entire site is visually consistent with the logo. Do not introduce colors that aren't in the logo, other than neutral white, light gray, and charcoal. Keep text contrast accessible.

## 3. CONTENT TO SWAP IN

### Hero
- Headline: **{{HERO_HEADLINE}}**
- Supporting copy: "{{HERO_COPY}}"
- Primary CTA: "{{PRIMARY_CTA}}"
- Secondary CTA: "Call {{PHONE_DISPLAY}}"
[IF PROMO] - Promo callout: "{{PROMO}}" [/IF]
- Hero image: {{HERO_IMAGE}}
- Do not claim free estimates, same-day or emergency service, warranties, guarantees, financing, or pricing unless section 1 says the owner offers it.

### Our Services (centered; every service needs an icon in the dropdown)
Give each a concise, accurate description. Do not invent materials, brands, methods, timelines, warranties, permit handling, or prices.

{{SERVICES_LIST}}

### Photos
- View each of the client's photos and place it with the service it actually shows. Use the rest in the gallery.
- Do not invent captions, customer names, cities, or project descriptions. Write alt text based on what each photo actually shows.
- Exclude any image that is a logo, document, EIN letter, or screenshot of text or messages.
- Where a section has no matching real photo, generate a realistic, photo-style image that clearly shows that exact service, each one different, with no visible faces: {{AI_IMAGE_SCENES}}

[IF CLIENT_PHOTO_URLS]
The client's photos (after each link: what it shows). Save them into the project and use the saved copies rather than linking to these addresses:
{{CLIENT_PHOTO_URLS}}
[/IF]
[IF NO CLIENT_PHOTO_URLS]
The client has not supplied photos. Generate realistic, photo-style images for every image slot as described above.
[/IF]

### Recent work feed
Our recent-work feed shows photos the owner texts in after launch, and shows nothing until there are some, so keep the gallery photos below it. Two parts, exactly as given: the script goes once in index.html just before the closing body tag (next to our chat widget), and the placeholder div goes at the top of the Gallery page, above the gallery grid, with no fixed height:

{{WORK_EMBED}}

### Why Choose Us (replace existing content only)
{{WHY_CHOOSE_US}}

Do not invent review counts, project totals, awards, certifications, licensing, insurance, warranties, or claims of being "the best."

[IF GBP_LINK]
### Google Reviews (their real reviews, live from Google)
The template has an empty slot for reviews: ReviewsStrip in src/components/site/Sections.tsx (it shows nothing today), the empty reviews list in src/data/site.ts, and LeaveReviewButton (it opens an email today). Build this section as ReviewsStrip, in the template's own heading, card, and button styles, and show it on the home page just above the service-area map and on the About page just above the closing call-to-action band. Leave the /reviews page as it is. Reviewer photos are Google's and show exactly as Google gives them, faces included: the rules above for the site's own photos (no faces, a different photo in every section) don't apply to them.

**Where the reviews come from**
- Use Lovable's Google Maps connector (Google Maps Platform), and link this project to it if it isn't linked yet. Read their listing with Places API (New) Place Details, fields rating, userRatingCount, reviews, and googleMapsUri, only from the site's server code: never from the visitor's browser, never with an API key in the code, and don't ask anyone for a key.
[IF GBP_PLACE_ID] - Their listing's Place ID is {{GBP_PLACE_ID}}. Save it in the business details in src/data/site.ts and read the reviews by it. [/IF]
[IF NO GBP_PLACE_ID] - Find their listing now, while you build: search "{{DISPLAY_NAME}}, {{CITY_STATE}}" with Places API (New) Text Search through the connector. Take a listing only when its name is theirs and it has the same {{GBP_MATCH}} (these are only for recognizing the listing: don't put them on the site). A matching name alone isn't enough: many contractors share a name, and someone else's reviews are worse than none. Save its Place ID in the business details in src/data/site.ts and read the reviews by it. If no listing clearly matches, don't guess: build the section without review cards. [/IF]
- Keep Google's answer cached for up to 24 hours, in a cache shared across visits (such as the Cache API on this site's Cloudflare hosting), so Google is asked about once a day, not on every visit: every lookup costs credits.
- If the connector isn't available, don't stop or ask: build the section without review cards and say so in your final summary. If a lookup fails on the live site, show the section without review cards, never an error.
- Reviews appear only as the connector returns them, read live. Never write, invent, reword, shorten, translate, or combine a review. Never add sample or placeholder reviews, don't copy reviews from Google's website or search results, and don't save reviews into the reviews list in src/data/site.ts or anywhere else in the code.

**What it shows**
- The eyebrow "Google reviews" and the heading "What our customers say". When Google's overall rating is 4.0 or higher, show it and the number of reviews exactly as Google gives them, for example "4.8 ★ · 23 reviews on Google".
- Up to 3 review cards, 3 across on desktop (centered when there are fewer) and stacked on mobile: the first reviews in Google's order that are rated 4 or 5 stars and have text. Each card shows the reviewer's name and photo (authorAttribution), both linking to their Google profile, with the photo loaded from Google's address (don't save copies into the project); the stars that reviewer gave (the template's Stars component always shows five, so don't use it as is); when it was posted, as Google words it ("2 months ago"); the review word for word as the reviewer wrote it (originalText); and a "Read on Google" link to that review (its googleMapsUri). A long review may be clamped to a few lines, but never cut or changed.
- Under the cards, in small text: "A selection of Google's most relevant reviews rated 4 stars and up." Credit Google with the words "Google Maps", exactly as written and with translate="no", at the top or bottom of the section. Google requires both, so the rule against labels and disclaimers doesn't apply to them.
- Buttons: "Leave us a review" (primary), and "Read all reviews on Google", which opens {{GBP_LINK}}.
[IF GBP_REVIEW_LINK] - "Leave us a review" opens {{GBP_REVIEW_LINK}}. Point LeaveReviewButton there too, labeled "Leave us a review", so no review button opens an email. [/IF]
[IF NO GBP_REVIEW_LINK] - "Leave us a review" opens https://search.google.com/local/writereview?placeid= followed by their Place ID, or {{GBP_LINK}} when no listing was found. Point LeaveReviewButton there too, labeled "Leave us a review", so no review button opens an email. [/IF]
- With no reviews to show (none yet, none rated 4 stars and up, or none loaded), the section is only the eyebrow "Google reviews", the heading "Worked with us?", one line asking customers to review them on Google, and the "Leave us a review" button: no empty cards, no rating, no "coming soon".
- Both buttons go straight to Google, for everyone: don't ask visitors first whether they were happy, don't send anyone to a private feedback form instead, and don't offer a discount or reward for a review.
[/IF]

### Service Areas
Replace ALL existing service areas with:
{{SERVICE_AREA_LIST}}

Do not add extra cities without approval.

**Map:** Keep the map in the same section it is in now. {{MAP_INSTRUCTIONS}} Do not pin a street address.

### FAQ (replace existing questions)
{{FAQ_BLOCK}}

Do not promise prices, timelines, free estimates (unless supplied), permits, licensing, insurance, or warranties beyond what is stated in this prompt.

### Blog (replace existing posts with 9 GEO/SEO-optimized posts)
Write exactly 9 original posts for homeowners in {{SERVICE_AREA_SUMMARY}} using GEO/SEO best practices: one clear H1, a direct answer near the top, scannable H2/H3s, short FAQ blocks, regional context ({{REGION_CONTEXT}}), internal links to services and the estimate form, and a CTA at the end. Do not invent statistics, prices, building codes, regulations, or customer stories. Use varied images with no captions.

Suggested topics:
{{BLOG_TOPICS}}

### Footer
- Logo and business name
- ALL services
- Service areas: {{SERVICE_AREA_SUMMARY}}
- Phone and email
[IF LICENSE_LINE] - "{{LICENSE_LINE}}" [/IF]
[IF SOCIAL_LINKS OR GBP_LINK] - Social and Google Business Profile links [/IF]
- Privacy Policy and Terms of Service links
- © {{LEGAL_NAME}}

## 4. QUOTE FORM — REPLACE THE EXISTING HERO FORM

Replace the existing SMS opt-in consent form in the hero (and the contact section) with our hosted quote form. Embed this iframe where the form is (full width), keep the surrounding heading and layout, and include the small script right after it so the iframe resizes to fit. Use it exactly as given: do not rebuild it or alter the form ID. Remove any old GoHighLevel / LeadConnector form embed (its iframe and its form_embed.js script). Don't give the form's container a fixed height or a max-height: the iframe sets its own height, so nothing is clipped.

{{FORM_EMBED}}

## 5. CHAT WIDGET — REPLACE THE EXISTING CHATBOT

Remove the current chatbot and add our chat widget to every page of the site. Load this script once, in the root layout, just before the closing body tag. Remove the old GoHighLevel / LeadConnector chat widget (its <chat-widget> tag and its leadconnectorhq loader script), so there's only one chat bubble; don't remove any other scripts. Make sure it doesn't cover buttons, the mobile call bar, or the form.

{{CHAT_WIDGET_CODE}}

## 6. A2P COMPLIANCE — REPLACE THE PRIVACY POLICY AND TERMS OF SERVICE

Replace the existing Terms of Service and Privacy Policy content with the text below. Keep the "Last updated" date at the top set to the publish date.

### Terms of Service

By using this website, submitting a form, or joining our text messaging program, you agree to these terms. You must be at least 18 years old to use this site, request a quote, or receive text messages from us.

**Website information**
Website content is general information. Services, availability, timing, and pricing are confirmed in a written estimate or agreement.

**Quote requests**
Submitting a form or sending an email does not create a contract. A project begins only after both parties accept a written agreement.

**SMS text messaging program**
{{LEGAL_NAME}} operates a customer service and project messaging program for customers who ask to hear from us.

- How you join: check the optional, unchecked consent box on the quote form {{DOMAIN_AT}}, give verbal or written consent during a consultation or phone call, or text us first at {{PHONE_DISPLAY}}. Consent is never a condition of purchase and is never bought from a third party.
- Use cases and message types: replies to quote requests, estimate details, appointment scheduling and reminders, crew arrival and project status updates, questions needed to complete your project, invoice and payment notices, and occasional promotional offers from {{LEGAL_NAME}}.
- Message frequency: varies with your project. Generally no more than 4 to 8 messages per month. Conversational replies happen as needed.
- Message and data rates: message and data rates may apply, based on your plan with your mobile carrier. We do not charge a fee for these messages.
- Opt out: reply STOP to any message at any time to end all texts. You will receive one confirmation, then no further messages. You can also call {{PHONE_DISPLAY}} or email {{EMAIL}} to be removed.
- Help and support: reply HELP, call {{PHONE_DISPLAY}}, or email {{EMAIL}}.
- Supported carriers: major U.S. carriers, including AT&T, Verizon, T-Mobile, and their affiliates. Carrier support may change.
- Carrier liability: mobile carriers are not liable for delayed or undelivered messages.
- Privacy: we do not sell or share your mobile number or SMS consent with third parties or affiliates for marketing.
- Devices: messaging requires a compatible mobile device and an active plan with text messaging.

**Acceptable use**
Do not use this site or our messaging to send unlawful, abusive, or misleading content, or to attempt to disrupt the site.

**Intellectual property**
Website copy, branding, photography, and original materials may not be reproduced without permission.

**Limitation of liability**
We work to keep website information accurate but cannot promise that every page will always be error-free or uninterrupted. To the extent allowed by law, we are not liable for indirect or incidental damages arising from use of this website or the messaging program.

**Changes**
We may update these terms and will post the revised date above.

**Contact and support**
{{LEGAL_NAME}}, {{FULL_ADDRESS}}. {{PHONE_DISPLAY}}. Email: {{EMAIL}}. Support hours: by appointment, Monday through Saturday.
[IF DBA_NAME] {{LEGAL_NAME}} does business as {{DBA_NAME}}. [/IF]

### Privacy Policy

{{LEGAL_NAME}} ("we", "us", "our") respects your privacy. This policy explains what we collect through this website and our text messaging program, how we use it, how we protect it, and the choices you have.

**Information we collect**
We collect only what we need to respond to you:

- Contact details you submit: name, phone number, email address.
- Project details: the service you need and anything you tell us about your home or project.
- Consent records: whether you checked the text message consent box, plus the date, time, and page where you gave consent.
- Basic technical information from standard hosting and analytics tools, such as browser type, device type, pages viewed, and approximate location by region.

We do not knowingly collect information from anyone under 18. Our services and text messaging program are for adults 18 and older.

**How we use information**
- To reply to your quote request and schedule a consultation.
- To send estimates, appointment reminders, and project updates by phone, text, or email.
- To provide and improve our services and our website.
- To meet legal, tax, insurance, and record keeping obligations.

**SMS text messaging opt-in**
Text message consent is separate and optional. You opt in by checking the unchecked text message consent box on our quote form, or by texting us first at {{PHONE_DISPLAY}}. Consent is never required to get a quote or hire us.

- Program: {{LEGAL_NAME}} customer service and project messaging.
- Message types: estimate and quote follow-ups, appointment scheduling and reminders, project updates, and occasional promotional offers.
- Frequency: varies by project, generally no more than 4 to 8 messages per month.
- Cost: message and data rates may apply. We do not charge for the messages.
- Opt out: reply STOP to any message to stop all texts. Reply HELP for help, or contact us at {{PHONE_DISPLAY}} or {{EMAIL}}.
- Carriers: mobile carriers are not liable for delayed or undelivered messages.
- No sharing of SMS consent or phone numbers: We do not sell, rent, trade, or share your mobile phone number, your text message consent, or the contents of your messages with any third party, affiliate, lead buyer, or marketing partner for their own marketing purposes. Phone numbers collected for SMS are used only by {{LEGAL_NAME}} to communicate with you, and are shared only with the messaging service provider that delivers our texts on our behalf under contract.

**Cookies and tracking**
Our website uses cookies and similar technologies for essential site function, remembering preferences, and understanding how visitors use our pages. We may use privacy-respecting analytics to count visits and see which pages perform well. You can block or delete cookies in your browser settings; essential parts of the site will still work. We do not run cross-site advertising trackers that build profiles of you.

**Sharing and retention**
We may share information with service providers who help us run the website, host data, deliver messages and email, and manage estimates. They may use it only to provide services to us. We may also disclose information if required by law or to protect our rights. We keep information only as long as reasonably needed for business, insurance, warranty, and legal purposes, then delete or anonymize it.

**Data security**
We use reasonable administrative and technical safeguards, including encrypted connections (HTTPS) for data sent through this site, access limited to staff who need it, and reputable vendors with their own security controls. No method of transmission or storage is completely secure, so we cannot guarantee absolute security.

**Your rights and choices**
- Unsubscribe from texts: reply STOP.
- Unsubscribe from email: use the unsubscribe link or email us.
- Do not call: ask us to stop calling and we will.
- Access, update, or delete: email {{EMAIL}} and we will confirm and act on your request.
- No sale of personal information: we do not sell your personal information.

**Changes**
If we update this policy we will change the date above and post the new version on this page.

**Contact**
{{LEGAL_NAME}}, {{FULL_ADDRESS}}. {{PHONE_DISPLAY}}. Email: {{EMAIL}}
[IF DBA_NAME] {{LEGAL_NAME}} does business as {{DBA_NAME}}. [/IF]

## 7. SEO

- Page title: "{{DISPLAY_NAME}} | {{TRADE}} in {{CITY_STATE}}"
- Meta description: one or two sentences naming the main services, the main service areas, and "Call {{PHONE_DISPLAY}}." Include the promotion or the license line only if one is given above.
- Canonical URL: set SITE_URL in src/lib/seo.ts to an empty string ("") and leave it that way. Don't set it from the domain above, the business's website field or this template's own domain. The Genisys Hub sets it once the site is live on its own domain, and canonical links, og:url, the sitemap and structured data all read it.
- LocalBusiness structured data: name, phone, email, {{CITY_STATE}}, areaServed ({{SERVICE_AREA_SUMMARY}}), foundingDate (only if supplied), and sameAs (only real social/GBP links). Do not invent reviews, ratings, licenses, hours, or prices, and add no aggregateRating or Review markup at all.

## 8. FINAL CHECK

1. Name is "{{LEGAL_NAME}}" (legal pages, footer) or "{{DISPLAY_NAME}}" (display), owner is {{OWNER_NAME}}, phone is {{PHONE_DISPLAY}}, and email is {{EMAIL}}.
2. A new icon logo and favicon were generated in the brand colors.
[IF NO GBP_LINK] 3. No new sections were added; only content was replaced. [/IF]
[IF GBP_LINK] 3. No new sections were added other than the Google Reviews section; everything else only had its content replaced. [/IF]
4. "Our Services" is centered, every service has an icon in the dropdown, anything not 3 across is centered, 4-image sections are on one row, and 6-image sections are two rows of 3.
5. Client photos are matched to the correct services, every section uses different images, AI images look like real photos, and no image shows a face.
6. No image anywhere has a caption, label, or "Illustrative image" text.
7. The map is in its original section, covering the service area, with no street address pinned.
8. Our quote form (iframe id hl-form-{{FORM_ID}}, with its resize script) is in the hero and the contact section, and our chat widget (data-form="{{WIDGET_ID}}") loads once on every page, both exactly as given. No GoHighLevel / LeadConnector form or chat is left, the form grows to fit with nothing clipped, and the chat bubble covers nothing.
9. The street address appears only on the legal pages.
10. Only supplied promotions, licenses, and claims appear. No invented licensing, insurance, warranty, pricing, or review claims.
11. Exactly 9 blog posts are live.
12. Buttons, banners, header, footer, icons, and accents all use the colors from the generated logo, defined once as design tokens and applied consistently.
13. Test on desktop and mobile.
14. Our recent-work feed: its script (hl/work.js) loads once in index.html, and its placeholder div is at the top of the Gallery page above the gallery photos, both exactly as given.
15. Lovable's "Edit with Lovable" badge is hidden: the #lovable-badge rule is in the global stylesheet, exactly as given.
[IF GBP_LINK] 16. Google Reviews: the section is on the home page above the map and on the About page. Its reviews come live from the Google Maps connector through the site's server, cached so Google is asked about once a day. Every review shown is real and word for word, with the reviewer's name, photo (as Google gives it), and stars and a link to it on Google. The "Google Maps" credit and the selection note are there, "Leave us a review" opens Google, and there are no placeholder or invented reviews and no review markup. [/IF]
`

/** Every {{NAME}} the template uses. */
export const ONE_SHOT_VARIABLES = [
  'LEGAL_NAME',
  'DISPLAY_NAME',
  'DBA_NAME',
  'OWNER_NAME',
  'PHONE_DISPLAY',
  'PHONE_E164',
  'EMAIL',
  'FULL_ADDRESS',
  'CITY_STATE',
  'SERVICE_AREA_SUMMARY',
  'SERVICE_AREA_LIST',
  'TIME_ZONE',
  'DOMAIN',
  'DOMAIN_AT',
  'YEAR_STARTED',
  'EXPERIENCE_LINE',
  'LICENSE_LINE',
  'SOCIAL_LINKS',
  'GBP_LINK',
  'GBP_REVIEW_LINK',
  'GBP_PLACE_ID',
  'GBP_MATCH',
  'EXTRA_FACTS',
  'ABOUT',
  'WHY_CHOOSE_US',
  'PROMO',
  'TRADE_CLAIM_RULES',
  'BRAND_COLORS',
  'COLOR_DIRECTION',
  'TRADE',
  'REGION_CONTEXT',
  'HERO_HEADLINE',
  'HERO_COPY',
  'HERO_IMAGE',
  'PRIMARY_CTA',
  'SERVICES_LIST',
  'AI_IMAGE_SCENES',
  'CLIENT_PHOTO_URLS',
  'MAP_INSTRUCTIONS',
  'FAQ_BLOCK',
  'BLOG_TOPICS',
  'FORM_EMBED',
  'FORM_ID',
  'CHAT_WIDGET_CODE',
  'WIDGET_ID',
  'WORK_EMBED',
] as const

export type OneShotVariable = (typeof ONE_SHOT_VARIABLES)[number]
export type OneShotVars = Record<OneShotVariable, string>

/** Variables that must never be blank: the prompt (and the legal pages) don't read without them. */
export const REQUIRED_VARIABLES: OneShotVariable[] = [
  'LEGAL_NAME',
  'DISPLAY_NAME',
  'OWNER_NAME',
  'PHONE_DISPLAY',
  'PHONE_E164',
  'EMAIL',
  'FULL_ADDRESS',
  'CITY_STATE',
  'SERVICE_AREA_SUMMARY',
  'SERVICE_AREA_LIST',
  'TIME_ZONE',
  'DOMAIN',
  'DOMAIN_AT',
  'ABOUT',
  'WHY_CHOOSE_US',
  'BRAND_COLORS',
  'COLOR_DIRECTION',
  'TRADE',
  'REGION_CONTEXT',
  'HERO_HEADLINE',
  'HERO_COPY',
  'HERO_IMAGE',
  'PRIMARY_CTA',
  'SERVICES_LIST',
  'AI_IMAGE_SCENES',
  'MAP_INSTRUCTIONS',
  'FAQ_BLOCK',
  'BLOG_TOPICS',
  'FORM_EMBED',
  'FORM_ID',
  'CHAT_WIDGET_CODE',
  'WIDGET_ID',
  'WORK_EMBED',
]

/** What a blank variable means to a person, for the "missing" message. */
const VARIABLE_WORDS: Partial<Record<OneShotVariable, string>> = {
  LEGAL_NAME: 'business name',
  DISPLAY_NAME: 'business name',
  OWNER_NAME: 'owner’s name',
  PHONE_DISPLAY: 'phone number',
  PHONE_E164: 'phone number',
  EMAIL: 'email address',
  FULL_ADDRESS: 'city and state',
  CITY_STATE: 'city and state',
  SERVICE_AREA_SUMMARY: 'service area',
  SERVICE_AREA_LIST: 'service area',
  TIME_ZONE: 'time zone',
  ABOUT: 'about the business',
  WHY_CHOOSE_US: 'why customers choose them',
  SERVICES_LIST: 'services',
  TRADE: 'trade',
  FORM_EMBED: 'Genisys OS quote form',
  FORM_ID: 'Genisys OS quote form',
  CHAT_WIDGET_CODE: 'Genisys OS chat widget',
  WIDGET_ID: 'Genisys OS chat widget',
  WORK_EMBED: 'Genisys OS recent-work feed',
}

/** The missing variables in plain words, once each ("city and state, service area"); the rest by name. */
export function missingWords(names: OneShotVariable[]): string {
  return [...new Set(names.map((n) => VARIABLE_WORDS[n] ?? n.toLowerCase().replace(/_/g, ' ')))].join(', ')
}

/** "acme.com" counts; "this website" (no domain yet) doesn't. */
export const isRealDomain = (d: string) => /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(d.trim())

function holds(condition: string, vars: OneShotVars): boolean {
  const c = condition.trim()
  if (c === 'DOMAIN IS A REAL DOMAIN') return isRealDomain(vars.DOMAIN)
  const has = (name: string) => {
    const v = vars[name.trim() as OneShotVariable]
    if (v === undefined) throw new Error(`The one-shot template tests an unknown variable: ${name.trim()}`)
    return v.trim() !== ''
  }
  if (c.startsWith('NO ')) return !has(c.slice(3))
  return c.split(/\s+OR\s+/).some(has)
}

/**
 * The one-shot with every block decided and every variable filled. Throws
 * on a required variable left blank or anything left unfilled, so a broken
 * prompt never reaches Lovable.
 */
export function renderOneShot(vars: OneShotVars, template = ONE_SHOT_TEMPLATE): string {
  const blank = REQUIRED_VARIABLES.filter((k) => !(vars[k] ?? '').trim())
  if (blank.length) throw new Error(`The one-shot is missing: ${missingWords(blank)} (${blank.join(', ')}).`)
  const out: string[] = []
  let block: { keep: boolean } | null = null
  for (const line of template.split('\n')) {
    const inline = /^\s*\[IF ([^\]]+)\]\s?(.*?)\s?\[\/IF\]\s*$/.exec(line)
    if (inline) {
      if (!block || block.keep) {
        if (holds(inline[1], vars)) out.push(inline[2])
      }
      continue
    }
    const open = /^\s*\[IF ([^\]]+)\]\s*$/.exec(line)
    if (open) {
      if (block) throw new Error('The one-shot template nests [IF] blocks, which it can’t.')
      block = { keep: holds(open[1], vars) }
      continue
    }
    if (/^\s*\[\/IF\]\s*$/.test(line)) {
      if (!block) throw new Error('The one-shot template closes an [IF] block it never opened.')
      block = null
      continue
    }
    if (!block || block.keep) out.push(line)
  }
  if (block) throw new Error('The one-shot template leaves an [IF] block open.')
  // A dropped block leaves its blank lines behind: at most one empty line in a row.
  const text = out.join('\n').replace(/\n{3,}/g, '\n\n')
  // One pass, so a value is never read as a variable itself.
  const filled = text.replace(/\{\{([A-Z0-9_]+)\}\}/g, (_m, name: string) => {
    const v = vars[name as OneShotVariable]
    if (v === undefined) throw new Error(`The one-shot template uses an unknown variable: ${name}`)
    return v.trim()
  })
  const left = /\{\{[A-Z0-9_]+\}\}|\[\/?IF\b/.exec(filled)
  if (left) throw new Error(`The one-shot still has "${left[0]}" in it.`)
  return filled.trim() + '\n'
}
