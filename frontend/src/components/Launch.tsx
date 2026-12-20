import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Btn, ErrorBox, useAction } from "../ui";

/**
 * One-click launch for a project: its registered containers first, then its app processes.
 * The backend decides what that means from projects.yaml; the browser only sends the project id.
 */

type Step = { target: string; ok: boolean; detail: string; web_url?: string };

function services(rt: any) {
  const containers = (rt?.compose?.services ?? []).map((s: any) => ({
    key: `c:${s.service}`,
    label: s.service,
    kind: "container",
    up: s.state === "running",
    warn: s.health === "unhealthy",
  }));
  const procs = (rt?.processes ?? []).map((p: any) => ({
    key: `p:${p.id}`,
    label: p.label,
    kind: "app",
    up: p.state !== "stopped",
    warn: p.state !== "stopped" && p.healthy === false,
    starting: p.state !== "stopped" && !p.listening,
    web_url: p.web_url,
    managed: p.managed,
  }));
  return { containers, procs, all: [...containers, ...procs] };
}

export function LaunchBar({ p, reload, compact = false }: { p: any; reload: () => void; compact?: boolean }) {
  const act = useAction();
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [watching, setWatching] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const rt = p.runtime;
  const { procs, all } = services(rt);
  const nothing = all.length === 0;
  const anyUp = all.some((s: any) => s.up);
  const allUp = all.length > 0 && all.every((s: any) => s.up && !s.starting);
  const canStop = procs.some((s: any) => s.managed) || (rt?.compose?.services ?? []).some((s: any) => s.state === "running");

  // After a launch, refresh every 2 s until every service answers, for at most a minute.
  useEffect(() => {
    if (!watching) return;
    const started = Date.now();
    timer.current = window.setInterval(() => {
      reload();
      if (Date.now() - started > 60000) setWatching(false);
    }, 2000);
    return () => {
      window.clearInterval(timer.current);
    };
  }, [watching]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (watching && allUp) setWatching(false);
  }, [watching, allUp]);

  const launch = async () => {
    setSteps(null);
    const r = await act.run(() => api.post(`/projects/${p.id}/launch`, {}));
    if (r) {
      setSteps(r.steps);
      setWatching(true);
    }
    reload();
  };
  const stop = async () => {
    setSteps(null);
    const r = await act.run(() => api.post(`/projects/${p.id}/shutdown`, {}));
    if (r) setSteps(r.steps);
    setTimeout(reload, 800);
  };

  if (nothing) return compact ? null : <p className="text-faint text-[12px]">Nothing to launch is registered for this project in projects.yaml.</p>;

  const docker = rt?.compose?.configured && rt.compose.available === false;
  const openable = procs.filter((s: any) => s.web_url && s.up && !s.starting);
  return (
    <div className="launch">
      <div className="flex flex-wrap items-center gap-2">
        {allUp ? (
          <Btn busy={act.busy} disabled={!canStop} onClick={stop} title="Stop the apps the dashboard started, then the containers">
            ■ Stop all
          </Btn>
        ) : (
          <Btn kind="primary" busy={act.busy || watching} disabled={docker} onClick={launch} title={docker ? "Docker is not running" : "Start containers, then the apps"}>
            {watching ? "Starting…" : anyUp ? "▶ Launch the rest" : "▶ Launch"}
          </Btn>
        )}
        {anyUp && !allUp && canStop && (
          <Btn kind="ghost" busy={act.busy} onClick={stop}>
            Stop all
          </Btn>
        )}
        {openable.map((s: any) => (
          <a key={s.key} href={s.web_url} target="_blank" rel="noreferrer">
            <Btn>Open {s.label} ↗</Btn>
          </a>
        ))}
      </div>
      <ul className="launch-chain mt-3" aria-label="Services">
        {all.map((s: any, i: number) => (
          <li key={s.key} data-up={s.up && !s.starting} data-starting={!!(s.starting || (watching && !s.up))} data-warn={s.warn}>
            {i > 0 && <span className="launch-link" aria-hidden />}
            <span className="launch-dot" aria-hidden />
            <span className="launch-name">{s.label}</span>
            <span className="launch-kind">{s.kind}</span>
            <span className="sr-only">{s.up ? (s.starting ? "starting" : "running") : "stopped"}</span>
          </li>
        ))}
      </ul>
      {docker && <p className="text-[12px] text-serious mt-2">Docker is not running, so the containers can't start. Open Docker Desktop first.</p>}
      <ErrorBox error={act.error} />
      {steps && steps.some((s) => !s.ok) && (
        <ul className="mt-2 text-[12px] space-y-0.5">
          {steps.filter((s) => !s.ok).map((s) => (
            <li key={s.target} className="text-serious">
              {s.target}: {s.detail}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
