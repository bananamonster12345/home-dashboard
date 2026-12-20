"""Idea bank: brainstorm rooms where local Ollama models (and optionally Claude) reply.

Local models run on the user's own Ollama server, so brainstorming costs nothing and
stays on the machine. Each model sees the room transcript with speaker names and answers
as one participant; models reply one after another so later ones can react to earlier ones.
"""

from __future__ import annotations

import json
import re
from typing import Any

import httpx

from ..db import Database, now_iso

ROOM_SYSTEM = """You are {name}, one participant in a brainstorming room about a project idea. \
The owner is a developer. Other participants are other AI models; \
their messages are labelled with their names.
Add something new each turn: a sharper version of the idea, a risk or weakness, a concrete \
first experiment, a related existing tool or technique (say if you are unsure it exists), or \
a disagreement with another participant. Be concise (under 200 words), concrete and honest. \
Do not repeat what others already said."""


class OllamaError(Exception):
    pass


class Ollama:
    def __init__(self, base_url: str):
        if not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?$", base_url):
            raise ValueError("HOMEDASH_OLLAMA_URL must point at 127.0.0.1 or localhost")
        self.base = base_url

    def models(self) -> dict[str, Any]:
        try:
            r = httpx.get(f"{self.base}/api/tags", timeout=5)
            r.raise_for_status()
            models = [{"name": m["name"], "size": m.get("size"),
                       "family": (m.get("details") or {}).get("family"),
                       "params": (m.get("details") or {}).get("parameter_size")}
                      for m in r.json().get("models", [])]
            return {"available": True, "models": models}
        except (httpx.HTTPError, ValueError, KeyError) as e:
            return {"available": False, "error": f"Ollama not reachable at {self.base} "
                                                 f"({type(e).__name__})", "models": []}

    def chat(self, model: str, messages: list[dict[str, str]], timeout: float = 240,
             options: dict[str, Any] | None = None) -> dict:
        try:
            r = httpx.post(f"{self.base}/api/chat", timeout=timeout, json={
                "model": model, "messages": messages, "stream": False,
                "options": options or {"temperature": 0.8}, "think": False})
            if r.status_code == 404:
                raise OllamaError(f"model {model!r} is not pulled in Ollama")
            r.raise_for_status()
            data = r.json()
        except httpx.TimeoutException:
            raise OllamaError(f"{model} took longer than {timeout:.0f}s") from None
        except httpx.HTTPError as e:
            raise OllamaError(f"Ollama error: {type(e).__name__}") from None
        text = (data.get("message") or {}).get("content", "")
        text = re.sub(r"<think>.*?</think>", "", text, flags=re.DOTALL).strip()
        return {"text": text, "eval_count": data.get("eval_count"),
                "duration_s": round((data.get("total_duration") or 0) / 1e9, 1)}


def room_messages(db: Database, idea: dict[str, Any], speaker: str, limit: int = 40
                  ) -> list[dict[str, str]]:
    """Render the transcript for one participant: own turns as assistant, everyone else's
    as user turns labelled with the speaker."""
    rows = db.all("SELECT author, content FROM idea_messages WHERE idea_id = ? ORDER BY id",
                  (idea["id"],))[-limit:]
    msgs = [{"role": "system", "content": ROOM_SYSTEM.format(name=speaker)},
            {"role": "user", "content": f"Idea: {idea['title']}\n\n{idea['summary']}"}]
    for r in rows:
        if r["author"] == speaker:
            msgs.append({"role": "assistant", "content": r["content"]})
        else:
            who = "Owner" if r["author"] == "user" else r["author"].replace("ollama:", "")
            msgs.append({"role": "user", "content": f"[{who}]: {r['content']}"})
    # merge consecutive user turns (some chat templates require alternation)
    merged: list[dict[str, str]] = []
    for m in msgs:
        if merged and m["role"] == merged[-1]["role"] == "user":
            merged[-1]["content"] += "\n\n" + m["content"]
        else:
            merged.append(dict(m))
    if merged[-1]["role"] != "user":
        merged.append({"role": "user", "content": "[Owner]: Your turn - add something new."})
    return merged


def add_message(db: Database, idea_id: int, author: str, content: str,
                meta: dict[str, Any] | None = None) -> dict[str, Any]:
    mid = db.insert("idea_messages", {"idea_id": idea_id, "author": author, "content": content,
                                      "meta": json.dumps(meta or {}), "created_at": now_iso()})
    db.execute("UPDATE ideas SET updated_at = ?, status = CASE status WHEN 'new' THEN "
               "'exploring' ELSE status END WHERE id = ?", (now_iso(), idea_id))
    row = db.one("SELECT * FROM idea_messages WHERE id = ?", (mid,)) or {}
    row["meta"] = json.loads(row.get("meta") or "{}")
    return row
