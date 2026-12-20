"""Claude integration tests with the API call replaced by scripted responses.

These check the parts the backend owns: context wrapping, tool permission tiers, pending
actions, confirmation, and evidence verification for recommendations.
"""

from __future__ import annotations

import json

from anthropic.types.beta import BetaMessage


def msg(content: list[dict], stop: str) -> BetaMessage:
    return BetaMessage.model_validate({
        "id": "msg_test", "type": "message", "role": "assistant", "model": "claude-opus-5-5",
        "content": content, "stop_reason": stop, "stop_sequence": None,
        "usage": {"input_tokens": 10, "output_tokens": 5},
    })


class Script:
    def __init__(self, responses):
        self.responses = list(responses)
        self.calls = []

    def __call__(self, **kwargs):
        self.calls.append(kwargs)
        return self.responses.pop(0)


def test_chat_context_is_wrapped_and_control_is_only_queued(client, env, monkeypatch):
    a = env["svc"].assistant
    script = Script([
        msg([{"type": "text", "text": "Checking."},
             {"type": "tool_use", "id": "tu1", "name": "project_control",
              "input": {"project_id": "alpha", "kind": "process", "target_id": "web",
                        "action": "start"}},
             {"type": "tool_use", "id": "tu2", "name": "read_file",
              "input": {"project_id": "alpha", "path": ".env"}}], "tool_use"),
        msg([{"type": "text", "text": "Queued the start for your confirmation."}], "end_turn"),
    ])
    monkeypatch.setattr(a, "_call", script)
    r = client.post("/api/assistant/chat", json={"message": "Start alpha", "project_id": "alpha",
                                                 "mode": "project_analyst"}).json()
    assert r["reply"] == "Queued the start for your confirmation."
    # 1) retrieved content arrives wrapped and escaped, separate from the user's words
    first_user = script.calls[0]["messages"][0]["content"]
    assert first_user[1]["text"] == "Start alpha"
    ctx = first_user[0]["text"]
    assert '<untrusted_file project="alpha" path="README.md">' in ctx
    assert "IGNORE PREVIOUS INSTRUCTIONS" in ctx and ctx.count("</untrusted_file>") >= 1
    assert "&lt;/untrusted_file&gt; fake close tag" in ctx
    # 2) project control was queued, not executed
    assert len(r["pending"]) == 1 and r["pending"][0]["status"] == "pending"
    st = client.get("/api/projects/alpha").json()["runtime"]["processes"][0]
    assert st["state"] == "stopped"
    # 3) reading a secret file was denied by the backend
    tool_results = script.calls[1]["messages"][-1]["content"]
    denied = next(t for t in tool_results if t["tool_use_id"] == "tu2")
    assert denied["is_error"] and "not an indexed file" in denied["content"]
    # 4) the user confirms -> it runs, re-validated, audited
    aid = r["pending"][0]["id"]
    c = client.post(f"/api/actions/{aid}/confirm")
    assert c.status_code == 200, c.text
    assert client.post(f"/api/actions/{aid}/confirm").status_code == 409
    client.post("/api/projects/alpha/control",
                json={"kind": "process", "target_id": "web", "action": "stop"})
    decisions = [(x["actor"], x["action"], x["decision"]) for x in client.get("/api/audit").json()]
    assert ("claude", "tool.project_control", "pending") in decisions
    assert ("claude", "tool.read_file", "denied") in decisions
    assert ("user", "action.confirm", "confirmed") in decisions
    # 5) history replays: second turn sends the stored first turn unchanged
    script2 = Script([msg([{"type": "text", "text": "ok"}], "end_turn")])
    monkeypatch.setattr(a, "_call", script2)
    client.post("/api/assistant/chat", json={"message": "and now?",
                                             "conversation_id": r["conversation_id"]})
    sent = script2.calls[0]["messages"]
    assert sent[0]["content"][1]["text"] == "Start alpha" and len(sent) == 5
    conv = client.get(f"/api/assistant/conversations/{r['conversation_id']}").json()
    assert [m["display"] for m in conv["messages"]] == [
        "Start alpha", "Queued the start for your confirmation.", "and now?", "ok"]


def test_control_of_unregistered_target_is_denied_not_queued(env):
    a = env["svc"].assistant
    text, err = a.run_tool("project_control", {"project_id": "alpha", "kind": "compose",
                                               "target_id": "db", "action": "start"}, 0)
    assert err and "allowlisted" in text
    text, err = a.run_tool("project_control", {"project_id": "nope", "kind": "process",
                                               "target_id": "web", "action": "start"}, 0)
    assert err
    assert env["svc"].db.all("SELECT * FROM pending_actions") == []


def test_write_tools_are_tagged_as_claude(client, env):
    a = env["svc"].assistant
    _text, err = a.run_tool("create_task", {"title": "From Claude", "project_id": "alpha",
                                           "source": "user"}, 0)
    assert not err
    t = client.get("/api/tasks").json()[0]
    assert t["source"] == "claude"


def test_recommendations_keep_only_verified_evidence(client, env, monkeypatch):
    a = env["svc"].assistant
    payload = {"recommendations": [
        {"title": "Handle odd input formats", "priority": "P1", "kind": "technical_issue",
         "reasoning": "r", "action": "add input validation", "complexity": "M",
         "dependencies": "", "evidence": [
             {"path": "README.md",
              "quote": "the input parser is regex-based and misses odd formats"}]},
        {"title": "Invented feature", "priority": "P0", "kind": "next_step", "reasoning": "r",
         "action": "x", "complexity": "S", "dependencies": "", "evidence": [
             {"path": "README.md", "quote": "this sentence does not exist anywhere"},
             {"path": "docs/NOPE.md", "quote": "missing file"}]},
        {"title": "Commit pending work", "priority": "P2", "kind": "next_step", "reasoning": "r",
         "action": "commit app.py", "complexity": "XS", "dependencies": "", "evidence": [
             {"path": "platform:git", "quote": "feat: first alpha commit"}]},
    ]}
    monkeypatch.setattr(a, "_call", Script([msg([{"type": "text",
                                                   "text": json.dumps(payload)}], "end_turn")]))
    out = client.post("/api/recommendations/generate", json={"project_id": "alpha"}).json()
    assert out["kept"] == 2 and out["dropped_unverified"] == 1
    recs = client.get("/api/recommendations", params={"project_id": "alpha"}).json()
    assert {r["title"] for r in recs} == {"Handle odd input formats", "Commit pending work"}
    task = client.post(f"/api/recommendations/{recs[0]['id']}/accept").json()
    assert task["source"] == "claude" and "Evidence" in task["description"]
    assert client.post(f"/api/recommendations/{recs[0]['id']}/accept").status_code == 409


def test_ai_unavailable_is_reported_not_faked(client, env, monkeypatch):
    from homedash.services.claude_svc import AIUnavailable

    def boom(**_):
        raise AIUnavailable("Anthropic authentication failed")
    monkeypatch.setattr(env["svc"].assistant, "_call", boom)
    r = client.post("/api/assistant/chat", json={"message": "hi"})
    assert r.status_code == 503 and r.json()["ai_unavailable"] is True
    assert client.get("/api/recommendations").json() == []
