import type { Resume } from "../../shared/schema";
import { fmtYM } from "../api";

const LANE_COLORS = ["#7ee787", "#79c0ff", "#d2a8ff", "#e3b341", "#ff7b72", "#56d4dd"];
const ROW = 30;
const LANE_W = 18;

type Ev = { date: string; kind: "start" | "end"; w: Resume["work"][number]; lane: number };

const cmp = (a: string, b: string) => (a === b ? 0 : a === "present" ? 1 : b === "present" ? -1 : a < b ? -1 : 1);

/** 用 `git log --graph` 的样子画职业时间线：每段经历是一条分支 */
export default function GitGraph({ work }: { work: Resume["work"] }) {
  // 按开始时间分配泳道，结束后泳道可复用
  const sorted = [...work].sort((a, b) => cmp(a.start, b.start));
  const laneEnd: string[] = [];
  const laneOf = new Map<string, number>();
  for (const w of sorted) {
    let lane = laneEnd.findIndex((end) => end !== "present" && cmp(end, w.start) < 0);
    if (lane < 0) lane = laneEnd.length;
    laneEnd[lane] = w.end;
    laneOf.set(w.id, lane);
  }

  const events: Ev[] = [];
  for (const w of work) {
    const lane = laneOf.get(w.id)!;
    events.push({ date: w.start, kind: "start", w, lane });
    if (w.end !== "present") events.push({ date: w.end, kind: "end", w, lane });
  }
  events.sort((a, b) => cmp(b.date, a.date) || (a.kind === "end" ? -1 : 1));

  const lanes = laneEnd.length;
  const width = lanes * LANE_W + 8;
  const height = (events.length + 1) * ROW;
  const rowOf = (e: Ev) => events.indexOf(e) + 1;

  // 每条经历的竖线：从开始行画到结束行（进行中则画到顶部）
  const segments = work.map((w) => {
    const s = events.find((e) => e.w === w && e.kind === "start")!;
    const e = events.find((x) => x.w === w && x.kind === "end");
    return { lane: laneOf.get(w.id)!, y1: (e ? rowOf(e) : 0) * ROW + ROW / 2, y2: rowOf(s) * ROW + ROW / 2 };
  });

  return (
    <div className="overflow-x-auto font-mono text-[13px]">
      <div className="relative" style={{ height, minWidth: 560 }}>
        <svg className="absolute left-0 top-0" width={width} height={height} aria-hidden>
          {segments.map((s, i) => {
            const x = 8 + s.lane * LANE_W;
            return <line key={i} x1={x} x2={x} y1={s.y1 - ROW / 2} y2={s.y2} stroke={LANE_COLORS[s.lane % 6]} strokeWidth={2} opacity={0.8} />;
          })}
          {events.map((e, i) => {
            const x = 8 + e.lane * LANE_W;
            const y = (i + 1) * ROW + ROW / 2;
            const c = LANE_COLORS[e.lane % 6];
            return e.kind === "start" ? (
              <circle key={i} cx={x} cy={y} r={5} fill="#0b0f14" stroke={c} strokeWidth={2} />
            ) : (
              <rect key={i} x={x - 4.5} y={y - 4.5} width={9} height={9} fill={c} transform={`rotate(45 ${x} ${y})`} />
            );
          })}
        </svg>
        <div className="absolute top-0 flex h-[30px] items-center text-dim" style={{ left: width + 8 }}>
          <span className="text-amber">HEAD → main</span>&nbsp;· 进行中的分支延伸到顶部
        </div>
        {events.map((e, i) => (
          <a
            key={i}
            href={`#work-${e.w.id}`}
            className="absolute flex items-center gap-3 whitespace-nowrap rounded px-1 hover:bg-white/5"
            style={{ top: (i + 1) * ROW, height: ROW, left: width + 8 }}
          >
            <span className="w-16 text-amber">{fmtYM(e.date)}</span>
            <span style={{ color: LANE_COLORS[e.lane % 6] }}>{e.kind === "start" ? "checkout -b" : "merge"}</span>
            <span className="text-fg">{e.w.project}</span>
            {e.w.role && <span className="text-dim">({e.w.role})</span>}
          </a>
        ))}
      </div>
    </div>
  );
}
