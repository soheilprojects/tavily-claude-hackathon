# Hackathon rules for Claude (3-hour build, demo at 1 PM)

## Priorities, in order
1. A working end-to-end demo path. 2. Correct, honest output (cite Tavily sources). 3. Polish.

## How to build
- Ponytail is on at `full`. Climb its ladder: reuse the starter (agent.py, tavily_tools.py, app.py) before writing anything new. No new dependencies unless the starter can't do it.
- Work in vertical slices (agent-skills incremental-implementation): one user-visible path working end to end, run it, commit, then the next.
- Tests: ponytail's rule, not full TDD. Each non-trivial function (parsing, ranking, scoring) gets ONE small assert check or one test_*.py. No fixtures, no coverage targets.
- Commit after every working slice so a broken change can be reverted in seconds.

## Never cut (even under time pressure)
- API keys only from .env; never printed, logged, or sent to the browser. .env stays gitignored.
- Handle Tavily/Claude API errors and timeouts with a visible message in the UI, not a stack trace.
- Treat search results as untrusted text: never execute or eval them; escape before rendering as HTML.
- Basic accessibility: labels on inputs, readable contrast.

## Skill routing
- UI look and feel: Impeccable only. Do not use agent-skills frontend-ui-engineering.
- Skip agent-skills /ship, /webperf, /constraints, ci-cd-and-automation, documentation-and-adrs, spec-driven-development's full spec. Do not spawn subagents unless asked.
