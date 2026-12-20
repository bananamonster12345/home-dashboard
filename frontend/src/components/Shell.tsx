import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { api } from "../api";
import { NAV, navIndex, pad2, reducedMotion } from "../nav";
import { Btn, useAction, useData } from "../ui";

// ---------------------------------------------------------------- atmosphere

/** A warm light that follows the pointer, and film grain over everything. */
export function Atmosphere() {
  useEffect(() => {
    if (reducedMotion()) return;
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        document.documentElement.style.setProperty("--mx", `${e.clientX}px`);
        document.documentElement.style.setProperty("--my", `${e.clientY}px`);
      });
    };
    window.addEventListener("pointermove", onMove);
    return () => {
      window.removeEventListener("pointermove", onMove);
      cancelAnimationFrame(raf);
    };
  }, []);
  return (
    <>
      <div aria-hidden className="glow" />
      <div aria-hidden className="grain" />
    </>
  );
}

// ---------------------------------------------------------------- top bar

export function TopBar(props: { onMenu: () => void; onPalette: () => void; menuOpen: boolean }) {
  const loc = useLocation();
  const i = navIndex(loc.pathname);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);
  return (
    <header className="topbar">
      <button className="menu-btn" onClick={props.onMenu} aria-expanded={props.menuOpen} aria-controls="site-menu" title="Menu (M)">
        <span className="menu-mark display">H</span>
        <span className="menu-lines" data-open={props.menuOpen}>
          <i />
          <i />
        </span>
        <span className="text-[12px] uppercase tracking-[0.16em]">{props.menuOpen ? "Close" : "Menu"}</span>
      </button>
      <div className="flex items-baseline gap-3 min-w-0">
        <span className="font-mono text-[11px] text-faint">{pad2(i + 1)}</span>
        <span className="display italic text-[21px] truncate">{NAV[i].label}</span>
      </div>
      <div className="ml-auto flex items-center gap-3">
        <PendingPill />
        <button className="palette-btn" onClick={props.onPalette} title="Jump anywhere (Ctrl+K)">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-3.5-3.5" />
          </svg>
          <span>Jump to…</span>
          <kbd>Ctrl K</kbd>
        </button>
        <span className="font-mono text-[12px] text-muted tabular-nums hidden md:inline">
          {now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
        </span>
      </div>
    </header>
  );
}

/** Pending approvals live in the top bar; click to approve or reject. */
function PendingPill() {
  const { data, reload } = useData<any[]>("/actions");
  const [open, setOpen] = useState(false);
  const act = useAction();
  useEffect(() => {
    const t = setInterval(reload, 15000);
    return () => clearInterval(t);
  }, [reload]);
  if (!data?.length) return null;
  return (
    <div className="relative">
      <button className="pending-pill" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span className="pulse-dot" /> {data.length} waiting for approval
      </button>
      {open && (
        <div className="absolute right-0 top-11 w-[420px] bg-panel2 border border-line2 raised p-3 z-50 space-y-2">
          {data.map((a) => (
            <div key={a.id} className="text-[12.5px] flex items-center gap-2">
              <span className="flex-1">
                <span className="font-mono text-faint">#{a.id}</span> {a.summary}
              </span>
              <Btn small kind="primary" busy={act.busy} onClick={() => act.run(() => api.post(`/actions/${a.id}/confirm`)).then(reload)}>
                Approve
              </Btn>
              <Btn small kind="danger" busy={act.busy} onClick={() => act.run(() => api.post(`/actions/${a.id}/reject`)).then(reload)}>
                Reject
              </Btn>
            </div>
          ))}
          {act.error && <div className="text-crit text-[12px]">{act.error}</div>}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- full-screen menu

export function Menu(props: { open: boolean; onClose: () => void; onLogout: () => void }) {
  const nav = useNavigate();
  const loc = useLocation();
  const [hover, setHover] = useState(navIndex(loc.pathname));
  const overview = useData<any>(props.open ? "/overview" : null, [props.open]);
  const first = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (props.open) {
      setHover(navIndex(loc.pathname));
      setTimeout(() => first.current?.focus(), 50);
    }
  }, [props.open, loc.pathname]);

  const go = useCallback(
    (to: string) => {
      nav(to);
      props.onClose();
    },
    [nav, props],
  );

  useEffect(() => {
    if (!props.open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") props.onClose();
      const item = NAV.find((n) => n.key === e.key);
      if (item && !(e.target instanceof HTMLInputElement)) go(item.to);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props.open, go, props]);

  const s = overview.data?.stats;
  const facts: Record<string, ReactNode> = s
    ? {
        "/": `${s.projects} projects · ${s.running} running`,
        "/projects": `${s.attention} need attention`,
        "/tasks": `${s.open_tasks} open · ${s.blocked_tasks} blocked`,
        "/research": `${s.research_active} active`,
      }
    : {};
  const h = NAV[hover];

  return (
    <div id="site-menu" ref={first} tabIndex={-1} className="menu" data-open={props.open} role="dialog" aria-modal="true" aria-label="Site menu" aria-hidden={!props.open}>
      <div className="menu-inner">
        <nav className="menu-list" onMouseLeave={() => setHover(navIndex(loc.pathname))}>
          {NAV.map((n, i) => {
            const current = i === navIndex(loc.pathname);
            return (
              <a
                key={n.to}
                href={n.to}
                tabIndex={props.open ? 0 : -1}
                onClick={(e) => {
                  e.preventDefault();
                  go(n.to);
                }}
                onMouseEnter={() => setHover(i)}
                onFocus={() => setHover(i)}
                className="menu-item"
                data-current={current}
                style={{ transitionDelay: props.open ? `${60 + i * 28}ms` : "0ms" }}
              >
                <span className="menu-num">{pad2(i + 1)}</span>
                <span className="menu-label display">{n.label}</span>
                <kbd className="menu-key">{n.key}</kbd>
              </a>
            );
          })}
        </nav>
        <aside className="menu-aside">
          <div className="menu-big display" aria-hidden>
            {pad2(hover + 1)}
          </div>
          <div className="display text-[34px] leading-tight">{h.label}</div>
          <p className="text-muted text-[15px] mt-3 max-w-[380px]">{h.blurb}</p>
          {facts[h.to] && <div className="mt-5 inline-block border border-gold/40 text-gold px-3 py-1.5 text-[13px] font-mono">{facts[h.to]}</div>}
          <div className="mt-auto pt-10 text-[12px] text-faint space-y-1.5">
            <div>
              <kbd>1</kbd>–<kbd>0</kbd> jump · <kbd>Esc</kbd> close · <kbd>M</kbd> menu · <kbd>Ctrl K</kbd> search
            </div>
            <button className="text-muted hover:text-ink underline underline-offset-4 cursor-pointer" tabIndex={props.open ? 0 : -1} onClick={props.onLogout}>
              Sign out
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- command palette

type Cmd = { id: string; label: string; hint: string; run: () => void };

export function Palette(props: { open: boolean; onClose: () => void }) {
  const nav = useNavigate();
  const projects = useData<any[]>(props.open ? "/projects" : null, [props.open]);
  const [q, setQ] = useState("");
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (props.open) {
      setQ("");
      setSel(0);
      setTimeout(() => input.current?.focus(), 20);
    }
  }, [props.open]);

  const cmds = useMemo<Cmd[]>(() => {
    const go = (to: string) => () => {
      nav(to);
      props.onClose();
    };
    const list: Cmd[] = NAV.map((n) => ({ id: n.to, label: n.label, hint: "page", run: go(n.to) }));
    for (const p of projects.data ?? []) list.push({ id: `p-${p.id}`, label: p.name, hint: "project workspace", run: go(`/projects/${p.id}`) });
    list.push({
      id: "plan",
      label: "Plan my day",
      hint: "assistant",
      run: go(`/assistant?mode=development_planner&q=${encodeURIComponent("What should I work on today? Look at every project's state, tasks and recent changes, and give me a prioritised plan with reasons.")}`),
    });
    const needle = q.trim().toLowerCase();
    const hits = needle ? list.filter((c) => (c.label + " " + c.hint).toLowerCase().includes(needle)) : list;
    if (needle.length > 2) hits.push({ id: "ask", label: `Ask: “${q.trim()}”`, hint: "assistant", run: go(`/assistant?q=${encodeURIComponent(q.trim())}`) });
    return hits;
  }, [q, projects.data, nav, props]);

  if (!props.open) return null;
  return (
    <div className="fixed inset-0 z-[70] bg-black/55 backdrop-blur-[2px] flex items-start justify-center pt-[14vh]" onMouseDown={props.onClose}>
      <div className="palette raised" role="dialog" aria-modal="true" aria-label="Jump anywhere" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          className="palette-input display"
          placeholder="Go to a page, a project, or ask something…"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setSel(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSel((s) => Math.min(cmds.length - 1, s + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === "Enter") cmds[sel]?.run();
            else if (e.key === "Escape") props.onClose();
          }}
          aria-label="Search"
        />
        <ul className="max-h-[48vh] overflow-y-auto py-1" role="listbox">
          {cmds.map((c, i) => (
            <li key={c.id} role="option" aria-selected={i === sel}>
              <button className="palette-row" data-sel={i === sel} onMouseEnter={() => setSel(i)} onClick={c.run}>
                <span>{c.label}</span>
                <span className="text-[11px] uppercase tracking-[0.12em] text-faint">{c.hint}</span>
              </button>
            </li>
          ))}
          {!cmds.length && <li className="px-4 py-3 text-faint text-[13px]">Nothing matches.</li>}
        </ul>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- keyboard shortcuts

export function useShortcuts(toggleMenu: () => void, togglePalette: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        togglePalette();
      } else if (!typing && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "m") {
        toggleMenu();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggleMenu, togglePalette]);
}
