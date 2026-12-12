# Claude + Tavily starter agent

A ~150-line agent: Claude Opus 5.5 runs a tool-use loop over five Tavily tools
(search, extract, map, crawl, research), with a CLI and a Streamlit demo UI.

## Run it (5 minutes)

```bash
python3 -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env        # paste ANTHROPIC_API_KEY (from the event Org) and TAVILY_API_KEY
python agent.py "Compare the 3 newest open-weight LLMs released this month, with sources"
streamlit run app.py        # demo UI with live trace
```

## Files

| File | What to change on the day |
|---|---|
| `agent.py` | `SYSTEM_PROMPT` (the challenge's persona/output format), `EFFORT`, `MAX_TURNS` |
| `tavily_tools.py` | Add domain tools (e.g. `save_lead`, `send_alert`) next to the Tavily ones; delete the ones you don't need |
| `app.py` | The demo surface. Swap the chat for a form/table if the challenge is a pipeline |

## Design choices (why it looks like this)

- **Manual loop, not the SDK tool runner**: easy to log every step for the demo trace and to add human approval.
- **Parallel tool calls**: all `tool_use` blocks in a turn run concurrently; results go back in one message.
- **Errors are returned to Claude** (`is_error: true`), so a bad URL doesn't crash the run.
- **Output clipping** (`MAX_CHARS`) protects the context window and your token bill.
- **`effort="medium"`** is Opus 5.5's default; raise to `high` for harder reasoning, `low` for speed.
- **Server-side fallback** (`fallbacks="default"`) re-runs on a fallback model if a safety classifier declines.

## Zero-code alternative: Tavily MCP inside the Claude API

Claude can call Tavily's hosted MCP server directly (no tool handlers to write). Good for a fast first prototype:

```python
resp = client.beta.messages.create(
    model="claude-opus-5-5", max_tokens=16000,
    betas=["mcp-client-2025-11-20"],
    mcp_servers=[{"type": "url", "name": "tavily",
                  "url": f"https://mcp.tavily.com/mcp/?tavilyApiKey={os.environ['TAVILY_API_KEY']}"}],
    tools=[{"type": "mcp_toolset", "mcp_server_name": "tavily"}],
    messages=[{"role": "user", "content": "What happened in Seattle tech news today?"}],
)
```

(Not yet run against the live API; test it Friday night with real keys.)
