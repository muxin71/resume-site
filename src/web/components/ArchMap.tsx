import { useLayoutEffect, useRef, useState } from "react";
import type { Resume } from "../../shared/schema";
import { fmtYM } from "../api";

type Arch = NonNullable<Resume["architecture"]>;
type Line = { x1: number; y1: number; x2: number; y2: number; label?: string };

const KIND_STYLE: Record<string, string> = {
  core: "border-green/60 bg-green/5 text-green",
  binding: "border-cyan/60 bg-cyan/5 text-cyan",
  module: "border-violet/60 bg-violet/5 text-violet",
  ai: "border-amber/60 bg-amber/5 text-amber",
  external: "border-dashed border-line bg-transparent text-dim",
};

/** 可交互的系统架构图：节点来自 resume.yaml 的 architecture，点击查看对应经历 */
export default function ArchMap({ arch, work }: { arch: Arch; work: Resume["work"] }) {
  const wrap = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef(new Map<string, HTMLButtonElement>());
  const [lines, setLines] = useState<Line[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  const cols = Math.max(...arch.nodes.map((n) => n.col + n.span));
  const selNode = arch.nodes.find((n) => n.id === selected);
  const selWork = selNode?.work ? work.find((w) => w.id === selNode.work) : undefined;

  useLayoutEffect(() => {
    const compute = () => {
      const box = wrap.current?.getBoundingClientRect();
      if (!box) return;
      const ls: Line[] = [];
      for (const e of arch.edges) {
        const a = nodeRefs.current.get(e.from)?.getBoundingClientRect();
        const b = nodeRefs.current.get(e.to)?.getBoundingClientRect();
        if (!a || !b) continue;
        const sameRow = Math.abs(a.top - b.top) < 4;
        if (sameRow) {
          const [l, r] = a.left < b.left ? [a, b] : [b, a];
          ls.push({ x1: l.right - box.left, y1: l.top + l.height / 2 - box.top, x2: r.left - box.left, y2: r.top + r.height / 2 - box.top, label: e.label });
        } else {
          const [t, d] = a.top < b.top ? [a, b] : [b, a];
          const cx = (Math.max(t.left, d.left) + Math.min(t.right, d.right)) / 2;
          const x = Math.max(t.left, d.left) < Math.min(t.right, d.right) ? cx : d.left + d.width / 2;
          ls.push({ x1: x - box.left, y1: t.bottom - box.top, x2: x - box.left, y2: d.top - box.top, label: e.label });
        }
      }
      setLines(ls);
    };
    compute();
    const ro = new ResizeObserver(compute);
    if (wrap.current) ro.observe(wrap.current);
    return () => ro.disconnect();
  }, [arch]);

  return (
    <div>
      <div ref={wrap} className="relative">
        <svg className="pointer-events-none absolute inset-0 h-full w-full" aria-hidden>
          {lines.map((l, i) => (
            <g key={i}>
              <line {...l} stroke="#30363d" strokeWidth={2} />
              <line {...l} stroke="#7ee787" strokeWidth={1.5} className="flow" opacity={0.7} />
              {l.label && (
                <text x={(l.x1 + l.x2) / 2} y={(l.y1 + l.y2) / 2 - 6} textAnchor="middle" className="fill-dim font-mono text-[10px]">
                  {l.label}
                </text>
              )}
            </g>
          ))}
        </svg>
        <div className="relative grid gap-x-6 gap-y-8" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
          {arch.nodes.map((n) => (
            <button
              key={n.id}
              ref={(el) => { if (el) nodeRefs.current.set(n.id, el); }}
              onClick={() => n.work && setSelected(selected === n.id ? null : n.id)}
              disabled={!n.work}
              style={{ gridColumn: `${n.col + 1} / span ${n.span}`, gridRow: n.layer + 1 }}
              className={`rounded-md border px-3 py-2.5 text-left font-mono transition ${KIND_STYLE[n.kind]} ${
                n.work ? "cursor-pointer hover:-translate-y-0.5 hover:shadow-[0_0_24px_-6px_currentColor]" : "cursor-default"
              } ${selected === n.id ? "ring-2 ring-current shadow-[0_0_24px_-6px_currentColor]" : ""}`}
            >
              <div className="text-sm font-semibold">{n.label}</div>
              {n.sub && <div className="mt-0.5 text-[11px] opacity-70">{n.sub}</div>}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-6 min-h-[3rem] rounded-md border border-line bg-bg/60 p-4 text-sm">
        {selWork ? (
          <div>
            <div className="flex flex-wrap items-baseline justify-between gap-2 font-mono">
              <span className="text-green">{selWork.project}</span>
              <span className="text-xs text-dim">{fmtYM(selWork.start)} → {fmtYM(selWork.end)}</span>
            </div>
            <ul className="mt-3 space-y-1.5 leading-6">
              {(selWork.intro ? [selWork.intro] : []).concat(selWork.sections[0]?.bullets ?? []).map((b, i) => (
                <li key={i} className="flex gap-2"><span className="text-dim">›</span><span>{b.text}</span></li>
              ))}
            </ul>
            <a href={`#work-${selWork.id}`} className="mt-3 inline-block font-mono text-xs text-cyan hover:text-green">查看完整经历 ↓</a>
          </div>
        ) : (
          <p className="font-mono text-dim"># 点击上方模块查看我在其中做了什么</p>
        )}
      </div>
    </div>
  );
}
