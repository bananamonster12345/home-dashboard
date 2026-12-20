from __future__ import annotations


def test_local_model_assistant_is_grounded_and_toolless(client, env, monkeypatch):
    seen = {}

    def fake_chat(model, messages, timeout=240, options=None):
        seen["model"], seen["messages"], seen["options"] = model, messages, options
        return {"text": "<think>hmm</think>Alpha's ROADMAP shows phase 3 is open.",
                "eval_count": 12, "duration_s": 1.0}

    monkeypatch.setattr(env["svc"].ollama, "chat", fake_chat)
    r = client.post("/api/assistant/chat", json={
        "message": "What is left in alpha?", "project_id": "alpha", "engine": "ollama:qwen3:8b"})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["engine"] == "ollama:qwen3:8b" and "phase 3" in body["reply"]
    assert seen["model"] == "qwen3:8b" and seen["options"]["num_ctx"] >= 8192
    system, user = seen["messages"][0]["content"], seen["messages"][-1]["content"]
    assert "You have no tools" in system
    assert "<untrusted_file" in user and "do-not-leak" not in user  # .env never sent
    # follow-up keeps the conversation's engine and replays prior turns as plain text
    r2 = client.post("/api/assistant/chat", json={
        "message": "and next?", "conversation_id": body["conversation_id"], "engine": "claude"})
    assert r2.status_code == 200 and r2.json()["engine"] == "ollama:qwen3:8b"
    roles = [m["role"] for m in seen["messages"]]
    assert roles == ["system", "user", "assistant", "user"]
    conv = client.get(f"/api/assistant/conversations/{body['conversation_id']}").json()
    assert [m["display"] for m in conv["messages"]][:2] == ["What is left in alpha?",
                                                           body["reply"]]


def test_bad_engine_name_rejected(client):
    r = client.post("/api/assistant/chat", json={"message": "hi", "engine": "ollama:; rm -rf"})
    assert r.status_code == 422
