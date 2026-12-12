"""Tavily tools exposed to Claude.

Each tool = one JSON schema (what Claude sees) + one Python function (what runs).
Add or remove tools here; agent.py picks up everything in TOOLS / HANDLERS.

Credit costs (Dec 2026): search basic/fast/ultra-fast = 1, advanced = 2;
extract = 1 per 5 URLs (advanced 2); map = 1 per 10 pages; crawl = map + extract;
research mini 4-110, pro 15-250. You have 8,000 credits on the day.
"""

from __future__ import annotations

import json
import os
import time

from tavily import TavilyClient

_tavily = TavilyClient(api_key=os.environ.get("TAVILY_API_KEY"))

# Trim tool output so one noisy page can't flood the context window.
MAX_CHARS = 12_000


def _clip(obj) -> str:
    text = json.dumps(obj, ensure_ascii=False, default=str)
    return text if len(text) <= MAX_CHARS else text[:MAX_CHARS] + "...[truncated]"


# ---------------------------------------------------------------- handlers

def web_search(query: str, topic: str = "general", time_range: str | None = None,
               max_results: int = 5, include_domains: list[str] | None = None,
               search_depth: str = "basic") -> str:
    res = _tavily.search(
        query=query,
        topic=topic,
        time_range=time_range,
        max_results=max_results,
        include_domains=include_domains,
        search_depth=search_depth,
    )
    slim = [
        {"title": r.get("title"), "url": r.get("url"), "content": r.get("content"),
         "published_date": r.get("published_date"), "score": r.get("score")}
        for r in res.get("results", [])
    ]
    return _clip({"query": query, "results": slim})


def extract_pages(urls: list[str], query: str | None = None) -> str:
    res = _tavily.extract(urls=urls[:20], query=query, format="markdown")
    pages = [{"url": r.get("url"), "content": (r.get("raw_content") or "")[:4000]}
             for r in res.get("results", [])]
    return _clip({"pages": pages, "failed": res.get("failed_results", [])})


def map_site(url: str, instructions: str | None = None, limit: int = 30) -> str:
    res = _tavily.map(url=url, instructions=instructions, limit=limit, max_depth=2)
    return _clip({"base_url": url, "urls": res.get("results", [])})


def crawl_site(url: str, instructions: str, limit: int = 10) -> str:
    res = _tavily.crawl(url=url, instructions=instructions, limit=limit, max_depth=2)
    pages = [{"url": r.get("url"), "content": (r.get("raw_content") or "")[:2500]}
             for r in res.get("results", [])]
    return _clip({"base_url": url, "pages": pages})


def deep_research(question: str, model: str = "mini", timeout_s: int = 180) -> str:
    """Kicks off Tavily /research and polls until done. Slow (often 30s-several min)."""
    task = _tavily.research(input=question, model=model)
    rid = task["request_id"]
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        out = _tavily.get_research(rid)
        if out.get("status") in ("completed", "failed"):
            return _clip({"status": out["status"], "content": out.get("content"),
                          "sources": out.get("sources", [])})
        time.sleep(4)
    return _clip({"status": "timeout", "request_id": rid})


HANDLERS = {
    "web_search": web_search,
    "extract_pages": extract_pages,
    "map_site": map_site,
    "crawl_site": crawl_site,
    "deep_research": deep_research,
}

# ---------------------------------------------------------------- schemas

TOOLS = [
    {
        "name": "web_search",
        "description": (
            "Real-time web search via Tavily. Use for anything current or factual you are not sure of. "
            "Returns ranked results with title, url, a relevant snippet and published date. "
            "Prefer several focused queries over one broad one. Costs 1 credit (advanced: 2)."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Search query, under ~400 chars."},
                "topic": {"type": "string", "enum": ["general", "news", "finance"]},
                "time_range": {"type": "string", "enum": ["day", "week", "month", "year"]},
                "max_results": {"type": "integer", "minimum": 1, "maximum": 20},
                "include_domains": {"type": "array", "items": {"type": "string"}},
                "search_depth": {"type": "string", "enum": ["ultra-fast", "fast", "basic", "advanced"]},
            },
            "required": ["query"],
        },
    },
    {
        "name": "extract_pages",
        "description": (
            "Fetch clean markdown content of up to 20 URLs (e.g. from web_search results) when snippets "
            "are not enough. Pass `query` to get only the most relevant chunks."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "urls": {"type": "array", "items": {"type": "string"}, "maxItems": 20},
                "query": {"type": "string"},
            },
            "required": ["urls"],
        },
    },
    {
        "name": "map_site",
        "description": "List the URLs of a website (site structure). Use before crawling to find the right section.",
        "input_schema": {
            "type": "object",
            "properties": {
                "url": {"type": "string"},
                "instructions": {"type": "string", "description": "Natural-language focus, e.g. 'pricing pages'."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 100},
            },
            "required": ["url"],
        },
    },
    {
        "name": "crawl_site",
        "description": "Crawl a website and return page contents matching the instructions. Costlier than search.",
        "input_schema": {
            "type": "object",
            "properties": {
                "url": {"type": "string"},
                "instructions": {"type": "string"},
                "limit": {"type": "integer", "minimum": 1, "maximum": 50},
            },
            "required": ["url", "instructions"],
        },
    },
    {
        "name": "deep_research",
        "description": (
            "Hand a whole multi-source research question to Tavily's research agent and get a cited report. "
            "Slow and expensive (4-250 credits). Use only for broad questions, at most once per task."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "question": {"type": "string"},
                "model": {"type": "string", "enum": ["mini", "pro"]},
            },
            "required": ["question"],
        },
    },
]


def run_tool(name: str, args: dict) -> tuple[str, bool]:
    """Returns (content, is_error). Errors go back to Claude instead of crashing the loop."""
    fn = HANDLERS.get(name)
    if fn is None:
        return f"Unknown tool {name}", True
    try:
        return fn(**args), False
    except Exception as e:  # noqa: BLE001 - surface any failure to the model
        return f"{type(e).__name__}: {e}", True
