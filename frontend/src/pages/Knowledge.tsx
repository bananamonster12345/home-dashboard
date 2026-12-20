import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { api, qs } from "../api";
import { Badge, Btn, Empty, ErrorBox, Field, Loading, Markdown, PageHeader, Panel, Tabs, Unavailable, ago, useAction, useData } from "../ui";

const KINDS = ["note", "decision", "finding", "concept", "learning"];

export default function Knowledge() {
  const [tab, setTab] = useState<"notes" | "vault" | "graph">("notes");
  return (
    <div className="fade">
      <PageHeader
        title="Knowledge Base"
        sub={
          <>
            Notes, decisions and findings. Link with <code className="font-mono">[[Note title]]</code>,{" "}
            <code className="font-mono">[[project:my-app]]</code> or <code className="font-mono">[[#12]]</code> for a task.
          </>
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "notes", label: "Notes" },
          { id: "vault", label: "Obsidian vault" },
          { id: "graph", label: "Relationship graph" },
        ]}
      />
      {tab === "notes" && <Notes />}
      {tab === "vault" && <Vault />}
      {tab === "graph" && <Graph />}
    </div>
  );
}

// ---------------------------------------------------------------- notes

function Notes() {
  const [q, setQ] = useState("");
  const list = useData<any[]>(`/notes${qs({ q })}`, [q]);
  const projects = useData<any[]>("/projects");
  const [sel, setSel] = useState<number | "new" | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const act = useAction();

  const importFiles = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    await act.run(async () => {
      for (const f of files) {
        if (f.size > 500_000) throw new Error(`${f.name} is larger than 500 KB`);
        await api.post("/notes/import", { filename: f.name, content: await f.text() });
      }
    });
    list.reload();
  };

  return (
    <div className="grid grid-cols-[300px_1fr] gap-3 min-h-[70vh]">
      <Panel
        title="Notes"
        pad={false}
        actions={
          <>
            <Btn small onClick={() => fileRef.current?.click()} busy={act.busy} title="Import Markdown files">
              Import .md
            </Btn>
            <Btn small kind="primary" onClick={() => setSel("new")}>
              New
            </Btn>
          </>
        }
      >
        <input ref={fileRef} type="file" accept=".md,.markdown,.txt" multiple hidden onChange={importFiles} />
        <div className="p-2 border-b border-line">
          <input className="input" placeholder="Search notes…" value={q} onChange={(e) => setQ(e.target.value)} />
          <ErrorBox error={act.error || list.error} />
        </div>
        <div className="overflow-auto max-h-[68vh]">
          {list.data?.length === 0 && <Empty>No notes yet.</Empty>}
          {list.data?.map((n) => (
            <button
              key={n.id}
              onClick={() => setSel(n.id)}
              className={`w-full text-left px-3 py-2 border-b border-line hover:bg-panel2 cursor-pointer ${sel === n.id ? "bg-panel2" : ""}`}
            >
              <div className="text-[12.5px] truncate">{n.title}</div>
              <div className="flex gap-1.5 items-center mt-1 text-[11px] text-faint">
                <Badge>{n.kind}</Badge>
                {n.project_id && <Badge tone="info">{n.project_id}</Badge>}
                {n.origin === "claude" && <Badge tone="warn">claude</Badge>}
                <span className="ml-auto">{ago(n.updated_at)}</span>
              </div>
            </button>
          ))}
        </div>
      </Panel>
      {sel === null ? (
        <Panel>
          <Empty>Select a note, create one, or import Markdown files.</Empty>
        </Panel>
      ) : (
        <NoteEditor
          key={String(sel)}
          id={sel === "new" ? null : sel}
          projects={projects.data ?? []}
          onSaved={(id) => {
            list.reload();
            setSel(id);
          }}
          onDeleted={() => {
            list.reload();
            setSel(null);
          }}
        />
      )}
    </div>
  );
}

function NoteEditor(props: { id: number | null; projects: any[]; onSaved: (id: number) => void; onDeleted: () => void }) {
  const note = useData<any>(props.id ? `/notes/${props.id}` : null);
  const vault = useData<any>("/vault");
  const [form, setForm] = useState({ title: "", body: "", kind: "note", project_id: "" });
  const [preview, setPreview] = useState(!!props.id);
  const [msg, setMsg] = useState<string | null>(null);
  const act = useAction();

  useEffect(() => {
    if (note.data) setForm({ title: note.data.title, body: note.data.body, kind: note.data.kind, project_id: note.data.project_id ?? "" });
  }, [note.data]);

  const save = () =>
    act.run(async () => {
      const body = { ...form, project_id: form.project_id || null };
      const n = props.id ? await api.patch(`/notes/${props.id}`, body) : await api.post("/notes", body);
      setMsg("Saved.");
      props.onSaved(n.id);
      note.reload();
    });

  const exportMd = async () => {
    const res = await fetch(`/api/notes/${props.id}/export`, { credentials: "same-origin" });
    if (!res.ok) return act.setError(`Export failed (HTTP ${res.status})`);
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement("a");
    a.href = url;
    a.download = `${form.title.replace(/[^\w\- ]+/g, "").trim() || "note"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (props.id && !note.data && !note.error) return <Panel><Loading /></Panel>;

  return (
    <Panel
      title={props.id ? `Note #${props.id}` : "New note"}
      actions={
        <>
          <Btn small kind="ghost" onClick={() => setPreview(!preview)}>
            {preview ? "Edit" : "Preview"}
          </Btn>
          {props.id && (
            <>
              <Btn small onClick={exportMd}>
                Export .md
              </Btn>
              {vault.data?.enabled && (
                <Btn
                  small
                  title={`Writes a new note into ${vault.data.inbox} of your vault`}
                  onClick={() =>
                    act.run(async () => {
                      const r = await api.post(`/notes/${props.id}/to-vault`);
                      setMsg(`Written to vault: ${r.path}`);
                    })
                  }
                >
                  Send to vault
                </Btn>
              )}
              <Btn
                small
                kind="danger"
                onClick={() => confirm("Delete this note?") && act.run(async () => (await api.del(`/notes/${props.id}`), props.onDeleted()))}
              >
                Delete
              </Btn>
            </>
          )}
          <Btn small kind="primary" busy={act.busy} onClick={save} disabled={!form.title.trim()}>
            Save
          </Btn>
        </>
      }
    >
      <ErrorBox error={act.error || note.error} />
      {msg && <div className="text-[12px] text-good mb-2">{msg}</div>}
      <div className="grid grid-cols-[1fr_140px_160px] gap-2 mb-2">
        <Field label="Title">
          <input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
        </Field>
        <Field label="Kind">
          <select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
            {KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </Field>
        <Field label="Project">
          <select className="input" value={form.project_id} onChange={(e) => setForm({ ...form, project_id: e.target.value })}>
            <option value="">—</option>
            {props.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {preview ? (
        <div className="border border-line rounded-none p-3 min-h-[40vh]">
          {form.body ? <Markdown text={form.body} /> : <Unavailable>Empty note.</Unavailable>}
        </div>
      ) : (
        <textarea
          className="input font-mono text-[12px] min-h-[48vh]"
          value={form.body}
          onChange={(e) => setForm({ ...form, body: e.target.value })}
          placeholder="Markdown…"
        />
      )}
      {note.data?.links?.length > 0 && (
        <div className="mt-3">
          <div className="label">Links</div>
          <div className="flex flex-wrap gap-1.5">
            {note.data.links.map((l: any) => (
              <Badge key={l.id} tone="info">
                {l.relation}:{" "}
                {l.src_type === "note" && String(l.src_id) === String(props.id) ? `${l.dst_type}:${l.dst_id}` : `${l.src_type}:${l.src_id}`}
              </Badge>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- vault

function Vault() {
  const info = useData<any>("/vault");
  const notes = useData<any[]>(info.data?.enabled ? "/vault/notes" : null, [info.data?.enabled]);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<any[] | null>(null);
  const [path, setPath] = useState<string | null>(null);
  const [folder, setFolder] = useState("");
  const act = useAction();

  const folders = useMemo(() => Array.from(new Set((notes.data ?? []).map((n) => n.folder))).sort(), [notes.data]);
  const shown = (notes.data ?? []).filter((n) => !folder || n.folder === folder);

  if (info.loading && !info.data) return <Loading />;
  if (info.data && !info.data.enabled)
    return (
      <Panel>
        <Unavailable>
          No Obsidian vault configured. Set <code>HOMEDASH_OBSIDIAN_VAULT</code> in <code>.env</code> and restart.
        </Unavailable>
      </Panel>
    );

  return (
    <div className="grid grid-cols-[340px_1fr] gap-3">
      <Panel
        title={`Vault · ${notes.data?.length ?? "…"} notes`}
        pad={false}
        actions={
          <Btn small busy={act.busy} onClick={() => act.run(async () => (await api.post("/vault/reindex"), notes.reload()))}>
            Re-index
          </Btn>
        }
      >
        <div className="p-2 border-b border-line space-y-2">
          <div className="text-[11px] text-faint font-mono break-all">{info.data?.path}</div>
          <form
            className="flex gap-1.5"
            onSubmit={(e) => {
              e.preventDefault();
              if (q.trim().length < 2) return setHits(null);
              act.run(async () => setHits(await api.get(`/vault/search${qs({ q })}`)));
            }}
          >
            <input className="input" placeholder="Search vault…" value={q} onChange={(e) => setQ(e.target.value)} />
            <Btn type="submit" small>
              Search
            </Btn>
          </form>
          {!hits && (
            <select className="input" value={folder} onChange={(e) => setFolder(e.target.value)}>
              <option value="">All folders</option>
              {folders.map((f) => (
                <option key={f}>{f}</option>
              ))}
            </select>
          )}
          <ErrorBox error={act.error || notes.error} />
        </div>
        <div className="overflow-auto max-h-[62vh]">
          {hits ? (
            <>
              <div className="px-3 py-1.5 text-[11px] text-muted flex justify-between">
                {hits.length} results
                <button className="text-accent cursor-pointer" onClick={() => setHits(null)}>
                  clear
                </button>
              </div>
              {hits.map((h) => (
                <button key={h.path} onClick={() => setPath(h.path)} className="w-full text-left px-3 py-2 border-b border-line hover:bg-panel2 cursor-pointer">
                  <div className="text-[12.5px]">{h.title}</div>
                  <div className="text-[11px] text-faint line-clamp-2">{h.snippet}</div>
                </button>
              ))}
            </>
          ) : (
            shown.map((n) => (
              <button
                key={n.path}
                onClick={() => setPath(n.path)}
                className={`w-full text-left px-3 py-1.5 border-b border-line hover:bg-panel2 cursor-pointer ${path === n.path ? "bg-panel2" : ""}`}
              >
                <div className="text-[12.5px] truncate">{n.name}</div>
                <div className="text-[10.5px] text-faint truncate">{n.folder}</div>
              </button>
            ))
          )}
        </div>
      </Panel>
      {path ? <VaultNote path={path} /> : <Panel><Empty>Pick a vault note to read it. The vault is read-only here except for new notes written to the inbox.</Empty></Panel>}
    </div>
  );
}

function VaultNote({ path }: { path: string }) {
  const note = useData<any>(`/vault/note${qs({ path })}`, [path]);
  const act = useAction();
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => {
    setMsg(null);
  }, [path]);
  return (
    <Panel
      title={path}
      actions={
        <Btn
          small
          busy={act.busy}
          title="Copies this note into the dashboard Knowledge Base; the vault file is not changed"
          onClick={() => act.run(async () => setMsg(`Imported as note #${(await api.post("/vault/import", { path })).id}`))}
        >
          Import to Knowledge Base
        </Btn>
      }
    >
      <ErrorBox error={note.error || act.error} />
      {msg && <div className="text-[12px] text-good mb-2">{msg}</div>}
      {note.data && (
        <>
          {Object.keys(note.data.meta ?? {}).length > 0 && (
            <div className="flex flex-wrap gap-1.5 mb-2">
              {Object.entries(note.data.meta).map(([k, v]) => (
                <Badge key={k}>
                  {k}: {Array.isArray(v) ? v.join(", ") : String(v)}
                </Badge>
              ))}
            </div>
          )}
          <Markdown text={note.data.body} />
        </>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------- graph

const NODE_COLOR: Record<string, string> = {
  project: "#5a9be8",
  research: "#e07a48",
  note: "#22b08f",
  paper: "#d2c6ca",
  experiment: "#efd08a",
  task: "#a8969c",
  concept: "#4b343c",
};

type GNode = { id: string; type: string; label: string; x: number; y: number; vx: number; vy: number };

/** Small force-directed layout computed once per data load (no physics library needed). */
function layout(nodes: any[], edges: any[], w: number, h: number): GNode[] {
  const ns: GNode[] = nodes.map((n, i) => {
    const a = (i / Math.max(1, nodes.length)) * Math.PI * 2;
    return { ...n, x: w / 2 + Math.cos(a) * w * 0.3, y: h / 2 + Math.sin(a) * h * 0.3, vx: 0, vy: 0 };
  });
  const idx = new Map(ns.map((n, i) => [n.id, i]));
  const es = edges.map((e) => [idx.get(e.source)!, idx.get(e.target)!]).filter(([a, b]) => a !== undefined && b !== undefined);
  const k = Math.sqrt((w * h) / Math.max(1, ns.length)) * 0.6;
  for (let it = 0; it < 300; it++) {
    const t = 1 - it / 300;
    for (let i = 0; i < ns.length; i++) {
      for (let j = i + 1; j < ns.length; j++) {
        const dx = ns[i].x - ns[j].x || 0.01;
        const dy = ns[i].y - ns[j].y || 0.01;
        const d2 = dx * dx + dy * dy;
        const f = (k * k) / d2;
        ns[i].vx += dx * f * 0.05;
        ns[i].vy += dy * f * 0.05;
        ns[j].vx -= dx * f * 0.05;
        ns[j].vy -= dy * f * 0.05;
      }
    }
    for (const [a, b] of es) {
      const dx = ns[a].x - ns[b].x;
      const dy = ns[a].y - ns[b].y;
      const d = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = (d - k) / d;
      ns[a].vx -= dx * f * 0.05;
      ns[a].vy -= dy * f * 0.05;
      ns[b].vx += dx * f * 0.05;
      ns[b].vy += dy * f * 0.05;
    }
    for (const n of ns) {
      n.vx += (w / 2 - n.x) * 0.002;
      n.vy += (h / 2 - n.y) * 0.002;
      const sp = Math.sqrt(n.vx * n.vx + n.vy * n.vy) || 1;
      const lim = Math.min(sp, 20 * t + 1);
      n.x = Math.max(20, Math.min(w - 20, n.x + (n.vx / sp) * lim));
      n.y = Math.max(20, Math.min(h - 20, n.y + (n.vy / sp) * lim));
      n.vx *= 0.5;
      n.vy *= 0.5;
    }
  }
  return ns;
}

function Graph() {
  const g = useData<{ nodes: any[]; edges: any[] }>("/knowledge/graph");
  const [hover, setHover] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set(["task"]));
  const W = 1000,
    H = 620;
  const visible = useMemo(() => {
    if (!g.data) return { nodes: [] as GNode[], edges: [] as any[] };
    const nodes = g.data.nodes.filter((n) => !hidden.has(n.type));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = g.data.edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    return { nodes: layout(nodes, edges, W, H), edges };
  }, [g.data, hidden]);
  const pos = new Map(visible.nodes.map((n) => [n.id, n]));
  const neighbours = new Set<string>();
  if (hover) visible.edges.forEach((e) => (e.source === hover ? neighbours.add(e.target) : e.target === hover && neighbours.add(e.source)));

  if (g.error) return <ErrorBox error={g.error} />;
  if (!g.data) return <Loading />;
  const types = Array.from(new Set(g.data.nodes.map((n) => n.type)));
  return (
    <Panel
      title={`${visible.nodes.length} nodes · ${visible.edges.length} links`}
      actions={
        <div className="flex gap-2 flex-wrap">
          {types.map((t) => (
            <label key={t} className="flex items-center gap-1 text-[11px] text-muted cursor-pointer">
              <input
                type="checkbox"
                checked={!hidden.has(t)}
                onChange={() => {
                  const s = new Set(hidden);
                  s.has(t) ? s.delete(t) : s.add(t);
                  setHidden(s);
                }}
              />
              <span className="inline-block w-2.5 h-2.5 rounded-full" style={{ background: NODE_COLOR[t] ?? "#d2c6ca" }} />
              {t}
            </label>
          ))}
        </div>
      }
    >
      {visible.nodes.length === 0 ? (
        <Empty>Nothing to show yet. Notes with [[wikilinks]], research projects and experiments appear here.</Empty>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto max-h-[72vh]" role="img" aria-label="Knowledge relationship graph">
          {visible.edges.map((e) => {
            const a = pos.get(e.source)!,
              b = pos.get(e.target)!;
            const on = hover && (e.source === hover || e.target === hover);
            return (
              <line key={e.id} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={on ? "#d2c6ca" : "#4b343c"} strokeWidth={on ? 1.5 : 1}>
                <title>{e.relation}</title>
              </line>
            );
          })}
          {visible.nodes.map((n) => {
            const dim = hover && hover !== n.id && !neighbours.has(n.id);
            const r = n.type === "project" ? 9 : n.type === "research" ? 7 : 5;
            return (
              <g key={n.id} opacity={dim ? 0.25 : 1} onMouseEnter={() => setHover(n.id)} onMouseLeave={() => setHover(null)} className="cursor-default">
                <circle cx={n.x} cy={n.y} r={r + 6} fill="transparent" />
                <circle cx={n.x} cy={n.y} r={r} fill={NODE_COLOR[n.type] ?? "#d2c6ca"} stroke="#26151b" strokeWidth={2} />
                {(n.type === "project" || n.type === "research" || hover === n.id || neighbours.has(n.id)) && (
                  <text x={n.x + r + 4} y={n.y + 4} fontSize={11} fill="#fbf9fa">
                    {n.label}
                  </text>
                )}
                <title>
                  {n.type}: {n.label}
                </title>
              </g>
            );
          })}
        </svg>
      )}
    </Panel>
  );
}
