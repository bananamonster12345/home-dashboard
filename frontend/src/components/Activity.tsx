import { ago } from "../ui";

const KIND: Record<string, { icon: string; cls: string; label: string }> = {
  commit: { icon: "◇", cls: "text-accent", label: "commit" },
  launch: { icon: "▶", cls: "text-good", label: "launch" },
  shutdown: { icon: "■", cls: "text-muted", label: "stop" },
  task: { icon: "✓", cls: "text-accent3", label: "task" },
  research: { icon: "◎", cls: "text-accent2", label: "research" },
  experiment: { icon: "△", cls: "text-accent2", label: "experiment" },
  recommendation: { icon: "✦", cls: "text-warn", label: "claude" },
  system: { icon: "·", cls: "text-faint", label: "system" },
};

export function Activity({ items }: { items: any[] }) {
  if (!items.length) return <div className="text-faint text-[12px]">No activity yet.</div>;
  return (
    <ul className="text-[12px] space-y-1.5 max-h-[460px] overflow-y-auto pr-1">
      {items.map((a, i) => {
        const k = KIND[a.kind] ?? KIND.system;
        return (
          <li key={i} className="flex gap-2">
            <span className={`${k.cls} w-3 text-center shrink-0`}>{k.icon}</span>
            <div className="min-w-0 flex-1">
              <div className="truncate" title={a.title}>
                {a.title}
              </div>
              <div className="text-[10.5px] text-faint">
                {k.label}
                {a.project_id && ` · ${a.project_id}`}
                {a.kind === "commit" && a.detail?.sha && ` · ${a.detail.sha} +${a.detail.insertions}/-${a.detail.deletions}`} · {ago(a.ts)}
              </div>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
