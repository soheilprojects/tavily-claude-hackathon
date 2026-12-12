# Progress

## Done
- Private repo: https://github.com/soheilprojects/tavily-claude-hackathon (branch `main`)
- `.env` holds `TAVILY_API_KEY` and `ANTHROPIC_API_KEY`; both checked against the live APIs on 2026-12-11 (200 OK). `.env` is gitignored.

- `starter/` app (agent.py CLI, app.py Streamlit, tavily_tools.py): smoke test passed 2026-12-11, gave a cited answer with live same-day sources. Streamlit runs at http://localhost:8501.

## Key files
- `.env.example`: blank key template (committed)
- `.gitignore`: ignores `.env*` except the example

- Idea: food-truck tracker. Vendor data layer (JS + SQLite via `node:sqlite`) in `src/db/`, with tests and seed data; see README "Data layer".

## Next
- Tavily ingestion: crawl `listCrawlable()` sources, extract stops, write `merchant_schedules` with `source_id` + confidence.
- Consumer model (users, follows, notification radius).
- UI.

## Open questions
- Seed schedules are sample data; replace with real times from Tavily.
