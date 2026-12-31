# SEO: the next tier (December 2026)

Clients judge us on leads, meaning calls and quote requests. Our sites now get impressions: about 63,300 across the 123 kept sites for Nov 24 – Dec 21. They get almost no clicks: 332, a CTR of about 0.5%. Nine blog posts per site got Google showing the sites. The next tier is about turning those showings into clicks, and clicks into calls.

## What the engine does today

Per site, when a run is queued (the weekly schedule has been **off** since 2026-10-27, and posts have been written by hand in chat since 2026-12-09):

1. **Collect.** Crawls up to 40 pages of raw HTML, runs a deterministic technical audit, PageSpeed (mobile lab) and a Search Console summary (28 days vs the prior 28; top queries and pages; up to 30 "striking distance" rows; page trends). Snapshots the repo and folds in onboarding answers as business facts.
2. **Research.** Claude with web search and fetch looks at local competitors, permits and seasonal demand.
3. **Plan.** Claude writes the week's plan: quick wins (owner engine, genisys or client), new post briefs (ramp to about 12 posts, then about 2 a week, only for gaps), refreshes of slipping posts, human tasks and the client inputs needed.
4. **Write.** Blog posts as JSON (`src/content/blog/<slug>.json`), plus up to 5 **title/meta-description** overrides (`src/content/seo/pages.json`), and only when the planner happens to choose them.
5. **Commit, ship, publish, verify.** PR → CI → merge (autopilot) or review → Lovable publish via MCP → live check, IndexNow, sitemap submit → report.
6. **Foundation (one time):** blog loader, absolute canonicals, BlogPosting/FAQ schema, sitemap, llms.txt, robots, IndexNow key, CI check.

Outside the runs, the Hub also does GSC auto-connect, portfolio sweeps (`/seo/all`: clicks, impressions and per-page index inspection), GSC health (sitemap errors, redirects, lost verification), the domain guard, and the site watch.

### What it doesn't do, or does poorly

- **It barely saw striking distance on our sites.** The floor was a flat 20 impressions over 28 days (50 over 90 days for small sites), built for sites with tens of thousands of impressions. Ours have a few hundred to a few thousand. Of the 460 real striking pairs in the Dec 30 data, **only 24 cleared that floor**. Royal Driveway's 45 pairs top out at 19 impressions, so the engine saw none of them.
- **The money pages get nothing.** 268 of those 460 pairs are on **city and service pages**: 2,291 impressions and **1 click**. 128 of the pairs are "… near me" searches: 953 impressions, **0 clicks**. The engine's on-page lever (title/description) only fires if the planner thinks of it, and it can't touch H1s, page copy, internal links or schema.
- **Indexing.** 661 sitemap pages aren't indexed (441 "Discovered – currently not indexed", 204 "URL is unknown to Google"). 175 of them are **service or city pages**, and 66 of the 106 sites with index data have at least one. Nothing in the engine acts on the per-page index results the portfolio sweep already stores.
- **Stale sites.** 27 kept sites have had no SEO work logged since before Dec 1 (Royal Driveway Oct 20, C&J and Variety Pros Oct 27, Immaculate, Done Rite and Roof Doc Nov 22).
- **Data hygiene.** The site named "No" (`nxrth007/randolph-kyte`) reports through `allappliancerepairs.org`, the churned All Appliance property. Its 105 "striking" pairs aren't its own.

## The next tier, ranked by likely lead impact

| # | Item | Why it brings leads | Size in our data | Effort / risk | Automatable? |
|---|------|--------------------|------------------|---------------|--------------|
| 1 | **Striking-distance retitles for money pages:** title, meta description and **H1 + opening paragraph** of the exact page that ranks, built from the searches it already shows for ("pressure washing service near me" → the Fair Oaks page). | These are people searching for the service in the client's area. Moving from position 7 to 3 is roughly 2–3× the clicks, and a title that names the service and the place wins the click at the same position. | 268 pairs on city and service pages, ~2,300 impressions, 1 click. Rough upside ≈ **220 more clicks every 28 days** across the portfolio, about 1.7× today. | Low. Titles/descriptions are data-only (pages.json). H1/copy is a small Lovable or code edit per page. | Titles/descriptions: **yes, now** (engine on_page, driven by the new page list). H1/copy: semi (engine writes the Lovable prompt; a person or a future `pages.json` v2 applies it). |
| 2 | **Index the money pages:** links from the menu/footer and from indexed pages to every service/city page, unique local content on thin siblings, and hubs (/services, /service-areas) that actually list their children. | A page that isn't indexed can't rank or get a call. Discovered/unknown usually means weak internal links and thin, near-duplicate copy. | 175 service/city pages unindexed across 66 sites. | Low to medium. Template-level link fixes are one change per template family. | Detection: **yes, now** (the report). Fix: per template, by hand or Lovable prompt. Later, an engine "internal links" overlay. |
| 3 | **CTR fixes for page-one pages that don't get clicked.** | Free clicks. The ranking is already there. | Flagged per site by the new report (needs page-one rows with 30+ impressions). | Low. | **Yes**, the same on_page path as #1. |
| 4 | **Calls to action on the pages that get impressions:** call button and quote form above the fold on city/service pages, click-to-call on mobile, the city in the CTA. | Turns the clicks we get into calls. Today some city pages end without a CTA band. | Every template. | Low. | Template change (one PR per template family). |
| 5 | **Stale-site sweep:** any kept site with no work in 21+ days gets #1–#3 first, before any new post. | These have the oldest striking data and the most drift. | 27 sites (Royal Driveway, Immaculate, C&J, Variety Pros, Done Rite, Roof Doc…). | Low. | The report flags them. Runs still need Alex's yes. |
| 6 | **Schema that matches the business:** the right LocalBusiness subtype (RoofingContractor, Plumber…), one `@id` that Service and area pages point to as provider, `areaServed`, breadcrumbs, FAQ. `sameAs` only for **known** profiles. Never review/rating markup without real reviews. | Helps Google tie pages to the business and the area, and helps AI answers cite it. Small direct click effect. | Most templates already have a base. Gaps are the `@id` linking, wrong types on area pages, and placeholder `sameAs`. | Low. | Template change. The engine can check it in the audit. |
| 7 | **Google Business Profile linkage:** the website link on the GBP, NAP consistency, `sameAs` to the GBP. | The map pack drives most local calls, and only 3 of 37 profiles link to our sites (Dec 9). | High impact, but off-site. | Needs the client or manager access. | No (human task; the plan already lists it). |
| 8 | **City/service page gaps:** a new page only where a real search shows up with no page to answer it (e.g. "gutter installation brooklyn" at position 77) **and** the client confirms they offer it there. | New money pages for searches that already have demand. | Per site, from query data. | Medium, and it needs client facts. Never city-swapped doorway pages. | Detection yes. Writing needs facts. |
| 9 | **Page speed / Core Web Vitals:** fix clear failures only. | Table stakes, and it rarely beats relevance. | PSI is already collected weekly. | Varies. | Audit already flags them. |
| 10 | **Sitemap errors / redirects / lost verification** (GSC health). | Hygiene: keeps everything else working. | About 14 sitemap read errors, 3 homepage redirects, 3 lost verifications. | Low. | Already detected in `/api/seo/gsc/health`. Fix by hand. |

Not on the list: more blog volume. Posts got the impressions, but the clicks we're missing are on pages that already rank.

## What this PR adds

- `src/lib/seo/next-tier.ts` (pure, tested): striking pages grouped by page with an estimated click gain (money pages weighted 1.5×), page-one CTR gaps, unindexed pages with the fix each coverage state calls for (money pages first), stale-site detection, Search Console properties shared by two sites, a plain-text report, and the lines the weekly planner now sees.
- **Engine:** the striking floor scales with the site (`strikingFloor`: 5 under 2,000 impressions, 10 under 5,000, 20 above; 10 over the 90-day window for small sites). The weekly plan's dossier gets "Existing pages to retitle first" and "Pages on page one that people see but don't click". The plan task tells it to spend the engine's title/description fixes there first, plus a Lovable prompt for the matching H1 and opening copy. Blog cadence, gates, caps (≤5 on-page changes a week, 20–65 / 70–170 chars, no self-ranking, unique titles) are unchanged.
- `GET /api/seo/next-tier` (read-only, Alex + Ethan): the ranked report from the last portfolio sweep. It never calls Google. `?format=text`, `?site=<id>`, `?all=1`, `?limit=N`.
  - `node scripts/hub.mjs GET "/api/seo/next-tier?format=text&limit=15"`

## Next steps after merge (need a yes)

1. Run a fresh portfolio sweep, read the report, and do #1–#2 by hand on the top 10 sites (the same "in chat" flow as the posts).
2. One template PR per family for #2/#4/#6 (hub links, area-page CTA band, schema `@id`).
3. Decide whether to turn the weekly schedule back on for a few sites in review mode, now that the plan aims at the pages that rank.
4. Fix the "No" site's Search Console property.
