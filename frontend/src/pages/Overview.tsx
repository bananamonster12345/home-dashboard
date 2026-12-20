import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { GenerateRecs, RecommendationList } from "../components/Recommendations";
import { Activity } from "../components/Activity";
import { pad2, reducedMotion } from "../nav";
import { Badge, Btn, ErrorBox, Loading, Panel, Status, Unavailable, ago, useData } from "../ui";

export function runtimeStatus(rt: any) {
  const procs = rt.processes ?? [];
  const svcs = rt.compose?.services ?? [];
  const up = procs.filter((p: any) => p.state !== "stopped").length + svcs.filter((s: any) => s.state === "running").length;
  const total = procs.length + svcs.length;
  if (rt.compose?.configured && rt.compose?.available === false && !procs.length)
    return <Status tone="muted" label="Docker unavailable" title={rt.compose.error} />;
  if (!total) return <Unavailable>nothing registered</Unavailable>;
  if (up === 0) return <Status tone="muted" label={`stopped (0/${total})`} />;
  if (up < total) return <Status tone="warn" label={`partial (${up}/${total})`} />;
  return <Status tone="good" label={`running (${up}/${total})`} />;
}

/** Counts up to `value` once, from 0. Real numbers only; it just arrives with a little drama. */
export function CountUp({ value, ms = 900 }: { value: number; ms?: number }) {
  const [n, setN] = useState(reducedMotion() ? value : 0);
  useEffect(() => {
    if (reducedMotion()) {
      setN(value);
      return;
    }
    let raf = 0;
    const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / ms);
      setN(Math.round(value * (1 - Math.pow(1 - k, 3))));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [value, ms]);
  return <>{n}</>;
}

function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "Burning the midnight oil";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

const PLAN_Q =
  "What should I work on today? Look at every project's current state, open and blocked tasks, recent changes and upcoming milestones, then give me a prioritised plan for today with the reason for each item.";

export default function Overview() {
  const { data, error, reload } = useData<any>("/overview");
  const nav = useNavigate();
  const briefing = useRef<HTMLDivElement>(null);
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const s = data.stats;
  const running = s.running;
  return (
    <div>
      {/* ---------------------------------------------------------- opening */}
      <section className="pt-6 pb-10 grid lg:grid-cols-[1fr_auto] gap-8 items-end">
        <div>
          <div className="text-[12px] uppercase tracking-[0.2em] text-gold mb-4">Home Dashboard</div>
          <h1 className="display text-[clamp(44px,5.2vw,76px)] leading-[0.98] max-w-[15ch]">
            {greeting()}. <span className="italic text-muted">{s.attention ? `${s.attention} thing${s.attention > 1 ? "s" : ""} want${s.attention > 1 ? "" : "s"} you.` : "All quiet."}</span>
          </h1>
          <p className="text-muted text-[16px] mt-5 max-w-[60ch]">
            {s.projects} projects on stage, {running} {running === 1 ? "service" : "services"} running, {s.open_tasks} open tasks. Swipe through the projects, or scroll down for the briefing.
          </p>
        </div>
        <div className="flex gap-2.5">
          <Btn onClick={reload}>Refresh</Btn>
          <Btn kind="primary" onClick={() => nav(`/assistant?mode=development_planner&q=${encodeURIComponent(PLAN_Q)}`)}>
            Plan my day →
          </Btn>
        </div>
      </section>

      <Ticker items={data.activity} />

      {/* ---------------------------------------------------------- stage */}
      <Stage projects={data.projects} />

      <div className="flex justify-center mt-8">
        <button
          className="flex flex-col items-center gap-1 text-muted hover:text-gold cursor-pointer text-[12px] uppercase tracking-[0.18em]"
          onClick={() => briefing.current?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" })}
        >
          Briefing
          <svg className="chevron-down" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </div>

      {/* ---------------------------------------------------------- briefing */}
      <section ref={briefing} className="pt-20 scroll-mt-20">
        <div className="flex items-baseline gap-4 mb-6">
          <span className="display italic text-[44px]">The briefing</span>
          <span className="text-faint text-[13px]">updated {new Date(data.generated_at).toLocaleTimeString()}</span>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 border-y border-line">
          {[
            ["Projects", s.projects, undefined, ""],
            ["Running", s.running, s.running ? "text-good" : "text-faint", "processes + containers"],
            ["Need attention", s.attention, s.attention ? "text-warn" : "text-good", ""],
            ["Open tasks", s.open_tasks, undefined, `${s.in_progress_tasks} in progress`],
            ["Blocked", s.blocked_tasks, s.blocked_tasks ? "text-serious" : "text-faint", ""],
            ["Research active", s.research_active, undefined, ""],
          ].map(([label, v, cls, hint], i) => (
            <div key={label as string} className={`px-5 py-6 ${i ? "border-l border-line" : ""}`}>
              <div className="text-[11px] uppercase tracking-[0.14em] text-muted">{label}</div>
              <div className={`display text-[64px] leading-none mt-3 ${cls ?? ""}`}>
                <CountUp value={v as number} />
              </div>
              {hint && <div className="text-faint text-[12px] mt-2">{hint}</div>}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-[3fr_2fr] gap-5 mt-10">
          <Panel
            title={
              <>
                Recommendations <Badge>{data.recommendations.length}</Badge>
              </>
            }
            actions={data.projects.map((p: any) => (
              <GenerateRecs key={p.id} projectId={p.id} onDone={reload} label={`Analyse ${p.name}`} />
            ))}
          >
            <RecommendationList recs={data.recommendations} onChange={reload} showProject />
          </Panel>
          <Panel title="Activity">
            <Activity items={data.activity} />
          </Panel>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------- live ticker

function Ticker({ items }: { items: any[] }) {
  if (!items?.length) return null;
  const row = items.slice(0, 14);
  return (
    <div className="ticker mb-10" aria-label="Recent activity">
      <div className="ticker-track">
        {[0, 1].map((copy) => (
          <div key={copy} className="flex gap-12" aria-hidden={copy === 1}>
            {row.map((a, i) => (
              <span key={`${copy}-${i}`} className="whitespace-nowrap text-[13px] text-muted">
                <span className="text-gold">✦</span> <span className="text-ink">{a.title ?? a.summary ?? a.kind}</span>
                {a.project_id && <span className="text-faint"> · {a.project_id}</span>}
                <span className="text-faint"> · {ago(a.ts)}</span>
              </span>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- project stage

function Stage({ projects }: { projects: any[] }) {
  const [i, setI] = useState(0);
  const nav = useNavigate();
  const drag = useRef<{ x: number; dx: number } | null>(null);
  const [dx, setDx] = useState(0);
  const n = projects.length;
  const go = (k: number) => setI(Math.max(0, Math.min(n - 1, k)));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === "ArrowRight") setI((k) => Math.min(n - 1, k + 1));
      if (e.key === "ArrowLeft") setI((k) => Math.max(0, k - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [n]);

  if (!n) return <Unavailable>No projects registered yet.</Unavailable>;
  const p = projects[i];
  return (
    <section className="stage" aria-roledescription="carousel" aria-label="Projects">
      <div className="flex items-end justify-between mb-5">
        <div className="flex items-baseline gap-3">
          <span className="display text-[40px] leading-none">{pad2(i + 1)}</span>
          <span className="text-faint font-mono text-[13px]">/ {pad2(n)}</span>
        </div>
        <div className="flex gap-2">
          <button className="stage-arrow" onClick={() => go(i - 1)} disabled={i === 0} aria-label="Previous project">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M15 6l-6 6 6 6" />
            </svg>
          </button>
          <button className="stage-arrow" onClick={() => go(i + 1)} disabled={i === n - 1} aria-label="Next project">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6">
              <path d="M9 6l6 6-6 6" />
            </svg>
          </button>
        </div>
      </div>
      <div
        className="overflow-hidden -mx-6 px-6"
        onPointerDown={(e) => {
          drag.current = { x: e.clientX, dx: 0 };
        }}
        onPointerMove={(e) => {
          if (!drag.current) return;
          drag.current.dx = e.clientX - drag.current.x;
          if (Math.abs(drag.current.dx) > 6) setDx(drag.current.dx);
        }}
        onPointerUp={() => {
          const d = drag.current?.dx ?? 0;
          drag.current = null;
          setDx(0);
          if (d < -70) go(i + 1);
          else if (d > 70) go(i - 1);
        }}
        onPointerLeave={() => {
          drag.current = null;
          setDx(0);
        }}
      >
        <div className="stage-track" style={{ transform: `translateX(calc(${-i} * (min(86%, 1180px) + 24px) + ${dx}px))`, transition: dx ? "none" : undefined }}>
          {projects.map((proj, k) => (
            <ProjectCard key={proj.id} p={proj} index={k} active={k === i} onActivate={() => go(k)} onOpen={() => nav(`/projects/${proj.id}`)} />
          ))}
        </div>
      </div>
      <div className="flex gap-6 mt-6 flex-wrap" role="tablist" aria-label="Choose a project">
        {projects.map((proj, k) => (
          <button
            key={proj.id}
            role="tab"
            aria-selected={k === i}
            onClick={() => go(k)}
            className={`text-left cursor-pointer border-t-2 pt-2 min-w-[160px] transition-colors ${k === i ? "border-gold text-ink" : "border-line2 text-faint hover:text-muted"}`}
          >
            <div className="font-mono text-[11px]">{pad2(k + 1)}</div>
            <div className="display text-[20px]">{proj.name}</div>
          </button>
        ))}
      </div>
      <span className="sr-only" aria-live="polite">
        Showing {p.name}, {i + 1} of {n}
      </span>
    </section>
  );
}

function ProjectCard(props: { p: any; index: number; active: boolean; onActivate: () => void; onOpen: () => void }) {
  const { p } = props;
  const nav = useNavigate();
  const phases = p.roadmap ? Array.from({ length: p.roadmap.total }, (_, k) => k < p.roadmap.done) : [];
  const open = p.tasks.backlog + p.tasks.in_progress + p.tasks.blocked;
  return (
    <article
      className="stage-card"
      data-active={props.active}
      aria-hidden={!props.active}
      onClick={props.active ? undefined : props.onActivate}
    >
      <div className="relative z-[1] h-full p-10 grid grid-cols-1 lg:grid-cols-[1.2fr_1fr] gap-10">
        <div className="flex flex-col">
          <div className="flex items-center gap-3 text-[12px] uppercase tracking-[0.16em] text-muted">
            <span>Project {pad2(props.index + 1)}</span>
            <span className="w-8 h-px bg-line2" />
            {runtimeStatus(p.runtime)}
          </div>
          <h2 className="display giant mt-5">{p.name}</h2>
          <p className="text-muted text-[15.5px] mt-5 max-w-[58ch] line-clamp-4">{p.description || <Unavailable>no description</Unavailable>}</p>
          <div className="flex flex-wrap gap-1.5 mt-5">
            {(p.stack ?? []).slice(0, 6).map((t: string) => (
              <span key={t} className="text-[11.5px] border border-line2 text-muted px-2 py-0.5">
                {t}
              </span>
            ))}
          </div>
          <div className="mt-auto pt-8 flex flex-wrap gap-2.5">
            <Btn kind="primary" onClick={props.onOpen} disabled={!props.active}>
              Enter workspace →
            </Btn>
            <Btn onClick={() => nav(`/assistant?project=${p.id}&q=${encodeURIComponent(`Where does ${p.name} stand, and what should I do next?`)}`)} disabled={!props.active}>
              Ask about it
            </Btn>
          </div>
        </div>

        <dl className="grid grid-cols-2 content-start gap-x-8 gap-y-7 border-l border-line pl-10">
          <Fact label="Version">
            <span className="display text-[34px]">{p.version.value ?? <Unavailable>n/a</Unavailable>}</span>
          </Fact>
          <Fact label="Open tasks">
            <span className="display text-[34px]">{open}</span>
            {p.tasks.blocked > 0 && <span className="text-serious text-[12px] ml-2">{p.tasks.blocked} blocked</span>}
          </Fact>
          <Fact label="Roadmap" wide>
            {p.roadmap ? (
              <>
                <div className="phase-bar" title={`counted from ${p.roadmap.source}`}>
                  {phases.map((d, k) => (
                    <i key={k} data-done={d} />
                  ))}
                </div>
                <div className="text-[12.5px] text-muted mt-2">
                  {p.roadmap.done} of {p.roadmap.total} phases done · <span className="font-mono text-faint">{p.roadmap.source}</span>
                </div>
              </>
            ) : (
              <Unavailable>no roadmap evidence</Unavailable>
            )}
          </Fact>
          <Fact label="Last commit" wide>
            {p.git.available ? (
              <>
                <div className="text-[14px] truncate" title={p.git.last_commit?.subject}>
                  {p.git.last_commit?.subject}
                </div>
                <div className="text-[12px] text-faint mt-1">
                  <span className="font-mono">{p.git.branch}</span> · {ago(p.git.last_commit?.date)} ·{" "}
                  {p.git.content_changed_files.length ? <span className="text-warn">{p.git.content_changed_files.length} uncommitted</span> : "clean"}
                </div>
              </>
            ) : (
              <Unavailable>{p.git.error}</Unavailable>
            )}
          </Fact>
          <Fact label="Attention" wide>
            {p.attention.length ? (
              p.attention.slice(0, 3).map((a: string) => (
                <div key={a}>
                  <Status tone="warn" label={a} />
                </div>
              ))
            ) : (
              <Status tone="good" label="nothing needs you" />
            )}
          </Fact>
        </dl>
      </div>
      <div className="absolute -right-6 -bottom-16 display outline-num text-[260px] leading-none select-none pointer-events-none" aria-hidden>
        {pad2(props.index + 1)}
      </div>
      {props.active && (
        <Link to={`/projects/${p.id}`} className="sr-only">
          Open {p.name}
        </Link>
      )}
    </article>
  );
}

function Fact(props: { label: string; children: ReactNode; wide?: boolean }) {
  return (
    <div className={props.wide ? "col-span-2" : ""}>
      <dt className="text-[11px] uppercase tracking-[0.14em] text-faint mb-2">{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}
