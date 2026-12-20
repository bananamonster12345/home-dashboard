import { useCallback, useEffect, useState, type FormEvent } from "react";
import { BrowserRouter, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { api, setUnauthorizedHandler } from "./api";
import { ErrorBox, useAction, useData } from "./ui";
import { Atmosphere, Menu, Palette, TopBar, useShortcuts } from "./components/Shell";
import Overview from "./pages/Overview";
import Projects, { ProjectWorkspace } from "./pages/Projects";
import Ideas from "./pages/Ideas";
import Research from "./pages/Research";
import Assistant from "./pages/Assistant";
import Tasks from "./pages/Tasks";
import Knowledge from "./pages/Knowledge";
import Experiments from "./pages/Experiments";
import Infra from "./pages/Infra";
import Settings from "./pages/Settings";

function Login({ onDone }: { onDone: () => void }) {
  const [pw, setPw] = useState("");
  const status = useData<{ configured: boolean }>("/auth/status");
  const act = useAction();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await act.run(() => api.post("/auth/login", { password: pw }));
    if (ok) onDone();
  };
  return (
    <div className="h-full flex items-center justify-center">
      <form onSubmit={submit} className="bg-paper text-paper-ink p-9 w-[400px] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.8)]">
        <div className="display w-9 h-9 bg-[#1f0f14] text-gold text-[24px] flex items-center justify-center">H</div>
        <h1 className="display text-[40px] leading-none mt-5">Home</h1>
        <div className="text-[13px] text-[#4a3d42] mt-1.5 mb-6">Project dashboard · this PC only</div>
        {status.data && !status.data.configured && (
          <ErrorBox error="No password is configured yet. Run install.ps1 (or `uv run homedash hash-password`) and restart." />
        )}
        <label className="block text-[11px] uppercase tracking-[0.1em] text-[#4a3d42] mb-1.5" htmlFor="pw">
          Password
        </label>
        <input
          id="pw"
          className="w-full h-10 px-3 bg-white border border-[#b9afb3] text-paper-ink outline-none focus:border-[#1f0f14] focus:ring-2 focus:ring-[#1f0f14]/20 mb-4"
          type="password"
          autoFocus
          value={pw}
          onChange={(e) => setPw(e.target.value)}
        />
        <ErrorBox error={act.error} />
        <button
          type="submit"
          disabled={act.busy}
          className="w-full h-10 bg-[#1f0f14] text-gold text-[14px] font-medium hover:bg-[#2f1b22] disabled:opacity-50 cursor-pointer"
        >
          {act.busy ? "Signing in…" : "Sign in"}
        </button>
      </form>
    </div>
  );
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const [menu, setMenu] = useState(false);
  const [palette, setPalette] = useState(false);
  const loc = useLocation();
  const toggleMenu = useCallback(() => {
    setPalette(false);
    setMenu((m) => !m);
  }, []);
  const togglePalette = useCallback(() => {
    setMenu(false);
    setPalette((p) => !p);
  }, []);
  useShortcuts(toggleMenu, togglePalette);
  useEffect(() => {
    document.getElementById("main")?.scrollTo({ top: 0 });
  }, [loc.pathname]);
  return (
    <div className="h-full relative">
      <Atmosphere />
      <TopBar menuOpen={menu} onMenu={toggleMenu} onPalette={togglePalette} />
      <Menu open={menu} onClose={() => setMenu(false)} onLogout={onLogout} />
      <Palette open={palette} onClose={() => setPalette(false)} />
      <main id="main" className="h-full overflow-y-auto" inert={menu || undefined}>
        <div key={loc.pathname} className="page-in mx-auto max-w-[1424px] px-6 pt-[88px] pb-24">
          <Routes>
            <Route path="/" element={<Overview />} />
            <Route path="/projects" element={<Projects />} />
            <Route path="/projects/:id" element={<ProjectWorkspace />} />
            <Route path="/ideas" element={<Ideas />} />
            <Route path="/research" element={<Research />} />
            <Route path="/assistant" element={<Assistant />} />
            <Route path="/tasks" element={<Tasks />} />
            <Route path="/knowledge" element={<Knowledge />} />
            <Route path="/experiments" element={<Experiments />} />
            <Route path="/infra" element={<Infra />} />
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" />} />
          </Routes>
        </div>
      </main>
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<"checking" | "in" | "out">("checking");
  useEffect(() => {
    setUnauthorizedHandler(() => setState("out"));
    api
      .get<{ logged_in: boolean }>("/auth/status")
      .then((s) => setState(s.logged_in ? "in" : "out"))
      .catch(() => setState("out"));
  }, []);
  if (state === "checking") return null;
  if (state === "out") return <Login onDone={() => setState("in")} />;
  return (
    <BrowserRouter>
      <Shell onLogout={() => api.post("/auth/logout").finally(() => setState("out"))} />
    </BrowserRouter>
  );
}
