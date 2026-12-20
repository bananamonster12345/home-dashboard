import { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { qs } from "../api";
import { Kanban, STATUSES, TaskEditor } from "../components/TaskBoard";
import { Badge, Btn, Empty, PageHeader, Panel, Tabs, priorityTone, useData } from "../ui";

type View = "board" | "list" | "timeline";

export default function Tasks() {
  const [project, setProject] = useState("");
  const [q, setQ] = useState("");
  const [prio, setPrio] = useState("");
  const [source, setSource] = useState("");
  const [view, setView] = useState<View>("board");
  const [sort, setSort] = useState<{ k: string; dir: 1 | -1 }>({ k: "priority", dir: 1 });
  const { data, reload } = useData<any[]>(`/tasks${qs({ project_id: project, q })}`, [project, q]);
  const next = useData<any[]>(`/tasks/next${qs({ project_id: project })}`, [project, data]);
  const projects = useData<any[]>("/projects");
  const [edit, setEdit] = useState<any | null>(null);
  const nav = useNavigate();

  const tasks = useMemo(
    () => (data ?? []).filter((t) => (!prio || t.priority === prio) && (!source || t.source === source)),
    [data, prio, source],
  );
  const sorted = useMemo(
    () => [...tasks].sort((a, b) => String(a[sort.k] ?? "~").localeCompare(String(b[sort.k] ?? "~")) * sort.dir),
    [tasks, sort],
  );
  const milestones = useMemo(() => {
    const m: Record<string, { total: number; done: number }> = {};
    (data ?? []).forEach((t) => {
      if (!t.milestone) return;
      m[t.milestone] ??= { total: 0, done: 0 };
      m[t.milestone].total++;
      if (t.status === "done") m[t.milestone].done++;
    });
    return Object.entries(m);
  }, [data]);

  const reloadAll = () => {
    reload();
    next.reload();
  };

  return (
    <div className="fade">
      <PageHeader
        title="Task Centre"
        sub="Tasks from you, Claude's accepted recommendations, research and experiments."
        actions={
          <>
            <Btn
              onClick={() =>
                nav(
                  `/assistant?mode=development_planner${project ? `&project=${project}` : ""}&q=${encodeURIComponent(
                    "Look at my open tasks, their dependencies and the project goals. Recommend a priority order and say which tasks to re-prioritise, split or drop, and why.",
                  )}`,
                )
              }
            >
              Ask Claude to prioritise
            </Btn>
            <Btn kind="primary" onClick={() => setEdit({})}>
              New task
            </Btn>
          </>
        }
      />
      <div className="flex flex-wrap gap-2 mb-3">
        <input className="input !w-[220px]" placeholder="Search tasks" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input !w-auto" value={project} onChange={(e) => setProject(e.target.value)}>
          <option value="">All projects</option>
          {(projects.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select className="input !w-auto" value={prio} onChange={(e) => setPrio(e.target.value)}>
          <option value="">Any priority</option>
          {["P0", "P1", "P2", "P3"].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
        <select className="input !w-auto" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Any source</option>
          {["user", "claude", "research", "review", "tech_debt", "experiment", "milestone"].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-1 2xl:grid-cols-[1fr_300px] gap-3">
        <div>
          <Tabs<View>
            value={view}
            onChange={setView}
            tabs={[
              { id: "board", label: "Board" },
              { id: "list", label: "List" },
              { id: "timeline", label: "Timeline" },
            ]}
          />
          {view === "board" && <Kanban tasks={tasks} onChange={reloadAll} onOpen={setEdit} />}
          {view === "list" && (
            <Panel pad={false}>
              <table className="w-full text-[12px]">
                <thead className="text-muted text-[11px] uppercase">
                  <tr className="border-b border-line">
                    {[
                      ["id", "#"],
                      ["priority", "Priority"],
                      ["title", "Title"],
                      ["project_id", "Project"],
                      ["status", "Status"],
                      ["effort", "Effort"],
                      ["due_date", "Due"],
                      ["source", "Source"],
                    ].map(([k, l]) => (
                      <th key={k} className="text-left px-3 py-2 font-medium cursor-pointer select-none" onClick={() => setSort({ k, dir: sort.k === k ? (-sort.dir as 1 | -1) : 1 })}>
                        {l} {sort.k === k && (sort.dir === 1 ? "▲" : "▼")}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sorted.map((t) => (
                    <tr key={t.id} className="border-b border-line hover:bg-white/[0.02] cursor-pointer" onClick={() => setEdit(t)}>
                      <td className="px-3 py-1.5 font-mono text-faint">{t.id}</td>
                      <td className="px-3">
                        <Badge tone={priorityTone(t.priority)}>{t.priority}</Badge>
                      </td>
                      <td className="px-3">
                        {t.title} {t.blocked_by.length > 0 && <span className="text-serious text-[11px]">waits on {t.blocked_by.map((x: number) => `#${x}`).join(" ")}</span>}
                      </td>
                      <td className="px-3 text-muted">{t.project_id ?? "—"}</td>
                      <td className="px-3">{STATUSES.find((s) => s.id === t.status)?.label}</td>
                      <td className="px-3 font-mono">{t.effort}</td>
                      <td className="px-3 font-mono">{t.due_date ?? "—"}</td>
                      <td className="px-3 text-muted">{t.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!sorted.length && <Empty>No tasks match.</Empty>}
            </Panel>
          )}
          {view === "timeline" && <Timeline tasks={tasks} onOpen={setEdit} />}
        </div>
        <div className="space-y-3">
          <Panel title="Up next (dependency-aware)">
            <p className="text-[11px] text-faint mb-2">Ready tasks only (dependencies done), by priority, then how many tasks each unblocks, then due date.</p>
            {(next.data ?? []).map((t, i) => (
              <button key={t.id} onClick={() => setEdit(t)} className="w-full text-left flex gap-2 py-1 text-[12px] hover:text-accent cursor-pointer">
                <span className="font-mono text-faint w-4">{i + 1}</span>
                <Badge tone={priorityTone(t.priority)}>{t.priority}</Badge>
                <span className="flex-1 truncate">{t.title}</span>
                {t.unblocks > 0 && <span className="text-[10.5px] text-accent3">unblocks {t.unblocks}</span>}
              </button>
            ))}
            {!next.data?.length && <Empty>Nothing ready.</Empty>}
          </Panel>
          <Panel title="Milestones">
            {milestones.length ? (
              milestones.map(([m, s]) => (
                <div key={m} className="mb-2 text-[12px]">
                  <div className="flex justify-between">
                    <span>◆ {m}</span>
                    <span className="font-mono text-muted">
                      {s.done}/{s.total}
                    </span>
                  </div>
                  <div className="h-1 bg-line rounded-full mt-1">
                    <div className="h-1 bg-accent rounded-full" style={{ width: `${(100 * s.done) / s.total}%` }} />
                  </div>
                </div>
              ))
            ) : (
              <Empty>Set a milestone on tasks to track it here.</Empty>
            )}
          </Panel>
        </div>
      </div>
      {edit && <TaskEditor task={edit.id ? edit : undefined} projects={projects.data ?? []} defaultProject={project} onClose={() => setEdit(null)} onSaved={reloadAll} />}
    </div>
  );
}

function Timeline({ tasks, onOpen }: { tasks: any[]; onOpen: (t: any) => void }) {
  const dated = tasks.filter((t) => t.due_date || t.created_at).map((t) => ({ ...t, start: t.created_at.slice(0, 10), end: t.due_date ?? t.created_at.slice(0, 10) }));
  if (!dated.length) return <Empty>No tasks.</Empty>;
  const day = 86400000;
  const min = Math.min(...dated.map((t) => +new Date(t.start)));
  const max = Math.max(...dated.map((t) => +new Date(t.end)), Date.now()) + day;
  const span = max - min || day;
  const today = ((Date.now() - min) / span) * 100;
  return (
    <Panel pad={false}>
      <div className="relative p-3">
        <div className="absolute top-0 bottom-0 border-l border-warn/60" style={{ left: `calc(220px + (100% - 232px) * ${today / 100})` }} title="today" />
        {dated.map((t) => {
          const l = ((+new Date(t.start) - min) / span) * 100;
          const w = Math.max(((+new Date(t.end) - +new Date(t.start) + day) / span) * 100, 1);
          return (
            <div key={t.id} className="flex items-center h-6 text-[12px]">
              <button onClick={() => onOpen(t)} className="w-[220px] truncate text-left pr-2 hover:text-accent cursor-pointer">
                {t.title}
              </button>
              <div className="flex-1 relative h-3">
                <div
                  className={`absolute h-3 rounded-none ${t.status === "done" ? "bg-faint/50" : t.status === "blocked" ? "bg-serious/70" : "bg-accent/70"}`}
                  style={{ left: `${l}%`, width: `${w}%` }}
                  title={`${t.start} → ${t.end}${t.due_date ? "" : " (no due date)"}`}
                />
              </div>
            </div>
          );
        })}
        <div className="flex justify-between text-[10.5px] text-faint mt-1 pl-[220px]">
          <span>{new Date(min).toLocaleDateString()}</span>
          <span>{new Date(max).toLocaleDateString()}</span>
        </div>
      </div>
    </Panel>
  );
}
