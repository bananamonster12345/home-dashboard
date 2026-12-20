export type NavItem = { to: string; label: string; short: string; blurb: string; key: string };

/** Every page, in menu order. `key` is the number you press while the menu is open. */
export const NAV: NavItem[] = [
  { to: "/", label: "Overview", short: "Overview", key: "1", blurb: "Every project on one stage. Swipe through them and see what needs you." },
  { to: "/projects", label: "Projects", short: "Projects", key: "2", blurb: "Workspaces: start and stop things, read logs, open Claude Code, make a new project." },
  { to: "/ideas", label: "Idea Bank", short: "Ideas", key: "3", blurb: "Brainstorm rooms where your local models argue with you." },
  { to: "/research", label: "Research Lab", short: "Research", key: "4", blurb: "Ten stages from hunch to paper, with a literature shelf." },
  { to: "/assistant", label: "AI Assistant", short: "Assistant", key: "5", blurb: "Ask your local models about your projects. They read, they advise." },
  { to: "/tasks", label: "Task Centre", short: "Tasks", key: "6", blurb: "Kanban, list and timeline, with what to do next." },
  { to: "/knowledge", label: "Knowledge Base", short: "Knowledge", key: "7", blurb: "Notes, links and your Obsidian vault." },
  { to: "/experiments", label: "Experiments", short: "Experiments", key: "8", blurb: "Live results from your projects, with error bars." },
  { to: "/infra", label: "System & Infrastructure", short: "System", key: "9", blurb: "Docker, containers, repositories, health." },
  { to: "/settings", label: "Settings", short: "Settings", key: "0", blurb: "Configuration, project registry, audit log." },
];

export function navIndex(pathname: string): number {
  if (pathname === "/") return 0;
  const i = NAV.findIndex((n) => n.to !== "/" && pathname.startsWith(n.to));
  return i < 0 ? 0 : i;
}

export const pad2 = (n: number) => String(n).padStart(2, "0");

export const reducedMotion = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
