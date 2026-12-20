import { useState, type ReactNode } from "react";
import { api, qs } from "../api";
import { Badge, Btn, ErrorBox, Loading, PageHeader, Panel, Status, Tabs, fmtTime, useAction, useData } from "../ui";

export default function Settings() {
  const [tab, setTab] = useState<"general" | "registry" | "audit">("general");
  return (
    <div className="fade">
      <PageHeader title="Settings" sub="Configuration is read from .env and projects.yaml on the host. Edit those files and restart to change it." />
      <Tabs
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "general", label: "General" },
          { id: "registry", label: "Project registry" },
          { id: "audit", label: "Audit log" },
        ]}
      />
      {tab === "general" && <General />}
      {tab === "registry" && <Registry />}
      {tab === "audit" && <Audit />}
    </div>
  );
}

function Row({ k, v }: { k: string; v: ReactNode }) {
  return (
    <div className="grid grid-cols-[200px_1fr] gap-3 py-1.5 border-b border-line/60 text-[12px]">
      <div className="text-muted">{k}</div>
      <div className="font-mono break-all">{v}</div>
    </div>
  );
}

function General() {
  const s = useData<any>("/settings");
  const ws = useData<any>("/workspace");
  const vault = useData<any>("/vault");
  if (s.error) return <ErrorBox error={s.error} />;
  if (!s.data) return <Loading />;
  const d = s.data;
  return (
    <div className="grid lg:grid-cols-2 gap-3">
      <Panel title="Claude">
        <Row k="API key" v={d.anthropic_configured ? <Status tone="good" label="configured (server side only)" /> : <Status tone="warn" label="not set: AI features disabled" />} />
        <Row k="Model" v={d.model} />
        <Row k="Effort" v={d.effort} />
        <Row k="Web research" v={d.web_research ? "on (research and learning modes)" : "off"} />
        <Row k="Context budget" v={`${d.context_char_budget.toLocaleString()} characters per turn`} />
      </Panel>
      <Panel title="Server & security">
        <Row k="Bind" v={d.bind} />
        <Row k="Allowed hosts" v={d.allowed_hosts.join(", ")} />
        <Row k="Rate limits" v={`${d.rate_limits.per_min}/min general · ${d.rate_limits.ai_per_min}/min AI`} />
        <Row k="Data directory" v={d.data_dir} />
        <Row k="Registry" v={d.registry_path} />
      </Panel>
      <Panel title="Workspace">
        <Row k="Projects folder" v={ws.data?.root ?? "—"} />
        <Row k="Claude Code" v={ws.data ? (ws.data.claude_available ? "found" : "not found on PATH") : "—"} />
        <Row k="VS Code" v={ws.data ? (ws.data.vscode_available ? "found" : "not found on PATH") : "—"} />
        <Row k="Ollama" v={ws.data?.ollama_url ?? "—"} />
      </Panel>
      <Panel title="Obsidian vault">
        <Row k="Status" v={vault.data?.enabled ? <Status tone="good" label="linked" /> : <Status tone="muted" label="not configured" />} />
        <Row k="Path" v={vault.data?.path ?? "—"} />
        <Row k="New notes go to" v={vault.data?.inbox ?? "—"} />
      </Panel>
    </div>
  );
}

function Registry() {
  const s = useData<any>("/settings");
  if (s.error) return <ErrorBox error={s.error} />;
  if (!s.data) return <Loading />;
  return (
    <div className="space-y-3">
      <div className="text-[12px] text-muted">
        Only what is listed here can be started, stopped or read. Commands are fixed argument lists; there is no shell.
      </div>
      {s.data.registry.map((p: any) => (
        <Panel key={p.id} title={`${p.name} · ${p.id}`}>
          <Row k="Path" v={p.path} />
          {p.compose && <Row k="Compose" v={`${p.compose.file} · services: ${p.compose.services.join(", ")}`} />}
          {p.processes?.map((pr: any) => (
            <Row
              key={pr.id}
              k={`Process: ${pr.label}`}
              v={
                <>
                  {pr.argv.join(" ")}
                  {pr.port && <Badge tone="info">port {pr.port}</Badge>}
                </>
              }
            />
          ))}
          <Row k="Context include" v={p.context?.include?.join("  ")} />
          {p.context?.exclude?.length > 0 && <Row k="Context exclude" v={p.context.exclude.join("  ")} />}
        </Panel>
      ))}
    </div>
  );
}

function Audit() {
  const [actor, setActor] = useState("");
  const log = useData<any[]>(`/audit${qs({ actor, limit: 300 })}`, [actor]);
  const [verify, setVerify] = useState<any>(null);
  const act = useAction();
  return (
    <Panel
      title="Audit log"
      pad={false}
      actions={
        <>
          <select className="input !w-auto !py-0.5" value={actor} onChange={(e) => setActor(e.target.value)}>
            <option value="">All actors</option>
            <option value="user">user</option>
            <option value="claude">claude</option>
            <option value="system">system</option>
          </select>
          {verify && <Status tone={verify.ok ? "good" : "crit"} label={verify.ok ? `chain intact (${verify.rows} entries)` : `chain broken at #${verify.broken_at}`} />}
          <Btn small busy={act.busy} onClick={() => act.run(async () => setVerify(await api.get("/audit/verify")))}>
            Verify chain
          </Btn>
        </>
      }
    >
      <ErrorBox error={log.error || act.error} />
      <div className="overflow-auto max-h-[70vh]">
        <table className="w-full text-[12px]">
          <thead className="text-muted text-left sticky top-0 bg-panel">
            <tr className="border-b border-line">
              <th className="py-1.5 px-3">#</th>
              <th>Time</th>
              <th>Actor</th>
              <th>Action</th>
              <th>Target</th>
              <th>Decision</th>
              <th className="px-3">Detail</th>
            </tr>
          </thead>
          <tbody>
            {log.data?.map((e) => (
              <tr key={e.id} className="border-b border-line/60 align-top">
                <td className="py-1 px-3 font-mono text-faint">{e.id}</td>
                <td className="whitespace-nowrap text-muted">{fmtTime(e.ts)}</td>
                <td>
                  <Badge tone={e.actor === "claude" ? "warn" : "muted"}>{e.actor}</Badge>
                </td>
                <td className="font-mono">{e.action}</td>
                <td className="font-mono text-muted">{e.target}</td>
                <td>
                  <Status tone={["allowed", "confirmed"].includes(e.decision) ? "good" : ["denied", "error"].includes(e.decision) ? "crit" : "warn"} label={e.decision} />
                </td>
                <td className="px-3 font-mono text-[11px] text-faint max-w-[420px] break-all">{e.params !== "{}" ? e.params : ""}{e.result ? ` → ${e.result}` : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
