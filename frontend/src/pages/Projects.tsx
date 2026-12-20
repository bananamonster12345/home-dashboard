import { useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, qs } from "../api";
import { Activity } from "../components/Activity";
import { GenerateRecs, RecommendationList } from "../components/Recommendations";
import { Kanban, TaskEditor } from "../components/TaskBoard";
import {
  Badge, Btn, Empty, ErrorBox, Field, Loading, Markdown, Modal, PageHeader, Panel, Status, Tabs, Unavailable, ago, useAction, useData,
} from "../ui";
import { runtimeStatus } from "./Overview";
import { LaunchBar } from "../components/Launch";

// ---------------------------------------------------------------- list

export default function Projects() {
  const { data, error, reload } = useData<any[]>("/projects");
  const ws = useData<any>("/workspace");
  const [creating, setCreating] = useState(false);
  return (
    <div className="fade">
      <PageHeader
        title="Projects"
        sub="Registered in projects.yaml or created here. Only registered processes and containers can be controlled."
        actions={
          <>
            <Btn onClick={reload}>Refresh</Btn>
            <Btn kind="primary" onClick={() => setCreating(true)} disabled={!ws.data?.enabled} title={ws.data?.enabled ? "" : "Set HOMEDASH_PROJECTS_ROOT in .env"}>
              New project
            </Btn>
          </>
        }
      />
      <ErrorBox error={error} />
      {!data ? (
        <Loading />
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {data.map((p, i) => (
            <Panel
              key={p.id}
              className="tilt project-card rise"
              title={
                <Link to={`/projects/${p.id}`} className="text-ink hover:text-gold">
                  <span className="text-faint font-mono text-[11px] mr-2 align-middle">{String(i + 1).padStart(2, "0")}</span>
                  {p.name}
                </Link>
              }
              actions={<OpenButtons id={p.id} />}
            >
              <div className="card-num display outline-num" aria-hidden>{String(i + 1).padStart(2, "0")}</div>
              <p className="relative text-muted text-[12px] mb-2 line-clamp-3">{p.description || <Unavailable>no description</Unavailable>}</p>
              <div className="flex flex-wrap gap-1 mb-2">
                {p.stack.map((s: string) => (
                  <Badge key={s}>{s}</Badge>
                ))}
              </div>
              <div className="relative mb-4">
                <LaunchBar p={p} reload={reload} compact />
              </div>
              <div className="relative grid grid-cols-2 gap-x-4 gap-y-1 text-[12px]">
                <span className="text-muted">Runtime</span>
                <span>{runtimeStatus(p.runtime)}</span>
                <span className="text-muted">Version</span>
                <span className="font-mono">{p.version.value ?? <Unavailable>n/a</Unavailable>}</span>
                <span className="text-muted">Last commit</span>
                <span className="truncate">{p.git.available ? `${ago(p.git.last_commit?.date)} · ${p.git.last_commit?.subject}` : <Unavailable>{p.git.error}</Unavailable>}</span>
                <span className="text-muted">Attention</span>
                <span>{p.attention.length ? <Status tone="warn" label={p.attention[0]} /> : <Status tone="good" label="nothing" />}</span>
              </div>
            </Panel>
          ))}
        </div>
      )}
      {creating && <NewProject root={ws.data?.root} onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewProject({ root, onClose }: { root: string; onClose: () => void }) {
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const [git, setGit] = useState(true);
  const act = useAction();
  const nav = useNavigate();
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const r = await act.run(() => api.post("/workspace/projects", { name, description: desc, git_init: git }));
    if (r) nav(`/projects/${r.id}?new=1`);
  };
  return (
    <Modal title="New project" onClose={onClose}>
      <form onSubmit={submit} className="space-y-2.5">
        <Field label="Name">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} autoFocus required minLength={3} />
        </Field>
        <div className="text-[11px] text-muted font-mono">
          → {root}\{slug || "…"}
        </div>
        <Field label="What is it? (goes into README.md)">
          <textarea className="input" value={desc} onChange={(e) => setDesc(e.target.value)} />
        </Field>
        <label className="flex items-center gap-2 text-[12px]">
          <input type="checkbox" checked={git} onChange={(e) => setGit(e.target.checked)} /> Initialise a git repository
        </label>
        <ErrorBox error={act.error} />
        <Btn kind="primary" type="submit" busy={act.busy}>
          Create folder and register
        </Btn>
      </form>
    </Modal>
  );
}

export function OpenButtons({ id }: { id: string }) {
  const act = useAction();
  const [cmd, setCmd] = useState<string | null>(null);
  const open = async (launcher: string) => {
    const r = await act.run(() => api.post(`/projects/${id}/open`, { launcher }));
    if (r && !r.launched) setCmd(r.command);
  };
  return (
    <>
      <Btn small busy={act.busy} onClick={() => open("claude_code")} title="Open a terminal running Claude Code in the project folder">
        Claude Code
      </Btn>
      <Btn small onClick={() => open("vscode")}>VS Code</Btn>
      <Btn small onClick={() => open("folder")}>Folder</Btn>
      {act.error && <span className="text-crit text-[11px]">{act.error}</span>}
      {cmd && (
        <Modal title="Launcher not found on this machine" onClose={() => setCmd(null)}>
          <p className="text-[12px] mb-2">Run this yourself:</p>
          <code className="block font-mono text-[12px] bg-bg border border-line p-2 select-all">{cmd}</code>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------- workspace

type Tab = "overview" | "tasks" | "architecture" | "development" | "research" | "ai";

export function ProjectWorkspace() {
  const { id = "" } = useParams();
  const { data: p, error, reload } = useData<any>(`/projects/${id}`, [id]);
  const [tab, setTab] = useState<Tab>("overview");
  if (error) return <ErrorBox error={error} />;
  if (!p) return <Loading />;
  return (
    <div className="fade">
      <PageHeader
        title={p.name}
        sub={
          <span className="font-mono">
            {p.path} {p.repo_url && <a className="text-accent ml-2" href={p.repo_url} target="_blank" rel="noreferrer">repository ↗</a>}
          </span>
        }
        actions={
          <>
            <OpenButtons id={p.id} />
            <Btn onClick={reload}>Refresh</Btn>
          </>
        }
      />
      <Tabs<Tab>
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "overview", label: "Overview" },
          { id: "tasks", label: "Tasks" },
          { id: "architecture", label: "Architecture" },
          { id: "development", label: "Development" },
          { id: "research", label: "Research" },
          { id: "ai", label: "AI Analysis" },
        ]}
      />
      {tab === "overview" && <OverviewTab p={p} reload={reload} />}
      {tab === "tasks" && <TasksTab p={p} />}
      {tab === "architecture" && <ArchitectureTab p={p} />}
      {tab === "development" && <DevelopmentTab p={p} />}
      {tab === "research" && <ResearchTab p={p} />}
      {tab === "ai" && <AITab p={p} />}
    </div>
  );
}

function Controls({ p, reload }: { p: any; reload: () => void }) {
  const act = useAction();
  const [logs, setLogs] = useState<{ title: string; text: string } | null>(null);
  const control = (kind: string, target_id: string, action: string) =>
    act.run(() => api.post(`/projects/${p.id}/control`, { kind, target_id, action })).then(() => setTimeout(reload, 800));
  const showLogs = async (kind: string, target_id: string, title: string) => {
    const r = await act.run(() => api.get(`/projects/${p.id}/logs${qs({ kind, target_id, tail: 400 })}`));
    if (r) setLogs({ title, text: r.text || "(no output yet)" });
  };
  const rt = p.runtime;
  return (
    <Panel title="Controls">
      <div className="mb-4 pb-4 border-b border-line">
        <LaunchBar p={p} reload={reload} />
      </div>
      <ErrorBox error={act.error} />
      <table className="w-full text-[12px]">
        <tbody>
          {rt.compose.configured &&
            (rt.compose.available === false ? (
              <tr>
                <td colSpan={4} className="py-1.5">
                  <Status tone="crit" label="Docker not reachable" /> <span className="text-faint">{rt.compose.error}</span>
                </td>
              </tr>
            ) : (
              rt.compose.services.map((s: any) => (
                <tr key={s.service} className="border-b border-line">
                  <td className="py-1.5 pr-2">
                    <div className="font-medium">container: {s.service}</div>
                    <div className="text-faint text-[11px] font-mono">{s.container ?? "not created"}</div>
                  </td>
                  <td className="pr-2">
                    <Status tone={s.state === "running" ? (s.health === "unhealthy" ? "warn" : "good") : "muted"} label={`${s.state}${s.health ? ` (${s.health})` : ""}`} />
                  </td>
                  <td className="text-faint text-[11px]">{s.status}</td>
                  <td className="text-right whitespace-nowrap space-x-1">
                    <Btn small busy={act.busy} onClick={() => control("compose", s.service, s.state === "running" ? "stop" : "start")}>
                      {s.state === "running" ? "Stop" : "Start"}
                    </Btn>
                    <Btn small onClick={() => control("compose", s.service, "restart")}>Restart</Btn>
                    <Btn small kind="ghost" onClick={() => showLogs("compose", s.service, `${s.service} logs`)}>
                      Logs
                    </Btn>
                  </td>
                </tr>
              ))
            ))}
          {rt.processes.map((pr: any) => (
            <tr key={pr.id} className="border-b border-line last:border-0">
              <td className="py-1.5 pr-2">
                <div className="font-medium">{pr.label}</div>
                <div className="text-faint text-[11px] font-mono truncate max-w-[340px]" title={pr.argv.join(" ")}>
                  {pr.argv.join(" ")}
                  {pr.port && ` · :${pr.port}`}
                </div>
                {pr.requires.length > 0 && <div className="text-faint text-[11px]">needs: {pr.requires.join(", ")}</div>}
              </td>
              <td className="pr-2">
                <Status
                  tone={pr.state === "stopped" ? "muted" : pr.healthy === false ? "warn" : "good"}
                  label={`${pr.state}${pr.healthy === false ? ", health check failing" : pr.healthy ? ", healthy" : ""}`}
                />
              </td>
              <td className="text-faint text-[11px]">{pr.pid ? `pid ${pr.pid}` : ""}</td>
              <td className="text-right whitespace-nowrap space-x-1">
                {pr.state === "stopped" ? (
                  <Btn small kind="primary" busy={act.busy} onClick={() => control("process", pr.id, "start")}>
                    Start
                  </Btn>
                ) : (
                  <Btn small busy={act.busy} disabled={!pr.managed} title={pr.managed ? "" : "Started outside the dashboard"} onClick={() => control("process", pr.id, "stop")}>
                    Stop
                  </Btn>
                )}
                <Btn small disabled={!pr.managed} onClick={() => control("process", pr.id, "restart")}>
                  Restart
                </Btn>
                <Btn small kind="ghost" onClick={() => showLogs("process", pr.id, `${pr.label} logs`)}>
                  Logs
                </Btn>
                {pr.web_url && (
                  <a href={pr.web_url} target="_blank" rel="noreferrer">
                    <Btn small disabled={pr.state === "stopped"}>Open ↗</Btn>
                  </a>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rt.compose.configured && !rt.processes.length && <Empty>Nothing to launch is registered. Add processes or a compose file for this project in projects.yaml.</Empty>}
      {p.links.length > 0 && (
        <div className="mt-2 flex gap-2 flex-wrap">
          {p.links.map((l: any) => (
            <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="text-accent text-[12px]">
              {l.label} ↗
            </a>
          ))}
        </div>
      )}
      {logs && (
        <Modal title={logs.title} onClose={() => setLogs(null)} wide>
          <pre className="font-mono text-[11px] whitespace-pre-wrap max-h-[60vh] overflow-auto">{logs.text}</pre>
        </Modal>
      )}
    </Panel>
  );
}

function OverviewTab({ p, reload }: { p: any; reload: () => void }) {
  const recs = useData<any[]>(`/recommendations${qs({ project_id: p.id })}`, [p.id]);
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[3fr_2fr] gap-3">
      <div className="space-y-3">
        <Panel title="About">
          <p className="text-[12.5px] mb-2">{p.description || <Unavailable>no description</Unavailable>}</p>
          <div className="flex flex-wrap gap-1">
            {p.stack.map((s: string) => (
              <Badge key={s}>{s}</Badge>
            ))}
          </div>
          <div className="grid grid-cols-[140px_1fr] gap-y-1 text-[12px] mt-3">
            <span className="text-muted">Version</span>
            <span className="font-mono">
              {p.version.value ?? "—"} {p.version.source && <span className="text-faint">({p.version.source})</span>}
            </span>
            <span className="text-muted">Roadmap</span>
            <span>
              {p.roadmap ? (
                <>
                  {p.roadmap.done}/{p.roadmap.total} phases done <span className="text-faint">({p.roadmap.source})</span>
                </>
              ) : (
                <Unavailable>no roadmap file with checkable phases, so no completion estimate</Unavailable>
              )}
            </span>
            <span className="text-muted">Tasks</span>
            <span className="font-mono">
              {p.tasks.backlog} backlog · {p.tasks.in_progress} in progress · {p.tasks.blocked} blocked · {p.tasks.done} done
            </span>
            <span className="text-muted">Health</span>
            <span>{p.attention.length ? p.attention.map((a: string) => <div key={a}><Status tone="warn" label={a} /></div>) : <Status tone="good" label="no issues detected" />}</span>
          </div>
        </Panel>
        <Controls p={p} reload={reload} />
        <Panel title="Next steps (Claude)" actions={<GenerateRecs projectId={p.id} onDone={recs.reload} label="Analyse now" />}>
          <RecommendationList recs={recs.data ?? []} onChange={recs.reload} />
        </Panel>
      </div>
      <Panel title="Recent activity">
        <Activity items={p.recent_activity} />
      </Panel>
    </div>
  );
}

function TasksTab({ p }: { p: any }) {
  const { data, reload } = useData<any[]>(`/tasks${qs({ project_id: p.id })}`, [p.id]);
  const projects = useData<any[]>("/projects");
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <>
      <div className="mb-2">
        <Btn kind="primary" onClick={() => setEdit({})}>
          New task
        </Btn>
      </div>
      <Kanban tasks={data ?? []} onChange={reload} onOpen={setEdit} />
      {edit && <TaskEditor task={edit.id ? edit : undefined} defaultProject={p.id} projects={projects.data ?? []} onClose={() => setEdit(null)} onSaved={reload} />}
    </>
  );
}

function ArchitectureTab({ p }: { p: any }) {
  const files = useData<any[]>(`/projects/${p.id}/files`, [p.id]);
  const eps = useData<any[]>(`/projects/${p.id}/endpoints`, [p.id]);
  const compose = useData<any>(`/projects/${p.id}/compose`, [p.id]);
  const [doc, setDoc] = useState<{ path: string; text: string } | null>(null);
  const act = useAction();
  const docs = (files.data ?? []).filter((f) => f.kind === "doc");
  const openDoc = async (path: string) => {
    const r = await act.run(() => api.get(`/projects/${p.id}/file${qs({ path })}`));
    if (r) setDoc(r);
  };
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[2fr_3fr] gap-3">
      <div className="space-y-3">
        <Panel title="Stack and services">
          <div className="flex flex-wrap gap-1 mb-3">
            {p.stack.map((s: string) => (
              <Badge key={s}>{s}</Badge>
            ))}
          </div>
          <div className="text-[12px] space-y-1">
            {p.processes_config.map((pr: any) => (
              <div key={pr.id}>
                <span className="font-medium">{pr.label}</span> <span className="text-faint font-mono">:{pr.port ?? "—"}</span>
                {pr.requires.length > 0 && <span className="text-muted"> → depends on {pr.requires.join(", ")}</span>}
              </div>
            ))}
            {p.compose_config?.services.map((s: string) => (
              <div key={s}>
                <span className="font-medium">container {s}</span> <span className="text-faint">(docker compose)</span>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title={`HTTP endpoints in code (${eps.data?.length ?? "…"})`}>
          {eps.data?.length ? (
            <table className="w-full text-[11.5px] font-mono">
              <tbody>
                {eps.data.map((e, i) => (
                  <tr key={i} className="border-b border-line last:border-0">
                    <td className="py-0.5 pr-2 text-accent">{e.method}</td>
                    <td className="pr-2">{e.path}</td>
                    <td className="text-faint truncate max-w-[200px]">
                      {e.file}:{e.line}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <Empty>No FastAPI-style routes found in indexed code.</Empty>
          )}
        </Panel>
        <Panel title="Docker Compose">
          {compose.data?.configured ? (
            <>
              <div className="text-[11px] text-muted mb-1">
                Allowlisted: {compose.data.allowed_services.join(", ")} · {compose.data.file}
              </div>
              <pre className="font-mono text-[11px] bg-bg border border-line p-2 overflow-auto max-h-[300px]">{compose.data.raw ?? "file not found"}</pre>
            </>
          ) : (
            <Empty>No compose file registered.</Empty>
          )}
        </Panel>
      </div>
      <Panel title={`Documentation (${docs.length} indexed files)`}>
        <ErrorBox error={act.error} />
        {doc ? (
          <>
            <div className="flex items-center justify-between mb-2">
              <code className="font-mono text-[11px] text-accent">{doc.path}</code>
              <Btn small onClick={() => setDoc(null)}>
                Back to list
              </Btn>
            </div>
            <div className="max-h-[70vh] overflow-auto">{doc.path.endsWith(".md") ? <Markdown text={doc.text} /> : <pre className="font-mono text-[11px] whitespace-pre-wrap">{doc.text}</pre>}</div>
          </>
        ) : (
          <ul className="text-[12px] max-h-[70vh] overflow-auto">
            {docs.map((f) => (
              <li key={f.path}>
                <button className="w-full text-left py-1 hover:text-accent cursor-pointer flex gap-2" onClick={() => openDoc(f.path)}>
                  <span className="font-mono text-faint text-[11px] w-[45%] truncate">{f.path}</span>
                  <span className="truncate">{f.title}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function DevelopmentTab({ p }: { p: any }) {
  const commits = useData<any[]>(`/projects/${p.id}/commits?n=80`, [p.id]);
  const g = p.git;
  if (!g.available) return <Empty>Git is not available for this project: {g.error}</Empty>;
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_2fr] gap-3">
      <Panel title="Repository">
        <div className="grid grid-cols-[130px_1fr] gap-y-1 text-[12px]">
          <span className="text-muted">Branch</span>
          <span className="font-mono">{g.branch}</span>
          <span className="text-muted">Commits</span>
          <span className="font-mono">{g.commit_count}</span>
          <span className="text-muted">Latest tag</span>
          <span className="font-mono">{g.latest_tag ?? "—"}</span>
          <span className="text-muted">Remote</span>
          <span className="font-mono truncate">{g.remote ?? "—"}</span>
          <span className="text-muted">vs upstream</span>
          <span className="font-mono">{g.ahead === null ? "no upstream" : `${g.ahead} ahead, ${g.behind} behind`}</span>
          <span className="text-muted">Working tree</span>
          <span>
            {g.content_changed_files.length} with content changes, {g.untracked_files.length} untracked
            {g.line_ending_only > 0 && <span className="text-faint">, {g.line_ending_only} line-ending only</span>}
          </span>
          <span className="text-muted">Branches</span>
          <span className="font-mono text-[11px]">{g.branches.join(" ")}</span>
        </div>
        {g.content_changed_files.length > 0 && (
          <div className="mt-2">
            <span className="label">Uncommitted content changes</span>
            {g.content_changed_files.map((f: string) => (
              <div key={f} className="font-mono text-[11px]">
                {f}
              </div>
            ))}
          </div>
        )}
      </Panel>
      <Panel title="Changelog (git log)" pad={false}>
        <div className="max-h-[70vh] overflow-auto">
          <table className="w-full text-[12px]">
            <tbody>
              {(commits.data ?? []).map((c) => (
                <tr key={c.sha} className="border-b border-line">
                  <td className="px-3 py-1 font-mono text-accent text-[11px]">{c.short}</td>
                  <td className="py-1 pr-2">{c.subject}</td>
                  <td className="py-1 pr-2 font-mono text-[11px] whitespace-nowrap">
                    <span className="text-good">+{c.insertions}</span> <span className="text-crit">-{c.deletions}</span>
                  </td>
                  <td className="py-1 pr-3 text-faint text-[11px] whitespace-nowrap">{new Date(c.date).toLocaleDateString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>
    </div>
  );
}

function ResearchTab({ p }: { p: any }) {
  const research = useData<any[]>("/research");
  const notes = useData<any[]>("/notes");
  const nav = useNavigate();
  const rs = (research.data ?? []).filter((r) => r.project_id === p.id);
  const ns = (notes.data ?? []).filter((n) => n.project_id === p.id);
  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
      <Panel
        title="Research projects"
        actions={
          <Btn
            small
            kind="primary"
            onClick={() =>
              nav(
                `/assistant?mode=research_assistant&project=${p.id}&q=${encodeURIComponent(
                  `Suggest research directions that build on ${p.name}. Use its findings and limitations, separate established results from hypotheses and ideas, and cite sources.`,
                )}`,
              )
            }
          >
            Find research directions
          </Btn>
        }
      >
        {rs.length ? rs.map((r) => <div key={r.id} className="py-1 text-[12px]">◎ {r.title} <span className="text-faint">stage {r.stage}</span></div>) : <Empty>No research projects linked to {p.name} yet.</Empty>}
      </Panel>
      <Panel title="Notes and findings">
        {ns.length ? ns.map((n) => <div key={n.id} className="py-1 text-[12px]">{n.title} <Badge>{n.kind}</Badge></div>) : <Empty>No notes linked yet. Write [[project:{p.id}]] in a note to link it.</Empty>}
      </Panel>
    </div>
  );
}

const ANALYSES = [
  { mode: "project_analyst", label: "Technical assessment", q: (n: string) => `Give me a technical assessment of ${n}: what is implemented (verified in code), what is only documented, technical debt, weaknesses, and an actionable roadmap.` },
  { mode: "architecture_reviewer", label: "Architecture review", q: (n: string) => `Review the architecture of ${n}. Check the code, list weaknesses by severity and the change that fixes each.` },
  { mode: "development_planner", label: "Roadmap", q: (n: string) => `Create a development roadmap for ${n} with milestones, tasks (effort XS-XL), dependencies and acceptance criteria.` },
  { mode: "experiment_analyst", label: "Results review", q: (n: string) => `Review the stored experiment results of ${n}. What do they show, what don't they show, and what experiment should run next?` },
  { mode: "project_analyst", label: "More impressive", q: (n: string) => `How could I make ${n} more technically impressive for my portfolio? Ground every suggestion in what the project already does.` },
];

function AITab({ p }: { p: any }) {
  const nav = useNavigate();
  const recs = useData<any[]>(`/recommendations${qs({ project_id: p.id })}`, [p.id]);
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[1fr_2fr] gap-3">
      <Panel title="Ask Claude about this project">
        <div className="space-y-1.5">
          {ANALYSES.map((a) => (
            <button
              key={a.label}
              className="w-full text-left bg-panel2 border border-line hover:border-accent rounded-none px-3 py-2 cursor-pointer"
              onClick={() => nav(`/assistant?mode=${a.mode}&project=${p.id}&q=${encodeURIComponent(a.q(p.name))}`)}
            >
              <div className="font-medium text-[12.5px]">{a.label}</div>
              <div className="text-[11px] text-muted line-clamp-2">{a.q(p.name)}</div>
            </button>
          ))}
        </div>
        <p className="text-[11px] text-faint mt-3">
          Claude reads this project through the dashboard's index (docs, code, config; never .env or keys), plus git history, tasks and stored results. File content is passed as untrusted data.
        </p>
      </Panel>
      <Panel title="Grounded recommendations" actions={<GenerateRecs projectId={p.id} onDone={recs.reload} label="Regenerate" />}>
        <RecommendationList recs={recs.data ?? []} onChange={recs.reload} />
      </Panel>
    </div>
  );
}
