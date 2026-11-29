import { diffLines } from "diff";

/** 行级差异视图：红删绿增，未改动的长段落折叠 */
export default function DiffView({ before, after, context = 3 }: { before: string; after: string; context?: number }) {
  const parts = diffLines(before, after);
  const rows: { kind: "add" | "del" | "same" | "fold"; text: string; a?: number; b?: number }[] = [];
  let a = 1, b = 1;

  parts.forEach((p, idx) => {
    const lines = p.value.replace(/\n$/, "").split("\n");
    if (p.added) lines.forEach((t) => rows.push({ kind: "add", text: t, b: b++ }));
    else if (p.removed) lines.forEach((t) => rows.push({ kind: "del", text: t, a: a++ }));
    else {
      const first = idx === 0, last = idx === parts.length - 1;
      const head = first ? 0 : context, tail = last ? 0 : context;
      if (lines.length > head + tail + 1) {
        lines.slice(0, head).forEach((t) => rows.push({ kind: "same", text: t, a: a++, b: b++ }));
        const hidden = lines.length - head - tail;
        rows.push({ kind: "fold", text: `⋯ ${hidden} 行未改动` });
        a += hidden; b += hidden;
        lines.slice(lines.length - tail).forEach((t) => rows.push({ kind: "same", text: t, a: a++, b: b++ }));
      } else lines.forEach((t) => rows.push({ kind: "same", text: t, a: a++, b: b++ }));
    }
  });

  const added = rows.filter((r) => r.kind === "add").length;
  const removed = rows.filter((r) => r.kind === "del").length;
  if (!added && !removed) return <p className="text-dim"># 两个版本内容相同</p>;

  return (
    <div className="overflow-hidden rounded-lg border border-line">
      <div className="border-b border-line bg-panel px-3 py-1.5 text-xs">
        <span className="text-green">+{added}</span> <span className="text-pink">−{removed}</span>
      </div>
      <div className="max-h-[60vh] overflow-auto text-xs leading-5">
        <table className="w-full border-collapse">
          <tbody>
            {rows.map((r, i) =>
              r.kind === "fold" ? (
                <tr key={i} className="bg-cyan/5 text-cyan/70">
                  <td colSpan={3} className="px-3 py-0.5">{r.text}</td>
                </tr>
              ) : (
                <tr key={i} className={r.kind === "add" ? "bg-green/10" : r.kind === "del" ? "bg-pink/10" : ""}>
                  <td className="w-10 select-none px-2 text-right text-dim/50">{r.a ?? ""}</td>
                  <td className="w-10 select-none px-2 text-right text-dim/50">{r.b ?? ""}</td>
                  <td className={`whitespace-pre-wrap break-all px-2 ${r.kind === "add" ? "text-green" : r.kind === "del" ? "text-pink" : "text-fg/80"}`}>
                    {r.kind === "add" ? "+ " : r.kind === "del" ? "- " : "  "}{r.text}
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
