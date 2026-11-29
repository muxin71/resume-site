import { useEffect, useState } from "react";
import type { Resume } from "../../shared/schema";
import { fmtYM } from "../api";
import ArchMap from "./ArchMap";
import GitGraph from "./GitGraph";
import Terminal from "./Terminal";

function Section({ id, title, cmd, children }: { id: string; title: string; cmd: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-16">
      <h2 className="mb-5 flex items-baseline gap-3 font-mono">
        <span className="text-green">##</span>
        <span className="text-lg font-semibold text-fg">{title}</span>
        <span className="no-print text-xs text-dim">$ {cmd}</span>
      </h2>
      {children}
    </section>
  );
}

function useTyping(text: string, speed = 70) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (n >= text.length) return;
    const t = setTimeout(() => setN(n + 1), speed);
    return () => clearTimeout(t);
  }, [n, text, speed]);
  return { typed: text.slice(0, n), done: n >= text.length };
}

export default function ResumeView({ resume: r, version, preview }: { resume: Resume; version: { ref: string; date: string }; preview?: boolean }) {
  const { typed, done } = useTyping("whoami");
  const [term, setTerm] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "`" && !(e.target instanceof HTMLInputElement)) {
        e.preventDefault();
        setTerm((t) => !t);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const nav = [
    ["arch", "架构"], ["timeline", "时间线"], ["work", "经历"], ["skills", "技能"], ["edu", "教育"], ["awards", "荣誉"],
  ] as const;

  return (
    <div className="min-h-screen">
      {preview && (
        <div className="no-print flex items-center justify-center gap-4 bg-amber/15 px-4 py-1.5 font-mono text-xs text-amber">
          <span>👁 管理员预览 · 版本 {version.ref} · 含手机号，访客视图以密钥权限为准</span>
          <a href="/admin" className="underline hover:text-fg">← 返回后台</a>
        </div>
      )}
      {/* 顶栏 */}
      <header className="no-print sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center gap-5 px-5 py-2.5 font-mono text-xs">
          <span className="text-green">~/resume</span>
          <nav className="hidden gap-4 text-dim sm:flex">
            {nav.map(([id, label]) => (
              <a key={id} href={`#${id}`} className="hover:text-fg">{label}</a>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3">
            <button onClick={() => setTerm(true)} className="text-dim hover:text-green" title="快捷键 `">[ ` ] 终端</button>
            <button onClick={() => window.print()} className="rounded border border-line px-2 py-1 hover:border-green hover:text-green">导出 PDF</button>
          </div>
        </div>
      </header>

      <main className="print-plain mx-auto max-w-5xl space-y-16 px-5 py-10">
        {/* 首屏 */}
        <section className="grid-bg -mx-5 rounded-xl px-5 py-10">
          <p className="no-print font-mono text-sm text-dim">
            <span className="text-green">$</span> <span className={done ? "" : "caret"}>{typed}</span>
          </p>
          <div className={`transition-opacity duration-500 ${done ? "opacity-100" : "opacity-0"}`}>
            <h1 className="mt-4 text-4xl font-bold tracking-tight text-fg sm:text-5xl">{r.basics.name}</h1>
            <p className="mt-2 font-mono text-lg text-green">{r.basics.title}</p>
            {r.basics.tagline && <p className="mt-4 max-w-3xl leading-7 text-fg/90">{r.basics.tagline.text}</p>}
            <div className="mt-5 flex flex-wrap gap-x-6 gap-y-2 font-mono text-sm">
              <a href={`mailto:${r.basics.email}`} className="text-cyan hover:text-green">✉ {r.basics.email}</a>
              {r.basics.phone && <a href={`tel:${r.basics.phone}`} className="text-cyan hover:text-green">☏ {r.basics.phone}</a>}
            </div>
            {r.basics.highlights.length > 0 && (
              <div className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
                {r.basics.highlights.map((h, i) => (
                  <div key={i} className="rounded-lg border border-line bg-panel/80 p-4">
                    <div className="font-mono text-2xl font-bold text-green">{h.value}</div>
                    <div className="mt-1 text-xs leading-5 text-dim">{h.label}</div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {r.architecture && (
          <Section id="arch" title={r.architecture.title} cmd="tree ./systems">
            <div className="overflow-x-auto rounded-xl border border-line bg-panel p-5">
              <div className="min-w-[640px]">
                <ArchMap arch={r.architecture} work={r.work} />
              </div>
            </div>
          </Section>
        )}

        <Section id="timeline" title="职业时间线" cmd="git log --graph --all">
          <div className="rounded-xl border border-line bg-panel p-4">
            <GitGraph work={r.work} />
          </div>
        </Section>

        <Section id="work" title="工作经历" cmd="cat experience/*">
          <div className="space-y-6">
            {r.work.map((w) => (
              <article key={w.id} id={`work-${w.id}`} className="scroll-mt-16 rounded-xl border border-line bg-panel p-5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-fg">
                    {w.project}
                    {w.role && <span className="ml-2 font-mono text-xs font-normal text-violet">[{w.role}]</span>}
                  </h3>
                  <span className="font-mono text-xs text-amber">{fmtYM(w.start)} — {fmtYM(w.end)}</span>
                </div>
                <p className="mt-1 text-sm text-dim">{w.company}</p>
                {w.intro && <p className="mt-3 leading-7">{w.intro.text}</p>}
                {w.sections.map((s, i) => (
                  <div key={i} className="mt-4">
                    <h4 className="font-mono text-sm text-cyan">{s.title}</h4>
                    <ul className="mt-2 space-y-1.5 text-sm leading-6">
                      {s.bullets.map((b, j) => (
                        <li key={j} className="flex gap-2"><span className="text-green">›</span><span>{b.text}</span></li>
                      ))}
                    </ul>
                  </div>
                ))}
                {w.stack.length > 0 && (
                  <div className="mt-4 flex flex-wrap gap-2">
                    {w.stack.map((t) => (
                      <span key={t} className="rounded border border-line px-2 py-0.5 font-mono text-[11px] text-dim">{t}</span>
                    ))}
                  </div>
                )}
              </article>
            ))}
          </div>
        </Section>

        <Section id="skills" title="专业技能" cmd="ls skills/">
          <div className="grid gap-4 md:grid-cols-2">
            {r.skills.map((g) => (
              <div key={g.category} className="rounded-xl border border-line bg-panel p-5">
                <h3 className="font-mono text-sm text-cyan">{g.category}/</h3>
                <ul className="mt-3 space-y-1.5 text-sm leading-6">
                  {g.items.map((b, i) => (
                    <li key={i} className="flex gap-2"><span className="text-green">›</span><span>{b.text}</span></li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </Section>

        <Section id="edu" title="教育经历" cmd="cat education">
          <div className="space-y-3">
            {r.education.map((e, i) => (
              <div key={i} className="flex flex-wrap items-baseline justify-between gap-2 rounded-xl border border-line bg-panel px-5 py-4">
                <span>
                  <span className="font-semibold">{e.school}</span>
                  {e.college && <span className="ml-2 text-dim">{e.college}</span>}
                  <span className="ml-2 font-mono text-sm text-violet">{e.degree} · {e.major}</span>
                </span>
                <span className="font-mono text-xs text-amber">{fmtYM(e.start)} — {fmtYM(e.end)}</span>
              </div>
            ))}
          </div>
        </Section>

        <Section id="awards" title="荣誉及证书" cmd="ls achievements/">
          <ul className="grid gap-2 text-sm md:grid-cols-2">
            {r.awards.map((a, i) => (
              <li key={i} className="flex gap-2 rounded-lg border border-line bg-panel px-4 py-2.5"><span className="text-amber">★</span>{a.text}</li>
            ))}
          </ul>
        </Section>

        {r.summary.length > 0 && (
          <Section id="summary" title="个人总结" cmd="cat README.md">
            <ul className="space-y-2 text-sm leading-7">
              {r.summary.map((s, i) => (
                <li key={i} className="flex gap-2"><span className="text-green">›</span>{s.text}</li>
              ))}
            </ul>
          </Section>
        )}

        <footer className="border-t border-line pt-6 font-mono text-xs text-dim">
          version {version.ref} · updated {version.date.slice(0, 10)}
          <span className="no-print"> · 按 ` 打开终端</span>
        </footer>
      </main>

      {term && <Terminal resume={r} onClose={() => setTerm(false)} />}
    </div>
  );
}
