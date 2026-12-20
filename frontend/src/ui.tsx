import { useCallback, useEffect, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { useLocation } from "react-router-dom";
import { api, ApiError } from "./api";
import { NAV, navIndex, pad2 } from "./nav";

// ---------------------------------------------------------------- data hook

export function useData<T = any>(path: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const load = useCallback(async () => {
    if (!path) return;
    setLoading(true);
    try {
      setData(await api.get<T>(path));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, ...deps]);
  useEffect(() => {
    load();
  }, [load]);
  return { data, error, loading, reload: load, setData };
}

/** Runs an async action, exposing busy/error state, so every button reports failures. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run, setError };
}

// ---------------------------------------------------------------- layout

export function Panel(props: {
  title?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  pad?: boolean;
}) {
  return (
    <section className={`bg-panel border border-line raised flex flex-col min-w-0 ${props.className ?? ""}`}>
      {(props.title || props.actions) && (
        <header className="flex items-center justify-between gap-2 px-4 h-11 border-b border-line shrink-0">
          <h2 className="display text-[19px] text-ink truncate">{props.title}</h2>
          <div className="flex items-center gap-1.5">{props.actions}</div>
        </header>
      )}
      <div className={props.pad === false ? "min-h-0" : "p-4 min-h-0"}>{props.children}</div>
    </section>
  );
}

export function PageHeader(props: { title: string; sub?: ReactNode; actions?: ReactNode }) {
  const loc = useLocation();
  const i = navIndex(loc.pathname);
  return (
    <div className="relative flex flex-wrap items-end justify-between gap-6 mb-10 pt-6 pb-7 border-b border-line">
      <div className="absolute right-0 -top-6 display outline-num text-[200px] leading-none select-none pointer-events-none" aria-hidden>
        {pad2(i + 1)}
      </div>
      <div className="relative">
        <div className="text-[12px] uppercase tracking-[0.2em] text-gold mb-3">
          {pad2(i + 1)} · {NAV[i].short}
        </div>
        <h1 className="display text-[clamp(44px,5vw,68px)] leading-[0.98]">{props.title}</h1>
        {props.sub && <div className="text-muted text-[15px] mt-4 max-w-[70ch]">{props.sub}</div>}
      </div>
      <div className="page-actions relative flex flex-wrap items-center gap-2.5">{props.actions}</div>
    </div>
  );
}

export function Stat(props: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone }) {
  return (
    <div className="bg-panel border border-line raised px-4 pt-3 pb-3.5">
      <div className="text-[11px] uppercase tracking-[0.08em] text-muted">{props.label}</div>
      <div className={`display text-[38px] leading-none mt-2 ${props.tone ? toneText(props.tone) : "text-ink"}`}>{props.value}</div>
      {props.hint && <div className="text-[11.5px] text-faint mt-1.5">{props.hint}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- controls

export function Btn(props: {
  children: ReactNode;
  onClick?: () => void;
  kind?: "primary" | "default" | "danger" | "ghost";
  disabled?: boolean;
  busy?: boolean;
  title?: string;
  type?: "button" | "submit";
  small?: boolean;
}) {
  const k = props.kind ?? "default";
  const cls = {
    primary: "bg-gold text-gold-ink border-gold hover:bg-[#f6dea6]",
    default: "bg-transparent text-ink border-line2 hover:border-muted hover:bg-white/[0.03]",
    danger: "bg-transparent text-crit border-crit/60 hover:bg-crit/10",
    ghost: "bg-transparent text-muted border-transparent hover:text-ink",
  }[k];
  return (
    <button
      type={props.type ?? "button"}
      title={props.title}
      disabled={props.disabled || props.busy}
      onClick={props.onClick}
      className={`border rounded-none ${props.small ? "px-2.5 h-7 text-[12px]" : "px-3.5 h-9 text-[13px]"} font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer ${cls}`}
    >
      {props.busy && <span className="inline-block w-2.5 h-2.5 border-2 border-current border-r-transparent rounded-full animate-spin" />}
      {props.children}
    </button>
  );
}

export function Field(props: { label: string; children: ReactNode; className?: string }) {
  return (
    <label className={`block ${props.className ?? ""}`}>
      <span className="label">{props.label}</span>
      {props.children}
    </label>
  );
}

export function Tabs<T extends string>(props: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="flex border-b border-line mb-3 gap-0.5 overflow-x-auto">
      {props.tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => props.onChange(t.id)}
          className={`px-3.5 h-9 text-[13px] border-b-2 -mb-px whitespace-nowrap cursor-pointer ${
            props.value === t.id ? "border-gold text-ink" : "border-transparent text-muted hover:text-ink"
          }`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------- status

export type Tone = "good" | "warn" | "serious" | "crit" | "info" | "muted" | undefined;
const toneText = (t: Tone) =>
  ({ good: "text-good", warn: "text-warn", serious: "text-serious", crit: "text-crit", info: "text-accent", muted: "text-muted" })[
    t ?? "info"
  ] ?? "";

const ICON: Record<string, string> = { good: "●", warn: "▲", serious: "◆", crit: "■", info: "●", muted: "○" };

/** Status always pairs an icon shape and a text label with the color, never color alone. */
export function Status(props: { tone: Tone; label: ReactNode; title?: string }) {
  return (
    <span title={props.title} className={`inline-flex items-center gap-1.5 text-[12px] ${toneText(props.tone)}`}>
      <span className="text-[9px]">{ICON[props.tone ?? "muted"]}</span>
      <span className="text-ink">{props.label}</span>
    </span>
  );
}

export function Badge(props: { children: ReactNode; tone?: Tone }) {
  const b = {
    good: "border-good/50 text-good",
    warn: "border-warn/50 text-warn",
    serious: "border-serious/50 text-serious",
    crit: "border-crit/60 text-crit",
    info: "border-accent/50 text-accent",
    muted: "border-line2 text-muted",
  }[props.tone ?? "muted"];
  return <span className={`inline-flex items-center border rounded-none px-1.5 h-[18px] text-[10.5px] font-medium font-mono ${b}`}>{props.children}</span>;
}

export const priorityTone = (p: string): Tone => (({ P0: "crit", P1: "serious", P2: "info", P3: "muted" }) as Record<string, Tone>)[p];

export function Unavailable(props: { children: ReactNode }) {
  return <span className="text-faint italic text-[12px]">{props.children}</span>;
}

export function ErrorBox(props: { error: string | null | undefined }) {
  if (!props.error) return null;
  return <div className="border border-crit/50 bg-crit/10 text-[12px] px-2.5 py-1.5 rounded-none my-2 break-words">{props.error}</div>;
}

export function Empty(props: { children: ReactNode }) {
  return <div className="text-faint text-[12px] py-6 text-center">{props.children}</div>;
}

export function Loading() {
  return <div className="text-faint text-[12px] py-6 text-center">Loading…</div>;
}

export function Markdown(props: { text: string }) {
  return (
    <div className="md">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{props.text}</ReactMarkdown>
    </div>
  );
}

// ---------------------------------------------------------------- formatting

export function ago(ts?: string | null) {
  if (!ts) return "—";
  const d = new Date(ts);
  const s = (Date.now() - d.getTime()) / 1000;
  if (Number.isNaN(s)) return ts;
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return d.toLocaleDateString();
}

export const fmtTime = (ts?: string | null) => (ts ? new Date(ts).toLocaleString() : "—");
export const pct = (x?: number | null) => (x === null || x === undefined ? "—" : `${(x * 100).toFixed(x < 0.1 ? 1 : 0)}%`);

export function Modal(props: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="fixed inset-0 bg-black/60 z-50 flex items-start justify-center pt-[8vh]" onMouseDown={props.onClose}>
      <div
        className={`bg-panel border border-line2 raised w-full ${props.wide ? "max-w-3xl" : "max-w-lg"} max-h-[84vh] flex flex-col fade`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <header className="flex items-center justify-between px-3 h-9 border-b border-line">
          <h2 className="display text-[19px]">{props.title}</h2>
          <Btn kind="ghost" small onClick={props.onClose}>
            Close
          </Btn>
        </header>
        <div className="p-3 overflow-auto">{props.children}</div>
      </div>
    </div>
  );
}
