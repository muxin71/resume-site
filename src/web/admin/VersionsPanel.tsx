import { useEffect, useState } from "react";
import { api } from "../api";
import DiffView from "./DiffView";

type Version = { sha: string; parent: string | null; message: string; author: string; date: string };
type Tag = { name: string; sha: string; note: string | null; date: string };

const fmt = (iso: string) => (iso ? new Date(iso).toLocaleString("zh-CN", { hour12: false }) : "");
const yamlAt = (sha: string) => api<{ yaml: string }>(`/api/admin/resume?ref=${sha}`).then((d) => d.yaml);

/** 版本记录：列表、任选两版对比、回滚、冻结/删除命名版本 */
export default function VersionsPanel() {
  const [versions, setVersions] = useState<Version[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [backend, setBackend] = useState("");
  const [pick, setPick] = useState<{ a: string | null; b: string | null }>({ a: null, b: null });
  const [diff, setDiff] = useState<{ before: string; after: string; title: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<{ backend: string; versions: Version[]; tags: Tag[] }>("/api/admin/versions")
      .then((d) => { setVersions(d.versions); setTags(d.tags); setBackend(d.backend); })
      .catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const run = async (fn: () => Promise<unknown>) => {
    setErr(null);
    setBusy(true);
    try { await fn(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  /** 对比：选中两版时比较它们；只点一版时与其上一版比较 */
  const showDiff = (older: Version, newer: Version) =>
    run(async () => {
      const [before, after] = await Promise.all([yamlAt(older.sha), yamlAt(newer.sha)]);
      setDiff({ before, after, title: `${older.sha.slice(0, 7)} → ${newer.sha.slice(0, 7)}` });
    });

  const showChange = (v: Version) => {
    const idx = versions.findIndex((x) => x.sha === v.sha);
    const prev = versions[idx + 1];
    if (!prev) return run(async () => setDiff({ before: "", after: await yamlAt(v.sha), title: `${v.sha.slice(0, 7)}（初始版本）` }));
    showDiff(prev, v);
  };

  const compareSelected = () => {
    const va = versions.find((v) => v.sha === pick.a), vb = versions.find((v) => v.sha === pick.b);
    if (!va || !vb) return;
    const [older, newer] = versions.indexOf(va) > versions.indexOf(vb) ? [va, vb] : [vb, va];
    showDiff(older, newer);
  };

  const togglePick = (sha: string) =>
    setPick((p) => (p.a === sha ? { a: p.b, b: null } : p.b === sha ? { ...p, b: null } : p.a ? { a: p.a, b: sha } : { a: sha, b: null }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-4 text-xs text-dim">
        <span>存储：<span className="text-cyan">{backend === "github" ? "GitHub 私有仓库" : backend === "d1" ? "D1 数据库（本地）" : "…"}</span></span>
        <span>勾选两个版本可对比任意两版</span>
        {pick.a && pick.b && (
          <button onClick={compareSelected} className="rounded border border-cyan/60 px-3 py-1 text-cyan hover:bg-cyan/10">对比所选两版</button>
        )}
      </div>
      {err && <p className="text-pink">✗ {err}</p>}

      <ul className="rounded-lg border border-line">
        {versions.map((v, i) => {
          const [title, ...rest] = v.message.split("\n");
          return (
            <li key={v.sha} className="flex flex-wrap items-center gap-3 border-b border-line px-4 py-3 last:border-0">
              <input type="checkbox" checked={pick.a === v.sha || pick.b === v.sha} onChange={() => togglePick(v.sha)} title="选择以对比" />
              <span className={i === 0 ? "text-green" : "text-dim"}>●</span>
              <code className="text-amber">{v.sha.slice(0, 7)}</code>
              <span className="min-w-0 flex-1 text-fg">
                {title}
                {i === 0 && <span className="ml-2 rounded bg-green/10 px-1.5 text-xs text-green">HEAD</span>}
                {tags.filter((t) => t.sha === v.sha).map((t) => (
                  <span key={t.name} className="group ml-2 inline-flex items-center gap-1 rounded bg-cyan/10 px-1.5 text-xs text-cyan">
                    🏷 {t.name}
                    <button
                      title="删除命名版本"
                      className="hidden text-pink group-hover:inline"
                      onClick={() => confirm(`删除命名版本「${t.name}」？（版本内容本身不会删除）`) &&
                        run(() => api(`/api/admin/tags/${encodeURIComponent(t.name)}`, { method: "DELETE" }).then(load))}
                    >✕</button>
                  </span>
                ))}
                {rest.join("").trim() && <span className="ml-2 text-xs text-dim">{rest.join(" ").trim()}</span>}
              </span>
              <span className="text-xs text-dim">{v.author} · {fmt(v.date)}</span>
              <span className="flex gap-3 text-xs">
                <button onClick={() => showChange(v)} className="text-cyan hover:underline">改动</button>
                <a href={`/?ref=${v.sha}`} target="_blank" className="text-green hover:underline">预览</a>
                <button
                  onClick={() => {
                    const name = prompt("命名版本（如：投递-某公司-2026.12）");
                    if (name) run(() => api("/api/admin/tags", { json: { name, sha: v.sha } }).then(load));
                  }}
                  className="text-cyan hover:underline"
                >冻结</button>
                {i > 0 && (
                  <button
                    disabled={busy}
                    onClick={() => confirm(`回滚到 ${v.sha.slice(0, 7)}？\n会生成一个新版本，原有历史全部保留。`) &&
                      run(() => api("/api/admin/rollback", { json: { sha: v.sha } }).then(load))}
                    className="text-amber hover:underline disabled:opacity-50"
                  >回滚到此版</button>
                )}
              </span>
            </li>
          );
        })}
      </ul>

      {diff && (
        <div className="space-y-2">
          <div className="flex justify-between text-xs">
            <span className="text-cyan">差异：{diff.title}</span>
            <button onClick={() => setDiff(null)} className="text-dim hover:text-fg">✕ 关闭</button>
          </div>
          <DiffView before={diff.before} after={diff.after} />
        </div>
      )}
    </div>
  );
}
