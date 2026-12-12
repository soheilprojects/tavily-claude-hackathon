# Progress

## Done
- Private repo: https://github.com/soheilprojects/tavily-claude-hackathon (branch `main`)
- `.env` holds `TAVILY_API_KEY` and `ANTHROPIC_API_KEY`; both checked against the live APIs on 2026-12-11 (200 OK). `.env` is gitignored.

- `starter/` app (agent.py CLI, app.py Streamlit, tavily_tools.py): smoke test passed 2026-12-11, gave a cited answer with live same-day sources. Streamlit runs at http://localhost:8501.

## Key files
- `.env.example`: blank key template (committed)
- `.gitignore`: ignores `.env*` except the example

- Idea: food-truck tracker. Vendor data layer (JS + SQLite via `node:sqlite`) in `src/db/`, with tests and seed data; see README "Data layer".
- Consumer model: consumers, saved places with radius, follows, and an update feed of followed trucks stopping nearby (`src/db/consumers.js`, `src/db/updates.js`).

## Next
See `docs/PRD.md` for phased status. Top gaps: stored schedules (0 stops in `web/data/trucks.json`), pick one store (JSON vs SQLite), push notifications, vendor approval/edit.

- Web app (`web/`): Tavily+Claude ingestion, map UI, follows, profile, intake form, vendor dashboard are built.
- PRD with phases: `docs/PRD.md`.
- Run `refreshUpdates()` after `expandRecurring()` / ingestion (cron or job).
- Push delivery of consumer updates (email/SMS/web push); today the SQLite feed is pull-only.
- MCP server so agents can follow merchants and pull updates (v2).

## Open questions
- Seed schedules are sample data; replace with real times from Tavily.
