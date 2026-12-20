import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";
import { Badge, Btn, Empty, ErrorBox, Field, Modal, PageHeader, Panel, Tabs, useAction, useData } from "../ui";

const FIELDS: [string, string][] = [
  ["question", "Research question"],
  ["abstract", "Abstract"],
  ["objectives", "Objectives"],
  ["hypotheses", "Hypotheses"],
  ["methodology", "Methodology"],
  ["literature", "Literature review"],
  ["requirements", "Technical requirements"],
  ["findings", "Findings"],
  ["limitations", "Limitations"],
  ["conclusion", "Conclusion"],
  ["future_work", "Future work"],
];

const AREAS = ["Software engineering", "AI and machine learning", "Security", "Data and analytics", "Web development", "Hardware", "Science", "Other"];

export default function Research() {
  const [tab, setTab] = useState<"pipeline" | "literature">("pipeline");
  const nav = useNavigate();
  return (
    <div className="fade">
      <PageHeader
        title="Research Lab"
        sub="Research projects move through ten stages, from idea to publication."
        actions={
          <Btn
            kind="primary"
            onClick={() =>
              nav(
                `/assistant?mode=research_assistant&q=${encodeURIComponent(
                  "Suggest 5 worthwhile research directions in AI / LLM / agent security that build on my existing projects. For each: why it matters now, what is established (with sources), the gap, a falsifiable research question, and a first experiment I could run with my local setup.",
                )}`,
              )
            }
          >
            Discover directions with Claude
          </Btn>
        }
      />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "pipeline", label: "Research projects" },
          { id: "literature", label: "Literature library" },
        ]}
      />
      {tab === "pipeline" ? <Pipeline /> : <Literature />}
    </div>
  );
}

function Pipeline() {
  const stages = useData<any[]>("/research/stages");
  const list = useData<any[]>("/research");
  const [open, setOpen] = useState<number | "new" | null>(null);
  return (
    <>
      <div className="mb-2">
        <Btn kind="primary" onClick={() => setOpen("new")}>
          New research project
        </Btn>
      </div>
      <div className="flex gap-2 overflow-x-auto pb-2">
        {(stages.data ?? []).map((s) => {
          const items = (list.data ?? []).filter((r) => r.stage === s.stage);
          return (
            <div key={s.stage} className="w-[190px] shrink-0 bg-panel border border-line rounded-none">
              <div className="h-9 px-2 flex items-center gap-1.5 border-b border-line text-[11px] text-muted">
                <span className="font-mono text-faint">{s.stage}</span>
                <span className="truncate flex-1">{s.name}</span>
                <span className="font-mono">{items.length}</span>
              </div>
              <div className="p-1.5 space-y-1.5 min-h-[120px]">
                {items.map((r) => (
                  <button key={r.id} onClick={() => setOpen(r.id)} className="w-full text-left bg-panel2 border border-line hover:border-accent rounded-none p-2 text-[12px] cursor-pointer">
                    <div className="line-clamp-2">{r.title}</div>
                    <div className="text-[10.5px] text-faint mt-0.5">
                      {r.area || "—"}
                      {r.origin === "claude" && <span className="text-warn"> · by Claude</span>}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {open && <ResearchEditor id={open} stages={stages.data ?? []} onClose={() => setOpen(null)} onSaved={list.reload} />}
    </>
  );
}

function ResearchEditor({ id, stages, onClose, onSaved }: { id: number | "new"; stages: any[]; onClose: () => void; onSaved: () => void }) {
  const existing = useData<any>(id === "new" ? null : `/research/${id}`, [id]);
  const projects = useData<any[]>("/projects");
  const [f, setF] = useState<any>(null);
  const act = useAction();
  const nav = useNavigate();
  const r = id === "new" ? { title: "", stage: 1, area: "", project_id: null } : existing.data;
  const form = f ?? r;
  if (!form) return null;
  const set = (k: string) => (e: any) => setF({ ...form, [k]: e.target.value });
  const save = async (e?: FormEvent) => {
    e?.preventDefault();
    const body: any = { ...form, project_id: form.project_id || null };
    ["id", "created_at", "updated_at", "links", "experiments", "origin", "stage"].forEach((k) => delete body[k]);
    const out = await act.run(() => (id === "new" ? api.post("/research", { ...body, stage: 1 }) : api.patch(`/research/${id}`, body)));
    if (out) {
      onSaved();
      onClose();
    }
  };
  const move = async (stage: number) => {
    if (id === "new") return;
    const out = await act.run(() => api.post(`/research/${id}/stage`, { stage }));
    if (out) {
      setF({ ...form, stage: out.stage });
      existing.reload();
      onSaved();
    }
  };
  return (
    <Modal title={id === "new" ? "New research project" : form.title} onClose={onClose} wide>
      <form onSubmit={save} className="space-y-2.5">
        <Field label="Title">
          <input className="input" value={form.title} onChange={set("title")} required />
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <Field label="Area">
            <input className="input" list="areas" value={form.area ?? ""} onChange={set("area")} />
            <datalist id="areas">
              {AREAS.map((a) => (
                <option key={a} value={a} />
              ))}
            </datalist>
          </Field>
          <Field label="Related project">
            <select className="input" value={form.project_id ?? ""} onChange={set("project_id")}>
              <option value="">—</option>
              {(projects.data ?? []).map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {id !== "new" && (
          <div>
            <span className="label">Stage</span>
            <div className="flex flex-wrap gap-1">
              {stages.map((s) => (
                <button
                  type="button"
                  key={s.stage}
                  onClick={() => move(s.stage)}
                  className={`text-[11px] border rounded-none px-1.5 h-6 cursor-pointer ${form.stage === s.stage ? "border-accent bg-accent/15" : form.stage > s.stage ? "border-line text-muted" : "border-line text-faint"}`}
                >
                  {s.stage}. {s.name}
                </button>
              ))}
            </div>
          </div>
        )}
        {FIELDS.map(([k, l]) => (
          <Field key={k} label={l}>
            <textarea className="input" value={form[k] ?? ""} onChange={set(k)} />
          </Field>
        ))}
        {id !== "new" && existing.data?.experiments?.length > 0 && (
          <div className="text-[12px]">
            <span className="label">Experiments</span>
            {existing.data.experiments.map((e: any) => (
              <div key={e.id}>△ {e.title} <Badge>{e.status}</Badge></div>
            ))}
          </div>
        )}
        <ErrorBox error={act.error} />
        <div className="flex justify-between">
          <div className="flex gap-2">
            {id !== "new" && (
              <>
                <Btn
                  onClick={() =>
                    nav(
                      `/assistant?mode=research_assistant&q=${encodeURIComponent(
                        `Help me develop my research project "${form.title}". Question: ${form.question || "(none yet)"}. Hypotheses: ${form.hypotheses || "(none yet)"}. Critique the question, propose methodology and experiments, and point me to relevant literature with sources.`,
                      )}`,
                    )
                  }
                >
                  Develop with Claude
                </Btn>
                <Btn kind="danger" onClick={() => act.run(() => api.del(`/research/${id}`)).then(() => (onSaved(), onClose()))}>
                  Delete
                </Btn>
              </>
            )}
          </div>
          <Btn kind="primary" type="submit" busy={act.busy}>
            Save
          </Btn>
        </div>
      </form>
    </Modal>
  );
}

const PAPER_FIELDS: [string, string, boolean][] = [
  ["title", "Title", false],
  ["authors", "Authors", false],
  ["published", "Publication date", false],
  ["url", "DOI or URL", false],
  ["area", "Research area", false],
  ["abstract", "Abstract", true],
  ["key_findings", "Key findings", true],
  ["methodology", "Methodology", true],
  ["limitations", "Limitations", true],
  ["notes", "Personal notes", true],
];

function Literature() {
  const papers = useData<any[]>("/papers");
  const [edit, setEdit] = useState<any | null>(null);
  const [q, setQ] = useState("");
  const shown = (papers.data ?? []).filter((p) => !q || `${p.title} ${p.authors} ${p.area} ${p.notes}`.toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <div className="flex gap-2 mb-2">
        <input className="input !w-[260px]" placeholder="Search library" value={q} onChange={(e) => setQ(e.target.value)} />
        <Btn kind="primary" onClick={() => setEdit({})}>
          Add paper
        </Btn>
      </div>
      <Panel pad={false}>
        <table className="w-full text-[12px]">
          <thead className="text-muted text-[11px] uppercase">
            <tr className="border-b border-line">
              {["Title", "Authors", "Date", "Area", "Link"].map((h) => (
                <th key={h} className="text-left px-3 py-2 font-medium">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {shown.map((p) => (
              <tr key={p.id} className="border-b border-line hover:bg-white/[0.02] cursor-pointer" onClick={() => setEdit(p)}>
                <td className="px-3 py-1.5">{p.title}</td>
                <td className="px-3 text-muted truncate max-w-[200px]">{p.authors}</td>
                <td className="px-3 font-mono">{p.published ?? "—"}</td>
                <td className="px-3">{p.area}</td>
                <td className="px-3">
                  {p.url && (
                    <a href={p.url.startsWith("10.") ? `https://doi.org/${p.url}` : p.url} target="_blank" rel="noreferrer" className="text-accent" onClick={(e) => e.stopPropagation()}>
                      open ↗
                    </a>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!shown.length && <Empty>No papers yet. Add the ones you read; link them to research projects and experiments from the Knowledge Base.</Empty>}
      </Panel>
      {edit && <PaperEditor paper={edit} onClose={() => setEdit(null)} onSaved={papers.reload} />}
    </>
  );
}

function PaperEditor({ paper, onClose, onSaved }: { paper: any; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState<any>({ ...paper });
  const act = useAction();
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body: any = {};
    PAPER_FIELDS.forEach(([k]) => (body[k] = f[k] || (k === "url" || k === "published" ? null : "")));
    if (await act.run(() => (paper.id ? api.patch(`/papers/${paper.id}`, body) : api.post("/papers", body)))) {
      onSaved();
      onClose();
    }
  };
  return (
    <Modal title={paper.id ? "Paper" : "Add paper"} onClose={onClose} wide>
      <form onSubmit={save} className="grid grid-cols-2 gap-2.5">
        {PAPER_FIELDS.map(([k, l, long]) => (
          <Field key={k} label={l} className={long || k === "title" ? "col-span-2" : ""}>
            {long ? <textarea className="input" value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} /> : <input className="input" value={f[k] ?? ""} required={k === "title"} onChange={(e) => setF({ ...f, [k]: e.target.value })} />}
          </Field>
        ))}
        <div className="col-span-2">
          <ErrorBox error={act.error} />
        </div>
        <div className="col-span-2 flex justify-between">
          {paper.id ? (
            <Btn kind="danger" onClick={() => act.run(() => api.del(`/papers/${paper.id}`)).then(() => (onSaved(), onClose()))}>
              Delete
            </Btn>
          ) : (
            <span />
          )}
          <Btn kind="primary" type="submit" busy={act.busy}>
            Save
          </Btn>
        </div>
      </form>
    </Modal>
  );
}
