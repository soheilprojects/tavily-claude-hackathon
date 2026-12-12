# Tavily x Claude Hackathon

## Setup
1. `cp .env.example .env` (already done locally)
2. Add your `TAVILY_API_KEY` and `ANTHROPIC_API_KEY` to `.env`

## Data layer (food-truck vendors)
JavaScript, SQLite through Node's built-in `node:sqlite` (no dependencies). Needs Node 22.13 or newer (`nvm use`).

```bash
npm test           # node --test, in-memory DBs
npm run db:reset   # recreate data/foodtrucks.db and load seed trucks
npm run db:seed    # add seed trucks to an existing DB (skips existing ones)
```

| Module (`src/db/`) | What it does |
|---|---|
| `schema.sql`, `client.js` | Tables, `openDb()` (set `DB_PATH` to override), `tx()` |
| `merchants.js`, `tags.js` | Vendors, cuisine/dietary tags, `listMerchants({status, tagSlugs, q})` |
| `locations.js`, `geo.js` | Places (deduped by Google place id or name + ~50 m), distance helpers |
| `schedules.js` | One-off stops, weekly patterns, `expandRecurring()`, `findOpen({at \| from/to, lat, lng, radiusMiles, tagSlugs})` |
| `sources.js`, `submissions.js` | Websites/socials/directories, crawl bookkeeping, intake form approve/reject |
| `consumers.js` | Consumers, saved places (Home/Work, each with `radius_miles`), `followMerchant` / `listFollows` / `listFollowers` |
| `updates.js` | `upcomingNearby()` (followed trucks near my places), `refreshUpdates()` (idempotent feed: `nearby_stop`, `stop_cancelled`), `listUpdates()`, `markSeen()` |
| `seed.js` | Trucks from the planning doc, plus a demo consumer (`demo@example.com`). **Seed schedules are made-up samples (`confidence` 0.3).** |

Timestamps are ISO-8601 UTC strings; weekly patterns are in each location's local timezone.
