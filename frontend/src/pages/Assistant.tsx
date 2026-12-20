import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { api } from "../api";
import { Badge, Btn, Empty, ErrorBox, Markdown, PageHeader, Panel, useAction, useData } from "../ui";

type Msg = { role: string; display: string; meta?: any };

const EXAMPLES = [
  "What should I work on today?",
  "Analyse my main project's current development state.",
  "What are the biggest weaknesses across my projects?",
  "What shared components could my projects reuse?",
  "Find me a research direction related to my existing projects.",
  "Review my latest changes.",
];

export default function Assistant() {
  const [params, setParams] = useSearchParams();
  const modes = useData<any[]>("/assistant/modes");
  const projects = useData<any[]>("/projects");
  const convs = useData<any[]>("/assistant/conversations");
  const local = useData<any>("/ideas/models");
  const [engine, setEngine] = useState<string>(() => localStorage.getItem("assistant-engine") ?? "");
  const [convEngine, setConvEngine] = useState<string | null>(null);
  // Default to the first local model when nothing (or a model that is gone) is selected.
  useEffect(() => {
    if (!local.data) return;
    const names: string[] = (local.data.ollama?.models ?? []).map((m: any) => `ollama:${m.name}`);
    const valid = names.includes(engine) || (engine === "claude" && local.data.claude);
    if (!valid) setEngine(names[0] ?? (local.data.claude ? "claude" : ""));
  }, [local.data, engine]);
  useEffect(() => {
    if (engine) localStorage.setItem("assistant-engine", engine);
  }, [engine]);
  const active = convEngine ?? engine;
  const who = active.startsWith("ollama:") ? active.slice(7) : "Claude";
  const [mode, setMode] = useState(params.get("mode") ?? "project_analyst");
  const [project, setProject] = useState(params.get("project") ?? "");
  const [cid, setCid] = useState<number | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [actions, setActions] = useState<any[]>([]);
  const [input, setInput] = useState("");
  const act = useAction();
  const bottom = useRef<HTMLDivElement>(null);
  const autoSent = useRef(false);

  useEffect(() => {
    bottom.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs.length, act.busy]);

  const send = async (text: string) => {
    if (!text.trim()) return;
    setMsgs((m) => [...m, { role: "user", display: text }]);
    setInput("");
    const r = await act.run(() => api.post("/assistant/chat", { message: text, mode, project_id: project || null, conversation_id: cid, engine: engine || "claude" }));
    if (r) {
      setCid(r.conversation_id);
      setConvEngine(r.engine ?? "claude");
      setMsgs((m) => [...m, { role: "assistant", display: r.reply, meta: { events: r.events, sources: r.sources, context_files: r.context_files, usage: r.usage, refused: r.refused, engine: r.engine, duration_s: r.duration_s } }]);
      setActions(r.pending ?? []);
      convs.reload();
    }
  };

  useEffect(() => {
    const q = params.get("q");
    if (q && !autoSent.current && local.data && engine) {
      autoSent.current = true;
      setParams({}, { replace: true });
      send(q);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [local.data, engine]);

  const openConv = async (id: number) => {
    const c = await act.run(() => api.get(`/assistant/conversations/${id}`));
    if (c) {
      setCid(c.id);
      setConvEngine(c.engine ?? "claude");
      setMode(c.mode);
      setProject(c.project_id ?? "");
      setMsgs(c.messages);
      setActions(c.actions.filter((a: any) => a.status === "pending"));
    }
  };
  const decide = async (id: number, d: "confirm" | "reject") => {
    await act.run(() => api.post(`/actions/${id}/${d}`));
    setActions((a) => a.filter((x) => x.id !== id));
  };

  return (
    <div className="fade h-[calc(100vh-112px)] min-h-[640px] flex flex-col">
      <PageHeader title="AI Assistant" sub="Your local models (or Claude) with your projects as context. Local models only read and advise; with Claude, anything that starts or stops something waits for your approval." />
      <div className="flex-1 min-h-0 grid grid-cols-[220px_1fr] gap-3">
        <Panel title="Conversations" pad={false} className="min-h-0">
          <div className="p-2">
            <Btn
              small
              onClick={() => {
                setCid(null);
                setConvEngine(null);
                setMsgs([]);
                setActions([]);
              }}
            >
              New conversation
            </Btn>
          </div>
          <ul className="overflow-y-auto max-h-[calc(100vh-200px)] text-[12px]">
            {(convs.data ?? []).map((c) => (
              <li key={c.id}>
                <button onClick={() => openConv(c.id)} className={`w-full text-left px-3 py-1.5 hover:bg-white/[0.03] cursor-pointer ${c.id === cid ? "bg-gold/[0.08] text-gold" : ""}`}>
                  <div className="truncate">{c.title}</div>
                  <div className="text-[10.5px] text-faint">
                    {c.mode.replace("_", " ")} {c.project_id && `· ${c.project_id}`} · {c.engine?.startsWith("ollama:") ? c.engine.slice(7) : "Claude"}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </Panel>
        <div className="flex flex-col min-h-0 bg-panel border border-line rounded-none">
          <div className="flex items-center gap-2 px-3 h-10 border-b border-line">
            <select className="input !w-auto" value={active} onChange={(e) => setEngine(e.target.value)} disabled={cid !== null} aria-label="Model">
              {(local.data?.ollama?.models ?? []).map((m: any) => (
                <option key={m.name} value={`ollama:${m.name}`}>
                  {m.name} (local{m.params ? `, ${m.params}` : ""})
                </option>
              ))}
              {!local.data?.ollama?.models?.length && <option value="">{local.data ? "no local models found" : "loading models…"}</option>}
              {local.data?.claude && <option value="claude">Claude (API, with tools)</option>}
            </select>
            <select className="input !w-auto" value={mode} onChange={(e) => setMode(e.target.value)} disabled={cid !== null}>
              {(modes.data ?? []).map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                  {m.web ? " (web search)" : ""}
                </option>
              ))}
            </select>
            <select className="input !w-auto" value={project} onChange={(e) => setProject(e.target.value)} disabled={cid !== null}>
              <option value="">All projects</option>
              {(projects.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            {cid !== null && <span className="text-[11px] text-faint">model, mode and scope are fixed per conversation</span>}
            {local.data && !local.data.ollama?.available && <span className="text-[11px] text-warn">{local.data.ollama?.error}</span>}
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {!msgs.length && (
              <div>
                <Empty>Ask about your projects. Examples:</Empty>
                <div className="flex flex-wrap gap-1.5 justify-center">
                  {EXAMPLES.map((e) => (
                    <button key={e} onClick={() => send(e)} className="text-[12px] border border-line hover:border-gold px-2.5 py-1.5 cursor-pointer">
                      {e}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {msgs.map((m, i) => (
              <div key={i} className={`fade ${m.role === "user" ? "ml-auto max-w-[75%]" : "max-w-[92%]"}`}>
                {m.role === "user" ? (
                  <div className="bg-gold/[0.07] border border-gold/30 px-3.5 py-2.5 whitespace-pre-wrap text-[13.5px]">{m.display}</div>
                ) : (
                  <AssistantMsg m={m} />
                )}
              </div>
            ))}
            {act.busy && <div className="text-muted text-[12px] animate-pulse">{who} is reading your projects and thinking…</div>}
            <ErrorBox error={act.error} />
            {actions.map((a) => (
              <div key={a.id} className="border border-warn/50 bg-warn/5 rounded-none p-2.5 text-[12px] flex items-center gap-2">
                <span className="text-warn">▲</span>
                <span className="flex-1">
                  Claude requests: <b>{a.summary}</b>
                  {JSON.parse(a.params || "{}").reason && <span className="text-muted"> — {JSON.parse(a.params).reason}</span>}
                </span>
                <Btn small kind="primary" onClick={() => decide(a.id, "confirm")}>
                  Approve and run
                </Btn>
                <Btn small kind="danger" onClick={() => decide(a.id, "reject")}>
                  Reject
                </Btn>
              </div>
            ))}
            <div ref={bottom} />
          </div>
          <form
            className="border-t border-line p-2 flex gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
          >
            <textarea
              className="input !min-h-[42px] h-[42px]"
              value={input}
              placeholder={`Ask ${who}… (Enter to send, Shift+Enter for a new line)`}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
            />
            <Btn kind="primary" type="submit" busy={act.busy}>
              Send
            </Btn>
          </form>
        </div>
      </div>
    </div>
  );
}

function AssistantMsg({ m }: { m: Msg }) {
  const [open, setOpen] = useState(false);
  const meta = m.meta ?? {};
  return (
    <div className="border border-line px-4 py-3 bg-panel2 raised">
      {meta.refused ? <div className="text-warn text-[12px]">{m.display}</div> : <Markdown text={m.display || "_(no text)_"} />}
      {meta.sources?.length > 0 && (
        <div className="mt-2 border-t border-line pt-1.5 text-[11px]">
          <span className="label">Web sources</span>
          {meta.sources.map((s: any) => (
            <div key={s.url}>
              <a href={s.url} target="_blank" rel="noreferrer" className="text-accent">
                {s.title}
              </a>
            </div>
          ))}
        </div>
      )}
      {(meta.events?.length > 0 || meta.context_files?.length > 0) && (
        <div className="mt-2 border-t border-line pt-1.5 text-[11px] text-muted">
          <button className="cursor-pointer hover:text-ink" onClick={() => setOpen(!open)}>
            {open ? "▾" : "▸"} {meta.context_files?.length ?? 0} context files · {meta.events?.length ?? 0} tool calls
            {meta.usage && ` · ${meta.usage.input + meta.usage.cache_read} in / ${meta.usage.output} out tokens`}
            {meta.engine?.startsWith("ollama:") && ` · ${meta.engine.slice(7)}${meta.duration_s ? `, ${meta.duration_s}s` : ""}`}
          </button>
          {open && (
            <div className="mt-1 space-y-0.5 font-mono">
              {meta.context_files?.map((f: string) => (
                <div key={f} className="text-faint">
                  ctx {f}
                </div>
              ))}
              {meta.events?.map((e: any, i: number) => (
                <div key={i}>
                  <Badge tone={e.error ? "crit" : "info"}>{e.tool}</Badge> <span className="text-faint">{JSON.stringify(e.input)}</span>
                  {e.error && <div className="text-crit pl-2">{e.result}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
