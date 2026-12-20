import { useState, type FormEvent } from "react";
import { api } from "../api";
import { Badge, Btn, ErrorBox, Field, Modal, priorityTone, useAction } from "../ui";

export const STATUSES = [
  { id: "backlog", label: "Backlog" },
  { id: "in_progress", label: "In progress" },
  { id: "blocked", label: "Blocked" },
  { id: "done", label: "Done" },
] as const;

export function TaskCard({ t, onChange, onOpen }: { t: any; onChange: () => void; onOpen: (t: any) => void }) {
  const act = useAction();
  const idx = STATUSES.findIndex((s) => s.id === t.status);
  const move = (d: number) => act.run(() => api.patch(`/tasks/${t.id}`, { status: STATUSES[idx + d].id })).then(onChange);
  return (
    <div className="bg-panel2 border border-line rounded-none p-2 text-[12px] fade">
      <div className="flex items-start gap-1.5">
        <Badge tone={priorityTone(t.priority)}>{t.priority}</Badge>
        <button className="text-left flex-1 hover:text-accent cursor-pointer leading-snug" onClick={() => onOpen(t)}>
          {t.title}
        </button>
      </div>
      <div className="flex flex-wrap gap-x-2 text-[10.5px] text-faint mt-1">
        <span>#{t.id}</span>
        {t.project_id && <span>{t.project_id}</span>}
        <span>{t.effort}</span>
        {t.source !== "user" && <span className="text-warn">{t.source}</span>}
        {t.due_date && <span>due {t.due_date}</span>}
        {t.milestone && <span>◆ {t.milestone}</span>}
        {t.blocked_by?.length > 0 && <span className="text-serious">waits on {t.blocked_by.map((x: number) => `#${x}`).join(", ")}</span>}
      </div>
      <div className="flex justify-between mt-1.5">
        <Btn small kind="ghost" disabled={idx === 0} onClick={() => move(-1)}>
          ←
        </Btn>
        <Btn small kind="ghost" disabled={idx === STATUSES.length - 1} onClick={() => move(1)}>
          →
        </Btn>
      </div>
      {act.error && <div className="text-crit text-[11px]">{act.error}</div>}
    </div>
  );
}

export function Kanban({ tasks, onChange, onOpen }: { tasks: any[]; onChange: () => void; onOpen: (t: any) => void }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-2">
      {STATUSES.map((s) => {
        const col = tasks.filter((t) => t.status === s.id);
        return (
          <div key={s.id} className="bg-panel border border-line rounded-none flex flex-col min-h-[200px]">
            <div className="h-8 px-2.5 flex items-center justify-between border-b border-line text-[11px] uppercase tracking-wide text-muted">
              {s.label} <span className="font-mono">{col.length}</span>
            </div>
            <div className="p-2 space-y-1.5 overflow-y-auto max-h-[62vh]">
              {col.map((t) => (
                <TaskCard key={t.id} t={t} onChange={onChange} onOpen={onOpen} />
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const EMPTY = { title: "", description: "", project_id: "", priority: "P2", status: "backlog", category: "feature", effort: "M", due_date: "", milestone: "", depends_on: "" };

export function TaskEditor(props: { task?: any; projects: any[]; defaultProject?: string; onClose: () => void; onSaved: () => void }) {
  const t = props.task;
  const [f, setF] = useState<any>(
    t
      ? { ...EMPTY, ...t, project_id: t.project_id ?? "", due_date: t.due_date ?? "", milestone: t.milestone ?? "", depends_on: (t.depends_on ?? []).join(", ") }
      : { ...EMPTY, project_id: props.defaultProject ?? "" },
  );
  const act = useAction();
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  const save = async (e: FormEvent) => {
    e.preventDefault();
    const body: any = {
      title: f.title,
      description: f.description,
      project_id: f.project_id || null,
      priority: f.priority,
      status: f.status,
      category: f.category,
      effort: f.effort,
      due_date: f.due_date || null,
      milestone: f.milestone || null,
      depends_on: String(f.depends_on)
        .split(/[,\s#]+/)
        .filter(Boolean)
        .map(Number),
    };
    const ok = await act.run(() => (t ? api.patch(`/tasks/${t.id}`, body) : api.post("/tasks", body)));
    if (ok) {
      props.onSaved();
      props.onClose();
    }
  };
  const remove = async () => {
    if (await act.run(() => api.del(`/tasks/${t.id}`))) {
      props.onSaved();
      props.onClose();
    }
  };
  return (
    <Modal title={t ? `Task #${t.id}` : "New task"} onClose={props.onClose} wide>
      <form onSubmit={save} className="grid grid-cols-6 gap-2.5">
        <Field label="Title" className="col-span-6">
          <input className="input" value={f.title} onChange={set("title")} required autoFocus />
        </Field>
        <Field label="Description (Markdown)" className="col-span-6">
          <textarea className="input min-h-[110px] font-mono text-[12px]" value={f.description} onChange={set("description")} />
        </Field>
        <Field label="Project" className="col-span-2">
          <select className="input" value={f.project_id} onChange={set("project_id")}>
            <option value="">—</option>
            {props.projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Priority">
          <select className="input" value={f.priority} onChange={set("priority")}>
            {["P0", "P1", "P2", "P3"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select className="input" value={f.status} onChange={set("status")}>
            {STATUSES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Effort">
          <select className="input" value={f.effort} onChange={set("effort")}>
            {["XS", "S", "M", "L", "XL"].map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </Field>
        <Field label="Category">
          <input className="input" value={f.category} onChange={set("category")} />
        </Field>
        <Field label="Due date" className="col-span-2">
          <input className="input" type="date" value={f.due_date} onChange={set("due_date")} />
        </Field>
        <Field label="Milestone" className="col-span-2">
          <input className="input" value={f.milestone} onChange={set("milestone")} />
        </Field>
        <Field label="Depends on (task ids)" className="col-span-2">
          <input className="input" value={f.depends_on} onChange={set("depends_on")} placeholder="e.g. 3, 7" />
        </Field>
        {t && (
          <div className="col-span-6 text-[11px] text-faint">
            source: {t.source}
            {t.source_ref && ` (${t.source_ref})`} · created {new Date(t.created_at).toLocaleString()}
          </div>
        )}
        <div className="col-span-6">
          <ErrorBox error={act.error} />
        </div>
        <div className="col-span-6 flex justify-between">
          {t ? (
            <Btn kind="danger" onClick={remove}>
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
