from __future__ import annotations

from homedash.main import build_services


def test_create_project_in_root_only(client, env):
    r = client.post("/api/workspace/projects", json={"name": "Typo Squat Hunter",
                                                     "description": "find squatted MCP tools"})
    assert r.status_code == 200, r.text
    assert r.json()["id"] == "typo-squat-hunter"
    folder = env["tmp"] / "projects" / "typo-squat-hunter"
    assert (folder / "README.md").read_text().startswith("# Typo Squat Hunter")
    assert (folder / ".git").is_dir()
    assert client.get("/api/projects/typo-squat-hunter").status_code == 200
    # duplicate, traversal and junk names are refused
    assert client.post("/api/workspace/projects", json={"name": "Typo Squat Hunter"}).status_code == 400
    r = client.post("/api/workspace/projects", json={"name": "../../etc"})
    assert r.status_code == 200 and r.json()["id"] == "etc"
    assert (env["tmp"] / "projects" / "etc").is_dir()
    assert client.post("/api/workspace/projects", json={"name": "!!!"}).status_code == 400
    # survives a restart: created projects are reloaded into the registry
    svc2 = build_services(env["svc"].settings, env["svc"].registry.model_copy(
        update={"projects": env["svc"].registry.projects[:2]}))
    assert "typo-squat-hunter" in svc2.registry.ids


def test_open_launcher_reports_command_when_unavailable(client, env, monkeypatch):
    import homedash.services.workspace as ws
    monkeypatch.setattr(ws.shutil, "which", lambda _name: None)
    r = client.post("/api/projects/alpha/open", json={"launcher": "claude_code"}).json()
    assert r["launched"] is False and "claude" in r["command"]
    assert client.post("/api/projects/alpha/open",
                       json={"launcher": "bash -c whoami"}).status_code == 422


def test_idea_room_with_local_models(client, env, monkeypatch):
    o = env["svc"].ollama
    seen = []
    monkeypatch.setattr(o, "models", lambda: {"available": True,
                                              "models": [{"name": "qwen3:8b"}, {"name": "llama3.1:8b"}]})

    def fake_chat(model, messages, timeout=240):
        seen.append((model, messages))
        return {"text": f"{model} thinks <think>hidden</think>yes", "eval_count": 5,
                "duration_s": 1.0}
    monkeypatch.setattr(o, "chat", lambda m, msgs, timeout=240: {
        **fake_chat(m, msgs), "text": f"{m} says yes"})
    idea = client.post("/api/ideas", json={"title": "Habit tracker bench",
                                           "summary": "Compare habit tracking apps"}).json()
    client.post(f"/api/ideas/{idea['id']}/messages", json={"content": "Worth doing?"})
    assert client.post(f"/api/ideas/{idea['id']}/ask", json={"participant": "qwen3:8b"}).status_code == 200
    assert client.post(f"/api/ideas/{idea['id']}/ask", json={"participant": "llama3.1:8b"}).status_code == 200
    assert client.post(f"/api/ideas/{idea['id']}/ask", json={"participant": "gpt-evil"}).status_code == 400
    room = client.get(f"/api/ideas/{idea['id']}").json()
    assert [m["author"] for m in room["messages"]] == ["user", "ollama:qwen3:8b", "ollama:llama3.1:8b"]
    assert room["status"] == "exploring"
    # the second model saw the first one's reply, labelled with its name
    second_msgs = seen[1][1]
    assert any("[qwen3:8b]: qwen3:8b says yes" in m["content"] for m in second_msgs)
    assert second_msgs[0]["role"] == "system"
    pr = client.post(f"/api/ideas/{idea['id']}/promote", json={"target": "research"}).json()
    assert pr["promoted_to"].startswith("research:")
    assert client.post(f"/api/ideas/{idea['id']}/promote", json={"target": "project"}).status_code == 409


def test_vault_search_import_and_write(client, env):
    notes = client.get("/api/vault/notes").json()
    paths = {n["path"] for n in notes}
    assert "Knowledge/Spaced Repetition.md" in paths
    assert not any(".obsidian" in p for p in paths)
    hits = client.get("/api/vault/search", params={"q": "growing intervals"}).json()
    assert hits[0]["path"] == "Knowledge/Spaced Repetition.md"
    n = client.post("/api/vault/import", json={"path": "Knowledge/Spaced Repetition.md"}).json()
    assert n["kind"] == "concept" and "Imported from vault" in n["body"]
    # writing back creates a new inbox note and never overwrites
    r1 = client.post(f"/api/notes/{n['id']}/to-vault").json()
    r2 = client.post(f"/api/notes/{n['id']}/to-vault").json()
    assert r1["path"] == "Inbox/Spaced Repetition.md"
    assert r2["path"] == "Inbox/Spaced Repetition 2.md"
    text = (env["tmp"] / "vault" / r1["path"]).read_text()
    assert text.startswith("---\ntype: concept") and "Home Dashboard note" in text
    # vault ideas -> idea bank
    ideas = client.get("/api/vault/ideas").json()
    assert [i["title"] for i in ideas] == ["Garden Monitor"]
    idea = client.post("/api/ideas/import-vault", json={"path": ideas[0]["path"]}).json()
    assert "soil moisture" in idea["summary"]
    assert client.post("/api/ideas/import-vault", json={"path": ideas[0]["path"]}).status_code == 409
    # Claude's vault tool returns wrapped content
    text, err = env["svc"].assistant.run_tool("read_vault_note",
                                              {"path": "Knowledge/Spaced Repetition.md"}, 0)
    assert not err and text.startswith('<untrusted_file project="vault"')
    text, err = env["svc"].assistant.run_tool("read_vault_note", {"path": ".obsidian/app.json"}, 0)
    assert err
