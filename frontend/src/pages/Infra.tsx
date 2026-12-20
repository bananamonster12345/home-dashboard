import { useState } from "react";
import { api } from "../api";
import { Badge, Btn, Empty, ErrorBox, Loading, PageHeader, Panel, Stat, Status, Unavailable, ago, fmtTime, useAction, useData } from "../ui";

export default function Infra() {
  const d = useData<any>("/infra");
  const [claude, setClaude] = useState<any>(null);
  const act = useAction();
  if (d.error) return <ErrorBox error={d.error} />;
  if (!d.data) return <Loading />;
  const { docker, repos, platform } = d.data;
  const items: any[] = docker.containers?.items ?? [];
  const running = items.filter((c) => c.state === "running").length;

  return (
    <div className="fade">
      <PageHeader
        title="System & Infrastructure"
        sub="Live readings from the Docker CLI, git and this backend. Nothing here is estimated."
        actions={
          <Btn onClick={d.reload} busy={d.loading}>
            Refresh
          </Btn>
        }
      />
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 mb-3">
        <Stat
          label="Docker engine"
          value={docker.available ? (docker.server ? "up" : "no daemon") : "down"}
          tone={docker.available && docker.server ? "good" : "crit"}
          hint={docker.available ? `client ${docker.client ?? "?"} · server ${docker.server ?? "not reachable"}` : docker.error}
        />
        <Stat label="Containers running" value={docker.containers?.available ? `${running}/${items.length}` : "—"} hint={docker.containers?.available ? "all containers on this host" : "unavailable"} />
        <Stat label="Database" value={platform.database.ok ? "ok" : "error"} tone={platform.database.ok ? "good" : "crit"} hint="SQLite (WAL)" />
        <Stat label="Claude API" value={platform.claude.configured ? "configured" : "not set"} tone={platform.claude.configured ? "info" : "warn"} hint={platform.claude.model} />
        <Stat label="Last activity" value={<span className="text-[16px]">{ago(platform.last_activity)}</span>} hint={fmtTime(platform.last_activity)} />
      </div>

      <Panel title="Containers" className="mb-3" pad={false}>
        {!docker.containers?.available ? (
          <div className="p-3">
            <Unavailable>Container list unavailable: {docker.containers?.error ?? docker.error}</Unavailable>
          </div>
        ) : items.length === 0 ? (
          <Empty>No containers on this host.</Empty>
        ) : (
          <div className="overflow-auto">
            <table className="w-full text-[12px]">
              <thead className="text-muted text-left">
                <tr className="border-b border-line">
                  <th className="py-1.5 px-3">Container</th>
                  <th>Project</th>
                  <th>State</th>
                  <th>Image</th>
                  <th>Ports</th>
                  <th className="text-right">CPU</th>
                  <th className="text-right px-3">Memory</th>
                </tr>
              </thead>
              <tbody>
                {items.map((c) => (
                  <tr key={c.id} className="border-b border-line/60">
                    <td className="py-1.5 px-3">
                      <div className="font-mono">{c.name}</div>
                      {c.compose_service && <div className="text-[10.5px] text-faint">compose: {c.compose_project}/{c.compose_service}</div>}
                    </td>
                    <td>{c.project_id ? <Badge tone="info">{c.project_id}</Badge> : <span className="text-faint">—</span>}</td>
                    <td>
                      <Status tone={c.state === "running" ? "good" : c.state === "exited" ? "muted" : "warn"} label={c.status} />
                    </td>
                    <td className="font-mono text-[11px] text-muted max-w-[260px] truncate" title={c.image}>
                      {c.image}
                    </td>
                    <td className="font-mono text-[11px] text-muted max-w-[220px] truncate" title={c.ports}>
                      {c.ports || "—"}
                    </td>
                    <td className="text-right font-mono">{c.cpu ?? "—"}</td>
                    <td className="text-right font-mono px-3">{c.mem ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      <div className="grid lg:grid-cols-[1fr_380px] gap-3">
        <Panel title="Repositories" pad={false}>
          <table className="w-full text-[12px]">
            <thead className="text-muted text-left">
              <tr className="border-b border-line">
                <th className="py-1.5 px-3">Project</th>
                <th>Branch</th>
                <th>Last commit</th>
                <th className="text-right">Uncommitted</th>
                <th className="text-right px-3">Ahead / behind</th>
              </tr>
            </thead>
            <tbody>
              {repos.map((r: any) => {
                const g = r.git;
                return (
                  <tr key={r.project_id} className="border-b border-line/60 align-top">
                    <td className="py-1.5 px-3">
                      <div>{r.project_id}</div>
                      <div className="text-[10.5px] text-faint font-mono break-all">{r.path}</div>
                      {!r.exists && <Status tone="crit" label="folder missing" />}
                    </td>
                    {!g.available ? (
                      <td colSpan={4}>
                        <Unavailable>{g.error}</Unavailable>
                      </td>
                    ) : (
                      <>
                        <td className="font-mono">{g.branch}</td>
                        <td>
                          <div className="truncate max-w-[300px]">{g.last_commit?.subject ?? "—"}</div>
                          <div className="text-[10.5px] text-faint">
                            {g.last_commit?.short} · {ago(g.last_commit?.date)} · {g.commit_count} commits
                          </div>
                        </td>
                        <td className="text-right">
                          <div className="font-mono">{g.content_changed_files?.length ?? 0} files</div>
                          {g.line_ending_only > 0 && <div className="text-[10.5px] text-faint">+{g.line_ending_only} line-ending only</div>}
                          {g.untracked_files?.length > 0 && <div className="text-[10.5px] text-faint">{g.untracked_files.length} untracked</div>}
                        </td>
                        <td className="text-right font-mono px-3">
                          {g.ahead ?? "—"} / {g.behind ?? "—"}
                        </td>
                      </>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Panel>

        <Panel title="Platform health">
          <ul className="space-y-2 text-[12px]">
            <li className="flex justify-between">
              Backend <Status tone="good" label={`up · Python ${platform.backend.python}`} />
            </li>
            <li className="flex justify-between">
              Database <Status tone={platform.database.ok ? "good" : "crit"} label={platform.database.ok ? "ok" : "error"} />
            </li>
            <li className="flex justify-between">
              Docker <Status tone={platform.docker.ok ? "good" : "crit"} label={platform.docker.ok ? "reachable" : "unreachable"} />
            </li>
            <li className="flex justify-between">
              Background worker <Status tone="muted" label="none" title={platform.worker.note} />
            </li>
            <li className="flex justify-between items-center">
              Claude API
              {claude ? (
                <Status tone={claude.ok ? "good" : "crit"} label={claude.ok ? `ok · ${claude.display_name ?? claude.model}` : claude.error} />
              ) : (
                <Btn small busy={act.busy} onClick={() => act.run(async () => setClaude(await api.get("/infra/claude")))}>
                  Test connection
                </Btn>
              )}
            </li>
          </ul>
          <ErrorBox error={act.error} />
          <div className="text-[11px] text-faint mt-3 break-all">DB: {platform.database.path}</div>
        </Panel>
      </div>
    </div>
  );
}
