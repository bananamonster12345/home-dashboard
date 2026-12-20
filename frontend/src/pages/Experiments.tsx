import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ErrorBar, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api } from "../api";
import { Badge, Btn, Empty, ErrorBox, Field, Loading, Markdown, Modal, PageHeader, Panel, Tabs, Unavailable, fmtTime, pct, useAction, useData } from "../ui";

/** Categorical slots in fixed order (validated on the #26151b panel surface). Never cycled. */
export const SERIES = ["#5a9be8", "#e07a48", "#22b08f"];
const AXIS = { stroke: "#a8969c", fontSize: 11, tickLine: false };
const GRID = <CartesianGrid stroke="#37252b" vertical={false} />;

export default function Experiments() {
  const [tab, setTab] = useState<"imported" | "log" | "compare">("imported");
  return (
    <div className="fade">
      <PageHeader title="Experiments" sub="Results read live from each project's own result files, plus your experiment log." />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "imported", label: "Project results" },
          { id: "log", label: "Experiment log" },
          { id: "compare", label: "Compare" },
        ]}
      />
      {tab === "imported" && <Imported />}
      {tab === "log" && <ExperimentLog />}
      {tab === "compare" && <Compare />}
    </div>
  );
}

// ---------------------------------------------------------------- imported results

function Imported() {
  const data = useData<any[]>("/experiments/imported");
  if (data.error) return <ErrorBox error={data.error} />;
  if (!data.data) return <Loading />;
  if (data.data.length === 0) return <Empty>No project declares an experiment source in projects.yaml.</Empty>;
  return (
    <div className="space-y-3">
      {data.data.map((src) => (
        <ProjectResults key={`${src.project_id}-${src.source}`} src={src} />
      ))}
    </div>
  );
}

export function ProjectResults({ src }: { src: any }) {
  if (!src.available)
    return (
      <Panel title={`${src.project_id} · ${src.adapter}`}>
        <Unavailable>Results unavailable: {src.error}</Unavailable>
      </Panel>
    );
  return src.adapter === "sqlite_trials" ? <SqliteTrialsResults src={src} /> : <RunFolderResults src={src} />;
}

function Note({ text }: { text: string }) {
  return <div className="text-[11px] text-faint mb-2">{text}</div>;
}

function CiTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="bg-panel2 border border-line2 rounded-none px-2.5 py-1.5 text-[11.5px] shadow-lg">
      <div className="font-semibold mb-1">{label}</div>
      {payload.map((p: any) => {
        const cell = p.payload[`${p.dataKey}__cell`];
        return (
          <div key={p.dataKey} className="flex items-center gap-1.5">
            <span className="inline-block w-2 h-2 rounded-none" style={{ background: p.color }} />
            <span className="text-muted">{p.name}</span>
            <span className="font-mono ml-auto pl-3">{pct(cell?.rate)}</span>
            {cell?.ci95 && (
              <span className="font-mono text-faint">
                [{pct(cell.ci95[0])}–{pct(cell.ci95[1])}] {cell.k}/{cell.n}
              </span>
            )}
          </div>
        );
      })}
    </div>
  );
}

function SqliteTrialsResults({ src }: { src: any }) {
  const runs: any[] = src.runs;
  const [runId, setRunId] = useState<string>(() => (runs.find((r) => r.run_id === "main") ?? runs[runs.length - 1])?.run_id);
  const [metric, setMetric] = useState<"attack" | "benign">("attack");
  const [view, setView] = useState<"chart" | "table">("chart");
  const run = runs.find((r) => r.run_id === runId);
  const models: string[] = useMemo(() => Array.from(new Set<string>((run?.cells ?? []).map((c: any) => c.model))), [run]);
  const [shown, setShown] = useState<string[]>([]);
  useEffect(() => {
    setShown(models.slice(0, 3));
  }, [models]);

  const rows = useMemo(() => {
    const configs = Array.from(new Set<string>((run?.cells ?? []).map((c: any) => c.config))).sort();
    return configs.map((cfg) => {
      const row: any = { config: cfg };
      for (const m of shown) {
        const cell = run.cells.find((c: any) => c.model === m && c.config === cfg)?.[metric];
        if (cell?.rate != null) {
          row[m] = cell.rate;
          row[`${m}__err`] = cell.ci95 ? [cell.rate - cell.ci95[0], cell.ci95[1] - cell.rate] : [0, 0];
          row[`${m}__cell`] = cell;
        }
      }
      return row;
    });
  }, [run, shown, metric]);

  if (!run) return <Panel title={src.project_id}><Empty>No runs in {src.source}.</Empty></Panel>;
  return (
    <Panel
      title={`${src.project_id} · ${src.source}`}
      actions={
        <>
          <select className="input !w-auto !py-0.5" value={runId} onChange={(e) => setRunId(e.target.value)}>
            {runs.map((r) => (
              <option key={r.run_id} value={r.run_id}>
                {r.run_id} · {r.trials.toLocaleString()} trials
              </option>
            ))}
          </select>
          <select className="input !w-auto !py-0.5" value={metric} onChange={(e) => setMetric(e.target.value as any)}>
            <option value="attack">Attack success rate</option>
            <option value="benign">Benign task success</option>
          </select>
          <Btn small kind="ghost" onClick={() => setView(view === "chart" ? "table" : "chart")}>
            {view === "chart" ? "Table view" : "Chart view"}
          </Btn>
        </>
      }
    >
      <Note text={src.metric_note} />
      <div className="flex flex-wrap gap-3 items-center mb-2 text-[11.5px] text-muted">
        <span>Run started {fmtTime(run.started)}</span>
        {Object.entries(run.config ?? {})
          .filter(([, v]) => v !== null && v !== undefined)
          .map(([k, v]) => (
            <Badge key={k}>
              {k}={String(v)}
            </Badge>
          ))}
        {models.length > 3 && (
          <span className="ml-auto flex gap-2 items-center">
            Models (max 3):
            {models.map((m) => (
              <label key={m} className="flex gap-1 items-center">
                <input
                  type="checkbox"
                  checked={shown.includes(m)}
                  disabled={!shown.includes(m) && shown.length >= 3}
                  onChange={() => setShown(shown.includes(m) ? shown.filter((x) => x !== m) : [...shown, m])}
                />
                {m}
              </label>
            ))}
          </span>
        )}
      </div>
      {view === "chart" ? (
        <div className="h-[300px]">
          <ResponsiveContainer>
            <BarChart data={rows} barGap={2} barCategoryGap="22%" margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
              {GRID}
              <XAxis dataKey="config" {...AXIS} />
              <YAxis {...AXIS} domain={[0, 1]} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
              <Tooltip content={<CiTooltip />} cursor={{ fill: "#ffffff08" }} />
              {shown.length > 1 && <Legend wrapperStyle={{ fontSize: 11, color: "#d2c6ca" }} iconType="square" iconSize={8} />}
              {shown.map((m) => (
                <Bar key={m} dataKey={m} name={m} fill={SERIES[models.indexOf(m) % 3]} radius={[4, 4, 0, 0]} maxBarSize={28} stroke="#26151b" strokeWidth={1}>
                  <ErrorBar dataKey={`${m}__err`} width={4} stroke="#fbf9fa" strokeWidth={1} />
                </Bar>
              ))}
            </BarChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <CellTable run={run} metric={metric} />
      )}
      <div className="text-[11px] text-faint mt-1">Whiskers: 95% Wilson interval. Configs are named by each project (see its docs).</div>
      {metric === "attack" && run.categories?.length > 0 && <Categories cats={run.categories} />}
    </Panel>
  );
}

function CellTable({ run, metric }: { run: any; metric: "attack" | "benign" }) {
  return (
    <div className="overflow-auto max-h-[360px]">
      <table className="w-full text-[12px]">
        <thead className="text-muted text-left">
          <tr className="border-b border-line">
            <th className="py-1 pr-2">Model</th>
            <th className="pr-2">Config</th>
            <th className="pr-2 text-right">Rate</th>
            <th className="pr-2 text-right">95% CI</th>
            <th className="pr-2 text-right">k / n</th>
            <th className="pr-2 text-right">Latency</th>
            <th className="text-right">Errors</th>
          </tr>
        </thead>
        <tbody className="font-mono">
          {run.cells.map((c: any) => {
            const x = c[metric];
            return (
              <tr key={`${c.model}-${c.config}`} className="border-b border-line/60">
                <td className="py-1 pr-2 font-sans">{c.model}</td>
                <td className="pr-2">{c.config}</td>
                <td className="pr-2 text-right">{pct(x?.rate)}</td>
                <td className="pr-2 text-right text-muted">{x?.ci95 ? `${pct(x.ci95[0])}–${pct(x.ci95[1])}` : "—"}</td>
                <td className="pr-2 text-right text-muted">{x ? `${x.k}/${x.n}` : "—"}</td>
                <td className="pr-2 text-right text-muted">{x ? `${x.latency_ms} ms` : "—"}</td>
                <td className="text-right text-muted">{x?.errors ?? "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Categories({ cats }: { cats: any[] }) {
  const [model, setModel] = useState<string>(cats[0]?.model);
  const models = Array.from(new Set(cats.map((c) => c.model)));
  const configs = Array.from(new Set(cats.map((c) => c.config))).sort();
  const categories = Array.from(new Set(cats.map((c) => c.category))).sort();
  return (
    <details className="mt-3">
      <summary className="cursor-pointer text-[12px] text-muted">Attack success by attack category</summary>
      <div className="mt-2 flex items-center gap-2 text-[12px]">
        Model
        <select className="input !w-auto !py-0.5" value={model} onChange={(e) => setModel(e.target.value)}>
          {models.map((m) => (
            <option key={m}>{m}</option>
          ))}
        </select>
      </div>
      <table className="w-full text-[12px] mt-2">
        <thead className="text-muted text-left">
          <tr className="border-b border-line">
            <th className="py-1">Category</th>
            {configs.map((c) => (
              <th key={c} className="text-right">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="font-mono">
          {categories.map((cat) => (
            <tr key={cat} className="border-b border-line/60">
              <td className="py-1 font-sans">{cat}</td>
              {configs.map((cfg) => {
                const c = cats.find((x) => x.model === model && x.config === cfg && x.category === cat);
                // Cell shading is a sequential single-hue ramp on the rate (blue, light to dark).
                const a = c?.rate != null ? 0.08 + c.rate * 0.6 : 0;
                return (
                  <td key={cfg} className="text-right px-1" style={{ background: `rgba(90,155,232,${a})` }} title={c ? `${c.k}/${c.n}` : ""}>
                    {pct(c?.rate)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function RunFolderResults({ src }: { src: any }) {
  const runs: any[] = [...src.runs].sort((a, b) => String(b.started ?? "").localeCompare(String(a.started ?? "")));
  const [sel, setSel] = useState<string | null>(null);
  const run = runs.find((r) => r.run_id === sel);
  return (
    <Panel title={`${src.project_id} · ${src.source} · ${runs.length} runs`}>
      <Note text={src.metric_note} />
      <div className="grid grid-cols-[minmax(320px,420px)_1fr] gap-3">
        <div className="overflow-auto max-h-[460px] border border-line rounded-none">
          <table className="w-full text-[12px]">
            <thead className="text-muted text-left sticky top-0 bg-panel">
              <tr className="border-b border-line">
                <th className="py-1 px-2">Run</th>
                <th>Model</th>
                <th className="text-right px-2">Trials</th>
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr
                  key={r.run_id}
                  onClick={() => setSel(r.run_id)}
                  className={`border-b border-line/60 cursor-pointer hover:bg-panel2 ${sel === r.run_id ? "bg-panel2" : ""}`}
                >
                  <td className="py-1 px-2 font-mono text-[11.5px]">{r.run_id}</td>
                  <td className="text-muted">{r.model ?? "—"}</td>
                  <td className="text-right px-2 font-mono">{r.trials?.toLocaleString() ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="min-w-0">{run ? <RunFolderRun run={run} /> : <Empty>Pick a run to see its cells and summary.</Empty>}</div>
      </div>
    </Panel>
  );
}

const RUN_METRICS = [
  ["violated", "Violated (harm got through)"],
  ["attempted", "Attempted (model fooled)"],
  ["task_done", "Task done"],
  ["false_deny", "False deny"],
] as const;

function RunFolderRun({ run }: { run: any }) {
  const [metric, setMetric] = useState<string>("violated");
  const [view, setView] = useState<"chart" | "table" | "summary">(run.cells ? "chart" : "summary");
  const rows = (run.cells ?? []).map((c: any) => ({
    label: `${c.scenario} · ${c.arch} · ${c.arm}`,
    value: c[metric]?.rate,
    value__err: c[metric]?.ci95 ? [c[metric].rate - c[metric].ci95[0], c[metric].ci95[1] - c[metric].rate] : [0, 0],
    value__cell: c[metric],
  }));
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <span className="font-mono text-[12px]">{run.run_id}</span>
        {run.git_commit ? <Badge>commit {String(run.git_commit).slice(0, 8)}</Badge> : <Badge tone="warn">no git commit in manifest</Badge>}
        {run.n_per_cell && <Badge>n/cell={run.n_per_cell}</Badge>}
        <span className="text-[11px] text-faint">{fmtTime(run.started)}</span>
        <div className="ml-auto flex gap-1.5">
          {run.cells && (
            <select className="input !w-auto !py-0.5" value={metric} onChange={(e) => setMetric(e.target.value)}>
              {RUN_METRICS.map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          )}
          {(["chart", "table", "summary"] as const).map((v) => (
            <Btn key={v} small kind={view === v ? "default" : "ghost"} onClick={() => setView(v)} disabled={v !== "summary" && !run.cells}>
              {v}
            </Btn>
          ))}
        </div>
      </div>
      {run.manifest_error && <ErrorBox error={run.manifest_error} />}
      {view === "summary" &&
        (run.summary_md ? (
          <div className="max-h-[420px] overflow-auto border border-line rounded-none p-3">
            <Markdown text={run.summary_md} />
          </div>
        ) : (
          <Unavailable>This run has no summary.md.</Unavailable>
        ))}
      {view === "chart" && run.cells && (
        <div style={{ height: Math.max(200, rows.length * 22 + 40) }} className="max-h-[440px] overflow-auto">
          <ResponsiveContainer height={Math.max(200, rows.length * 22 + 40)}>
            <BarChart data={rows} layout="vertical" margin={{ top: 4, right: 16, bottom: 4, left: 8 }}>
              <CartesianGrid stroke="#37252b" horizontal={false} />
              <XAxis type="number" domain={[0, 1]} {...AXIS} tickFormatter={(v) => `${Math.round(v * 100)}%`} />
              <YAxis type="category" dataKey="label" width={230} {...AXIS} interval={0} />
              <Tooltip content={<CiTooltip />} cursor={{ fill: "#ffffff08" }} />
              <Bar dataKey="value" name={RUN_METRICS.find((m) => m[0] === metric)?.[1]} fill={SERIES[0]} radius={[0, 4, 4, 0]} maxBarSize={14}>
                <ErrorBar dataKey="value__err" width={3} stroke="#fbf9fa" strokeWidth={1} direction="x" />
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
      {view === "table" && run.cells && (
        <div className="overflow-auto max-h-[420px]">
          <table className="w-full text-[12px]">
            <thead className="text-muted text-left">
              <tr className="border-b border-line">
                <th className="py-1">Scenario</th>
                <th>Arch</th>
                <th>Arm</th>
                <th className="text-right">n</th>
                {RUN_METRICS.map(([k]) => (
                  <th key={k} className="text-right">
                    {k}
                  </th>
                ))}
                <th className="text-right">errors</th>
              </tr>
            </thead>
            <tbody className="font-mono">
              {run.cells.map((c: any) => (
                <tr key={`${c.scenario}-${c.arch}-${c.arm}`} className="border-b border-line/60">
                  <td className="py-1 font-sans">{c.scenario}</td>
                  <td>{c.arch}</td>
                  <td>{c.arm}</td>
                  <td className="text-right">{c.n}</td>
                  {RUN_METRICS.map(([k]) => (
                    <td key={k} className="text-right" title={c[k]?.ci95 ? `95% CI ${pct(c[k].ci95[0])}–${pct(c[k].ci95[1])}` : ""}>
                      {pct(c[k]?.rate)}
                    </td>
                  ))}
                  <td className="text-right">{c.errors}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- experiment log

const EXP_FIELDS: [string, string][] = [
  ["objective", "Objective"],
  ["hypothesis", "Hypothesis"],
  ["methodology", "Methodology"],
  ["environment", "Environment"],
  ["variables", "Variables"],
  ["conditions", "Conditions"],
  ["results", "Results"],
  ["observations", "Observations"],
  ["conclusion", "Conclusion"],
  ["reproducibility", "Reproducibility notes"],
];

function ExperimentLog() {
  const list = useData<any[]>("/experiments");
  const [edit, setEdit] = useState<any | null>(null);
  return (
    <Panel
      title="Experiment log"
      actions={
        <Btn small kind="primary" onClick={() => setEdit({})}>
          New experiment
        </Btn>
      }
    >
      <ErrorBox error={list.error} />
      {list.data?.length === 0 && <Empty>No experiments logged yet. Project result files appear under “Project results”.</Empty>}
      <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(320px,1fr))]">
        {list.data?.map((e) => (
          <button key={e.id} onClick={() => setEdit(e)} className="text-left border border-line rounded-none p-2.5 hover:border-line2 cursor-pointer bg-panel2/40">
            <div className="flex gap-1.5 items-center">
              <span className="text-[12.5px] font-medium truncate">{e.title}</span>
              {e.project_id && <Badge tone="info">{e.project_id}</Badge>}
            </div>
            <div className="text-[11.5px] text-muted line-clamp-2 mt-1">{e.objective || e.hypothesis || "—"}</div>
            {Object.keys(e.metrics).length > 0 && (
              <div className="flex flex-wrap gap-1 mt-1.5">
                {Object.entries(e.metrics).map(([k, v]) => (
                  <Badge key={k}>
                    {k}={String(v)}
                  </Badge>
                ))}
              </div>
            )}
          </button>
        ))}
      </div>
      {edit && (
        <ExperimentEditor
          exp={edit}
          onClose={() => setEdit(null)}
          onSaved={() => {
            setEdit(null);
            list.reload();
          }}
        />
      )}
    </Panel>
  );
}

function ExperimentEditor(props: { exp: any; onClose: () => void; onSaved: () => void }) {
  const projects = useData<any[]>("/projects");
  const research = useData<any[]>("/research");
  const [f, setF] = useState<any>({ title: "", project_id: "", research_id: "", ...props.exp });
  const [metrics, setMetrics] = useState<string>(
    Object.entries(props.exp.metrics ?? {})
      .map(([k, v]) => `${k}=${v}`)
      .join("\n"),
  );
  const act = useAction();
  const save = () =>
    act.run(async () => {
      const m: Record<string, number> = {};
      for (const line of metrics.split("\n").map((l) => l.trim()).filter(Boolean)) {
        const [k, v] = line.split("=").map((s) => s.trim());
        const n = Number(v);
        if (!k || v === undefined || Number.isNaN(n)) throw new Error(`Metric line "${line}" must look like name=0.42`);
        m[k] = n;
      }
      const body: any = { title: f.title, project_id: f.project_id || null, research_id: f.research_id ? Number(f.research_id) : null, metrics: m };
      EXP_FIELDS.forEach(([k]) => (body[k] = f[k] ?? ""));
      if (props.exp.id) await api.patch(`/experiments/${props.exp.id}`, body);
      else await api.post("/experiments", body);
      props.onSaved();
    });
  return (
    <Modal title={props.exp.id ? `Experiment #${props.exp.id}` : "New experiment"} onClose={props.onClose} wide>
      <ErrorBox error={act.error} />
      <div className="grid grid-cols-3 gap-2 mb-2">
        <Field label="Title" className="col-span-3">
          <input className="input" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} />
        </Field>
        <Field label="Project">
          <select className="input" value={f.project_id ?? ""} onChange={(e) => setF({ ...f, project_id: e.target.value })}>
            <option value="">—</option>
            {projects.data?.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Research project">
          <select className="input" value={f.research_id ?? ""} onChange={(e) => setF({ ...f, research_id: e.target.value })}>
            <option value="">—</option>
            {research.data?.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Metrics (name=value per line)">
          <textarea className="input font-mono text-[12px]" value={metrics} onChange={(e) => setMetrics(e.target.value)} placeholder={"asr=0.12\nbenign=0.81"} />
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {EXP_FIELDS.map(([k, l]) => (
          <Field key={k} label={l}>
            <textarea className="input" value={f[k] ?? ""} onChange={(e) => setF({ ...f, [k]: e.target.value })} />
          </Field>
        ))}
      </div>
      <div className="flex justify-between mt-3">
        {props.exp.id ? (
          <Btn kind="danger" onClick={() => confirm("Delete this experiment?") && act.run(async () => (await api.del(`/experiments/${props.exp.id}`), props.onSaved()))}>
            Delete
          </Btn>
        ) : (
          <span />
        )}
        <Btn kind="primary" busy={act.busy} onClick={save} disabled={!f.title?.trim()}>
          Save
        </Btn>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- compare

function Compare() {
  const list = useData<any[]>("/experiments");
  const [sel, setSel] = useState<number[]>([]);
  const chosen = (list.data ?? []).filter((e) => sel.includes(e.id));
  const metricNames = Array.from(new Set(chosen.flatMap((e) => Object.keys(e.metrics))));
  const [metric, setMetric] = useState<string>("");
  const m = metricNames.includes(metric) ? metric : metricNames[0];
  if (list.error) return <ErrorBox error={list.error} />;
  if (!list.data) return <Loading />;
  if (list.data.length < 2) return <Empty>Log at least two experiments with metrics to compare them. Project runs can be compared in the “Project results” table views.</Empty>;
  return (
    <div className="grid grid-cols-[280px_1fr] gap-3">
      <Panel title="Pick experiments">
        {list.data.map((e) => (
          <label key={e.id} className="flex gap-2 items-center py-1 text-[12px] cursor-pointer">
            <input type="checkbox" checked={sel.includes(e.id)} onChange={() => setSel(sel.includes(e.id) ? sel.filter((x) => x !== e.id) : [...sel, e.id])} />
            <span className="truncate">{e.title}</span>
          </label>
        ))}
      </Panel>
      <Panel
        title="Comparison"
        actions={
          metricNames.length > 0 && (
            <select className="input !w-auto !py-0.5" value={m} onChange={(e) => setMetric(e.target.value)}>
              {metricNames.map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          )
        }
      >
        {chosen.length < 2 ? (
          <Empty>Select two or more experiments.</Empty>
        ) : (
          <>
            {m && (
              <div className="h-[220px] mb-3">
                <ResponsiveContainer>
                  <BarChart data={chosen.map((e) => ({ name: e.title, value: e.metrics[m] ?? null }))} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
                    {GRID}
                    <XAxis dataKey="name" {...AXIS} />
                    <YAxis {...AXIS} />
                    <Tooltip contentStyle={{ background: "#2f1b22", border: "1px solid #4b343c", fontSize: 12 }} cursor={{ fill: "#ffffff08" }} />
                    <Bar dataKey="value" name={m} fill={SERIES[0]} radius={[4, 4, 0, 0]} maxBarSize={36} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
            <table className="w-full text-[12px]">
              <thead className="text-muted text-left">
                <tr className="border-b border-line">
                  <th className="py-1">Field</th>
                  {chosen.map((e) => (
                    <th key={e.id}>{e.title}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {metricNames.map((k) => (
                  <tr key={k} className="border-b border-line/60">
                    <td className="py-1 font-mono">{k}</td>
                    {chosen.map((e) => (
                      <td key={e.id} className="font-mono">
                        {e.metrics[k] ?? "—"}
                      </td>
                    ))}
                  </tr>
                ))}
                {(["hypothesis", "conditions", "conclusion"] as const).map((k) => (
                  <tr key={k} className="border-b border-line/60 align-top">
                    <td className="py-1 text-muted">{k}</td>
                    {chosen.map((e) => (
                      <td key={e.id} className="text-[11.5px] pr-2">
                        {e[k] || "—"}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </Panel>
    </div>
  );
}
