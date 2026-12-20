import { useEffect, useRef, useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { Badge, Btn, Empty, ErrorBox, Field, Markdown, Modal, PageHeader, Panel, Status, ago, useAction, useData } from "../ui";

const SPEAKER_COLORS = ["text-accent", "text-accent2", "text-accent3"];

export default function Ideas() {
  const ideas = useData<any[]>("/ideas");
  const models = useData<any>("/ideas/models");
  const vault = useData<any>("/vault");
  const [sel, setSel] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [importing, setImporting] = useState(false);
  useEffect(() => {
    if (sel === null && ideas.data?.length) setSel(ideas.data[0].id);
  }, [ideas.data, sel]);
  return (
    <div className="fade h-[calc(100vh-2rem)] flex flex-col">
      <PageHeader
        title="Idea Bank"
        sub={
          <>
            Brainstorm rooms with your local models.{" "}
            {models.data &&
              (models.data.ollama.available ? (
                <Status tone="good" label={`Ollama: ${models.data.ollama.models.length} models`} />
              ) : (
                <Status tone="crit" label={models.data.ollama.error} />
              ))}
          </>
        }
        actions={
          <>
            {vault.data?.enabled && <Btn onClick={() => setImporting(true)}>Import ideas from vault</Btn>}
            <Btn kind="primary" onClick={() => setCreating(true)}>
              New idea
            </Btn>
          </>
        }
      />
      <div className="flex-1 min-h-0 grid grid-cols-[260px_1fr] gap-3">
        <Panel title="Ideas" pad={false}>
          <ul className="overflow-y-auto max-h-[calc(100vh-170px)]">
            {(ideas.data ?? []).map((i) => (
              <li key={i.id}>
                <button onClick={() => setSel(i.id)} className={`w-full text-left px-3 py-2 border-b border-line cursor-pointer ${sel === i.id ? "bg-accent/10" : "hover:bg-white/[0.02]"}`}>
                  <div className="text-[12.5px] truncate">{i.title}</div>
                  <div className="text-[10.5px] text-faint flex gap-2">
                    <span className={i.status === "promoted" ? "text-good" : ""}>{i.status}</span>
                    <span>{i.messages} msgs</span>
                    <span>{ago(i.updated_at)}</span>
                  </div>
                </button>
              </li>
            ))}
          </ul>
          {!ideas.data?.length && <Empty>No ideas yet.</Empty>}
        </Panel>
        {sel ? <Room key={sel} id={sel} models={models.data} onChange={ideas.reload} /> : <Empty>Create an idea to start a room.</Empty>}
      </div>
      {creating && (
        <NewIdea
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            ideas.reload();
            setSel(id);
          }}
        />
      )}
      {importing && <VaultIdeas onClose={() => setImporting(false)} onDone={ideas.reload} />}
    </div>
  );
}

function NewIdea({ onClose, onCreated }: { onClose: () => void; onCreated: (id: number) => void }) {
  const [title, setTitle] = useState("");
  const [summary, setSummary] = useState("");
  const act = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await act.run(() => api.post("/ideas", { title, summary }));
    if (r) {
      onCreated(r.id);
      onClose();
    }
  };
  return (
    <Modal title="New idea" onClose={onClose}>
      <form onSubmit={submit} className="space-y-2.5">
        <Field label="Title">
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus required />
        </Field>
        <Field label="The idea (what, why, for whom)">
          <textarea className="input min-h-[120px]" value={summary} onChange={(e) => setSummary(e.target.value)} />
        </Field>
        <ErrorBox error={act.error} />
        <Btn kind="primary" type="submit" busy={act.busy}>
          Create room
        </Btn>
      </form>
    </Modal>
  );
}

function VaultIdeas({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { data, error } = useData<any[]>("/vault/ideas");
  const act = useAction();
  const [done, setDone] = useState<string[]>([]);
  return (
    <Modal title="Project notes with status: idea in your vault" onClose={onClose} wide>
      <ErrorBox error={error || act.error} />
      {(data ?? []).map((i) => (
        <div key={i.path} className="border-b border-line py-2 flex gap-2 items-start">
          <div className="flex-1">
            <div className="font-medium">{i.title}</div>
            <div className="text-[11px] text-muted line-clamp-2">{i.summary}</div>
          </div>
          <Btn
            small
            disabled={done.includes(i.path)}
            onClick={async () => {
              if (await act.run(() => api.post("/ideas/import-vault", { path: i.path }))) {
                setDone([...done, i.path]);
                onDone();
              }
            }}
          >
            {done.includes(i.path) ? "Imported" : "Import"}
          </Btn>
        </div>
      ))}
      {data && !data.length && <Empty>No project notes with status: idea.</Empty>}
    </Modal>
  );
}

function Room({ id, models, onChange }: { id: number; models: any; onChange: () => void }) {
  const room = useData<any>(`/ideas/${id}`, [id]);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>(() => JSON.parse(localStorage.getItem("idea-models") ?? "[]"));
  const [thinking, setThinking] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [promote, setPromote] = useState(false);
  const bottom = useRef<HTMLDivElement>(null);
  useEffect(() => {
    localStorage.setItem("idea-models", JSON.stringify(picked));
  }, [picked]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [room.data?.messages?.length, thinking]);
  const installed: string[] = models?.ollama?.models?.map((m: any) => m.name) ?? [];
  const participants = [...installed, ...(models?.claude ? ["claude"] : [])];
  const speakerIdx = (a: string) => Math.max(0, participants.indexOf(a.replace("ollama:", ""))) % SPEAKER_COLORS.length;

  const askAll = async (who: string[]) => {
    setErrors([]);
    for (const p of who) {
      setThinking(p);
      try {
        await api.post(`/ideas/${id}/ask`, { participant: p });
      } catch (e) {
        setErrors((x) => [...x, `${p}: ${e instanceof Error ? e.message : e}`]);
      }
      await room.reload();
    }
    setThinking(null);
    onChange();
  };
  const send = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!text.trim()) return;
    await api.post(`/ideas/${id}/messages`, { content: text });
    setText("");
    await room.reload();
    if (picked.length) askAll(picked);
  };
  const r = room.data;
  if (!r) return <Panel title="…">{room.error ?? "Loading…"}</Panel>;
  return (
    <div className="flex flex-col min-h-0 bg-panel border border-line rounded-none">
      <div className="px-3 py-2 border-b border-line flex items-start gap-3">
        <div className="flex-1 min-w-0">
          <div className="font-semibold">{r.title}</div>
          <div className="text-[12px] text-muted line-clamp-2">{r.summary}</div>
        </div>
        {r.status === "promoted" ? (
          <Badge tone="good">→ {r.promoted_to}</Badge>
        ) : (
          <>
            <Btn small onClick={() => api.patch(`/ideas/${id}`, { status: r.status === "parked" ? "exploring" : "parked" }).then(() => room.reload().then(onChange))}>
              {r.status === "parked" ? "Unpark" : "Park"}
            </Btn>
            <Btn small kind="primary" onClick={() => setPromote(true)}>
              Promote…
            </Btn>
          </>
        )}
      </div>
      <div className="px-3 py-1.5 border-b border-line flex flex-wrap items-center gap-1.5 text-[12px]">
        <span className="text-muted mr-1">Replies from:</span>
        {participants.map((p) => (
          <label key={p} className={`inline-flex items-center gap-1 border rounded-none px-1.5 h-6 cursor-pointer ${picked.includes(p) ? "border-accent bg-accent/10" : "border-line"}`}>
            <input type="checkbox" className="hidden" checked={picked.includes(p)} onChange={() => setPicked(picked.includes(p) ? picked.filter((x) => x !== p) : [...picked, p])} />
            {p === "claude" ? "Claude (API)" : p}
          </label>
        ))}
        {!participants.length && <span className="text-faint">No local models found. Start Ollama and pull a model (e.g. `ollama pull qwen3:8b`).</span>}
        {picked.length > 0 && r.messages.length > 0 && (
          <Btn small kind="ghost" onClick={() => askAll(picked)} disabled={!!thinking}>
            Another round
          </Btn>
        )}
      </div>
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
        {!r.messages.length && <Empty>Say what you're thinking. Each selected model replies in turn and sees what the others said.</Empty>}
        {r.messages.map((m: any) =>
          m.author === "user" ? (
            <div key={m.id} className="ml-auto max-w-[75%] bg-accent/12 border border-accent/30 rounded-none px-3 py-2 whitespace-pre-wrap fade">
              {m.content}
            </div>
          ) : (
            <div key={m.id} className="max-w-[88%] fade">
              <div className={`text-[11px] font-medium mb-0.5 ${m.author === "claude" ? "text-warn" : SPEAKER_COLORS[speakerIdx(m.author)]}`}>
                {m.author === "claude" ? "Claude" : m.author.replace("ollama:", "")}
                {m.meta?.seconds && <span className="text-faint font-normal"> · {m.meta.seconds}s</span>}
              </div>
              <div className="bg-panel2 border border-line rounded-none px-3 py-2">
                <Markdown text={m.content} />
              </div>
            </div>
          ),
        )}
        {thinking && <div className="text-muted text-[12px] animate-pulse">{thinking} is thinking…</div>}
        {errors.map((e) => (
          <ErrorBox key={e} error={e} />
        ))}
        <div ref={bottom} />
      </div>
      <form onSubmit={send} className="border-t border-line p-2 flex gap-2">
        <textarea
          className="input !min-h-[42px] h-[42px]"
          placeholder={picked.length ? `Message the room (${picked.length} will reply)` : "Message (pick models above to get replies)"}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              send();
            }
          }}
        />
        <Btn kind="primary" type="submit" busy={!!thinking}>
          Send
        </Btn>
      </form>
      {promote && <Promote idea={r} onClose={() => setPromote(false)} onDone={() => room.reload().then(onChange)} />}
    </div>
  );
}

function Promote({ idea, onClose, onDone }: { idea: any; onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState(idea.title);
  const act = useAction();
  const nav = useNavigate();
  const go = async (target: "project" | "research") => {
    const r = await act.run(() => api.post(`/ideas/${idea.id}/promote`, { target, name }));
    if (r) {
      onDone();
      onClose();
      if (target === "project") nav(`/projects/${r.promoted_to.split(":")[1]}`);
      else nav("/research");
    }
  };
  return (
    <Modal title="Promote idea" onClose={onClose}>
      <Field label="Name">
        <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <ErrorBox error={act.error} />
      <div className="flex gap-2 mt-3">
        <Btn kind="primary" busy={act.busy} onClick={() => go("project")}>
          New project folder
        </Btn>
        <Btn busy={act.busy} onClick={() => go("research")}>
          Research project
        </Btn>
      </div>
      <p className="text-[11px] text-faint mt-2">A project gets a folder in your projects directory with a README from the idea, a git repo, and an "Open in Claude Code" button.</p>
    </Modal>
  );
}
