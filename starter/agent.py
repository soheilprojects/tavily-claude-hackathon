"""Minimal Claude + Tavily agent: a manual tool-use loop you can bend to any challenge.

    python agent.py "What changed in the EU AI Act this month and who is affected?"

Swap SYSTEM_PROMPT and the tools in tavily_tools.py for the challenge; keep the loop.
"""

from __future__ import annotations

import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from typing import Callable

from dotenv import load_dotenv

load_dotenv()

import anthropic  # noqa: E402

from tavily_tools import TOOLS, run_tool  # noqa: E402

MODEL = os.environ.get("CLAUDE_MODEL", "claude-opus-5-5")
EFFORT = os.environ.get("CLAUDE_EFFORT", "medium")  # low | medium | high | xhigh | max
MAX_TURNS = 12

SYSTEM_PROMPT = """You are a research agent with real-time web access through Tavily tools.
Today's date matters: prefer recent sources and say when information may be stale.
Work in this order: plan briefly, search with focused queries (run independent searches in
parallel), extract full pages only when snippets are not enough, then answer.
Cite every factual claim with [n] markers and end with a numbered Sources list of URLs.
If sources disagree or evidence is thin, say so plainly."""

client = anthropic.Anthropic()  # reads ANTHROPIC_API_KEY (or an `ant auth login` profile)

Event = dict
Emit = Callable[[Event], None]


def _default_emit(ev: Event) -> None:
    kind = ev["type"]
    if kind == "thinking" and ev["text"]:
        print(f"\n\033[90m[thinking] {ev['text'][:400]}\033[0m")
    elif kind == "tool_call":
        print(f"\n\033[36m-> {ev['name']}({json.dumps(ev['input'])[:200]})\033[0m")
    elif kind == "tool_result":
        flag = "ERROR " if ev["is_error"] else ""
        print(f"\033[33m<- {flag}{ev['name']}: {len(ev['content'])} chars\033[0m")
    elif kind == "text":
        print("\n" + ev["text"])
    elif kind == "notice":
        print(f"\n\033[35m[{ev['text']}]\033[0m")


def run_agent(question: str, emit: Emit = _default_emit, history: list | None = None) -> tuple[str, list]:
    """Runs the loop. Returns (final_text, messages) so callers can continue the conversation."""
    messages = list(history or []) + [{"role": "user", "content": question}]

    for _ in range(MAX_TURNS):
        response = client.beta.messages.create(
            model=MODEL,
            max_tokens=16000,
            system=SYSTEM_PROMPT,
            tools=TOOLS,
            messages=messages,
            thinking={"type": "adaptive", "display": "summarized"},
            output_config={"effort": EFFORT},
            # If a safety classifier declines, the API re-runs on a fallback model in the same call.
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
        )

        # Always append the full content (thinking blocks included) to keep the history valid.
        messages.append({"role": "assistant", "content": response.content})

        tool_uses = []
        for block in response.content:
            if block.type == "thinking":
                emit({"type": "thinking", "text": block.thinking})
            elif block.type == "text":
                emit({"type": "text", "text": block.text})
            elif block.type == "tool_use":
                tool_uses.append(block)
                emit({"type": "tool_call", "name": block.name, "input": block.input})

        if response.stop_reason == "refusal":
            emit({"type": "notice", "text": "Model declined this request."})
            break
        if response.stop_reason == "max_tokens":
            emit({"type": "notice", "text": "Hit max_tokens; answer may be cut off."})
            break
        if response.stop_reason == "pause_turn":
            continue
        if not tool_uses:  # end_turn
            break

        # Run all tool calls from this turn in parallel; return every result in ONE user message.
        with ThreadPoolExecutor(max_workers=8) as pool:
            outputs = list(pool.map(lambda b: run_tool(b.name, dict(b.input)), tool_uses))

        results = []
        for block, (content, is_error) in zip(tool_uses, outputs):
            emit({"type": "tool_result", "name": block.name, "content": content, "is_error": is_error})
            results.append({"type": "tool_result", "tool_use_id": block.id,
                            "content": content, "is_error": is_error})
        messages.append({"role": "user", "content": results})
    else:
        emit({"type": "notice", "text": f"Stopped after {MAX_TURNS} turns."})

    final = "\n".join(b.text for b in messages[-1]["content"]
                      if getattr(b, "type", None) == "text") if messages[-1]["role"] == "assistant" else ""
    return final, messages


if __name__ == "__main__":
    q = " ".join(sys.argv[1:]) or "What are the three biggest AI announcements this week? Cite sources."
    run_agent(q)
