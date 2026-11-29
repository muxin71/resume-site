import { useEffect, useRef, useState } from "react";
import type { Resume } from "../../shared/schema";
import { fmtYM } from "../api";

type Line = { text: string; cls?: string };

/** 终端彩蛋：按 ` 打开 */
export default function Terminal({ resume: r, onClose }: { resume: Resume; onClose: () => void }) {
  const [lines, setLines] = useState<Line[]>([
    { text: `Welcome to ${r.basics.name}'s resume shell. 输入 help 查看命令。`, cls: "text-dim" },
  ]);
  const [input, setInput] = useState("");
  const [hist, setHist] = useState<string[]>([]);
  const [hi, setHi] = useState(-1);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => end.current?.scrollIntoView(), [lines]);

  const commands: Record<string, (args: string[]) => Line[] | "clear" | "exit"> = {
    help: () => [
      { text: "whoami            基本信息" },
      { text: "ls                列出所有经历" },
      { text: "cat <id>          查看某段经历，如 cat com" },
      { text: "skills            技能" },
      { text: "contact           联系方式" },
      { text: "clear / exit" },
    ],
    whoami: () => [{ text: `${r.basics.name} — ${r.basics.title}`, cls: "text-green" }],
    ls: () => r.work.map((w) => ({ text: `${w.id.padEnd(14)} ${fmtYM(w.start)}–${fmtYM(w.end)}  ${w.project}` })),
    cat: ([id]) => {
      const w = r.work.find((x) => x.id === id);
      if (!w) return [{ text: `cat: ${id ?? ""}: No such file. 试试 ls`, cls: "text-pink" }];
      return [
        { text: `# ${w.project}`, cls: "text-green" },
        ...(w.intro ? [{ text: w.intro.text }] : []),
        ...w.sections.flatMap((s) => [{ text: `## ${s.title}`, cls: "text-cyan" }, ...s.bullets.map((b) => ({ text: `- ${b.text}` }))]),
      ];
    },
    skills: () => r.skills.flatMap((g) => [{ text: `${g.category}/`, cls: "text-cyan" }, ...g.items.map((b) => ({ text: `  ${b.text}` }))]),
    contact: () => [
      { text: `email: ${r.basics.email}` },
      ...(r.basics.phone ? [{ text: `phone: ${r.basics.phone}` }] : []),
    ],
    sudo: () => [{ text: "nice try 😄  该用户不在 sudoers 文件中，此事将被报告。", cls: "text-amber" }],
    clear: () => "clear",
    exit: () => "exit",
  };

  const run = (raw: string) => {
    const [cmd, ...args] = raw.trim().split(/\s+/);
    const echo: Line = { text: `$ ${raw}`, cls: "text-green" };
    if (!cmd) return setLines((l) => [...l, echo]);
    setHist((h) => [raw, ...h]);
    const fn = commands[cmd];
    const out = fn ? fn(args) : [{ text: `${cmd}: command not found`, cls: "text-pink" }];
    if (out === "clear") return setLines([]);
    if (out === "exit") return onClose();
    setLines((l) => [...l, echo, ...out]);
  };

  return (
    <div className="no-print fixed inset-0 z-50 grid place-items-center bg-black/60 p-4 backdrop-blur-sm" onClick={onClose}>
      <div className="flex h-[70vh] w-full max-w-3xl flex-col rounded-lg border border-line bg-[#06090d] font-mono text-sm shadow-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-4 py-2 text-xs text-dim">
          <span>resume-shell — zsh</span>
          <button onClick={onClose} className="hover:text-pink">✕</button>
        </div>
        <div className="flex-1 overflow-y-auto p-4 leading-6">
          {lines.map((l, i) => (
            <div key={i} className={`whitespace-pre-wrap ${l.cls ?? ""}`}>{l.text}</div>
          ))}
          <form
            onSubmit={(e) => { e.preventDefault(); run(input); setInput(""); setHi(-1); }}
            className="flex gap-2"
          >
            <span className="text-green">$</span>
            <input
              autoFocus
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") onClose();
                if (e.key === "ArrowUp" && hist[hi + 1] !== undefined) { e.preventDefault(); setHi(hi + 1); setInput(hist[hi + 1]); }
                if (e.key === "ArrowDown") { e.preventDefault(); const n = Math.max(-1, hi - 1); setHi(n); setInput(n < 0 ? "" : hist[n]); }
              }}
              className="flex-1 bg-transparent text-fg outline-none"
              spellCheck={false}
            />
          </form>
          <div ref={end} />
        </div>
      </div>
    </div>
  );
}
