# PRD: Seattle Food Truck Finder

_Last updated 2026-12-12. Status reflects the code on `main` plus the team's planning doc. Nothing here was re-run end to end; "Done" means the code exists in the repo._

**Legend:** ✅ Done · 🟡 Partial · ⬜ To do

## 1. Problem and goal

Seattle food trucks post where they'll be on their own sites, Instagram, Facebook and a few directories, so there is no single place to see who is open near you right now. We aggregate that scattered information (using Tavily to find and extract it, Claude to parse it) into one map-and-list product that answers: **"Which trucks are open near me, today or this week, and will you tell me when my favorites are close?"**

## 2. Users

| User | Needs |
|---|---|
| **Consumer** (office worker, resident) | Find open trucks by cuisine, diet and time; follow favorites; get alerted when one is within a set radius of home or work |
| **Truck owner (vendor)** | Get listed without effort; see how many followers are nearby |
| **Company / group** (stretch) | Coordinate lunch trucks for an office (profile has a Company field today) |

## 3. Phases

### Phase 0: Setup ✅
- ✅ Private repo, `.env` template, Tavily + Anthropic keys verified (2026-12-11)
- ✅ `starter/` Python agent + Streamlit smoke test

### Phase 1: Data model ✅ (not yet used by the app)
Planned in the doc: merchants, merchant_schedules, merchant_sources; menus in v2.
- ✅ SQLite schema (`src/db/schema.sql`): merchants, tags, locations, sources, recurring schedules, one-off schedules, submissions
- ✅ Repositories: merchant search by tag/text, open-now and nearby search, recurring-schedule expansion, intake approve/reject, distance helpers
- ✅ Tests (`test/*.test.js`) and seed data for the doc's truck list
- 🟡 **Two stores exist.** The web app writes to `web/data/trucks.json`; the SQLite layer in `src/db` is not connected. Decide which wins (see Open questions).
- ⬜ Menus table (planned v2; menus currently live inside the JSON truck record)

### Phase 2: Data gathering ("aggregate from multiple sites") 🟡
- ✅ Seed merchant list from the doc: 53 trucks loaded (`web/data/trucks.json`)
- ✅ Tavily search to discover truck websites (`/api/discover`, `npm run seed -- --discover`)
- ✅ Tavily extract of each site and menu page; Claude pulls name, cuisine, dietary tags, contact, menu items
- ✅ Schedule extraction in four ways: embedded Google Calendar (.ics), "Add to Calendar" links, dated text (Claude), schedule images (Claude vision)
- ✅ Review/social links via Tavily search (Yelp, Instagram, Facebook…); rating parsed from Yelp/Google/Foursquare snippets
- ✅ Geocoding via OpenStreetMap, cached
- ✅ Photos found online (46 of 53 trucks)
- 🟡 **Schedule coverage is the weak spot:** the committed data has **0 stored stops**, 3 trucks with a calendar, 12 with a schedule image, 5 with a rating, 11 with menus. Until stops are ingested, "open now" is empty.
- ⬜ Per-source parsers for Instagram / Facebook posts (Off the Rez posts only there)
- ⬜ Nextdoor and Foursquare as sources (doc lists them; only links/snippets are collected today)
- ⬜ Scheduled re-crawl (refresh is manual per truck: `/api/trucks/:id/refresh`)
- ⬜ Confidence scoring and staleness flag on web data (the SQLite layer has `confidence`; the web pipeline does not)
- ⬜ Dedupe of the same truck across sources

### Phase 3: Consumer app (web) 🟡
- ✅ Map + truck list, Leaflet; filters on top of the map with icons
- ✅ Search/filter: cuisine, vegan, gluten free, open now / today / this week / specific weekday
- ✅ Food-type thumbnails in the list and on map pins
- ✅ Detail panel opening beside the list: yellow partial-fill stars, directions link, hours with "open now" and expandable week, photos, menu highlights with Popular chip, online-link icons, "where this info came from" with sources
- ✅ Follow/unfollow trucks
- ✅ Profile: home and work address, notification radius; radius circle and Home/Work pins on map; list sorted by distance from Work
- ✅ "Open now" re-evaluated every minute
- 🟡 Layout feedback from the doc ("Mock Up Images" section) is implemented per the code; needs a visual check against the mockups
- ⬜ Menu item images (only where available; not collected yet)
- ⬜ Accounts/login (profile and follows are stored per anonymous client id)

### Phase 4: Notifications and mobile 🟡
- ✅ "Trucks near you" list shows followed trucks within the radius on the Following page
- ✅ Today's alerts: `POST /api/alerts` (`web/lib/notify.js`) matches today's stops (Seattle time) of followed trucks against Home, Work and current location. Shown in a top-bar bell with an inbox, an in-page toast, and a browser notification (Notification API) once per stop. The client checks on load, after follow/profile/radius changes, and every 5 min
- ⬜ Push notifications with the site closed (web push via service worker, or the phone app)
- ⬜ iOS Live Activity
- 🟡 Matching stops to followers: done per request on the server; no background job yet (needs push to be useful)

### Phase 5: Vendor features 🟡
- ✅ Intake form: submit a truck website, live ingest log, truck added to the map
- ✅ Owner flag on submission (`owner`)
- ✅ Vendor dashboard: follower count and followers' rounded locations by neighborhood (Home/Work rounded to ~1 km before storage)
- ⬜ Owner verification and ability to edit/correct their schedule
- ⬜ Approval queue for submissions in the UI (logic exists in `src/db/submissions.js`)
- ⬜ "Type of customer" breakdown on the dashboard (doc leaves it blank; define first)
- ⬜ Company grouping/analytics (field is collected, unused)

### Phase 6: Quality, launch ⬜
- ⬜ Replace seed/sample schedules with real ones and verify a sample by hand
- ⬜ Tests for the web pipeline (tests cover only `src/db`)
- ⬜ Rate limits and error handling on Tavily/Claude/Nominatim; cost cap per refresh
- ⬜ Deploy (Vercel was discussed in tooling; nothing configured)
- ⬜ Terms/robots check for scraped sources

## 4. Success metrics (proposed)
- ≥ 70% of listed trucks have a stop in the next 7 days with a known source
- "Open now" correct on a hand-checked sample of 10 trucks
- A followed truck within the radius appears within 15 min of its stop starting

## 5. Open questions
1. Which store is source of truth: `trucks.json` or SQLite? (Recommend SQLite; port `web/lib/store.js` to `src/db`.)
2. Notifications: web push, native iOS app, or SMS/email for the hackathon demo?
3. What does "Type of customer" mean on the vendor dashboard (commuter, resident, office)?
4. Do we show trucks with only private-event/catering schedules (e.g. Sunny Up)?
5. Menus: stay inside the truck record or move to a `merchant_menus` table?

## 6. Source of truth for this doc
- Team planning Google Doc (data gathering, consumer/vendor features, truck list, data model, mockup feedback)
- `README.md` (Data layer), `web/README.md` (pipeline), `PROGRESS.md`
