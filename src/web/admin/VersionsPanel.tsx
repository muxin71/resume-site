import { useEffect, useState } from "react";
import { api } from "../api";

type Version = { sha: string; parent: string | null; message: string; author: string; date: string };
type Tag = { name: string; sha: string; note: string | null; date: string };

const fmt = (iso: string) => new Date(iso).toLocaleString("zh-CN", { hour12: false });

/** 版本列表 + 冻结命名版本（对比/回滚在第 3 阶段补充） */
export default function VersionsPanel() {
  const [versions, setVersions] = useState<Version[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const load = () =>
    api<{ versions: Version[]; tags: Tag[] }>("/api/admin/versions").then((d) => {
      setVersions(d.versions);
      setTags(d.tags);
    });
  useEffect(() => { load(); }, []);

  const freeze = async (sha: string) => {
    const name = prompt("命名版本（如：投递-某公司-2026.12）");
    if (!name) return;
    setErr(null);
    try {
      await api("/api/admin/tags", { json: { name, sha } });
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  return (
    <div className="space-y-4">
      {err && <p className="text-pink">✗ {err}</p>}
      <ul className="rounded-lg border border-line">
        {versions.map((v, i) => (
          <li key={v.sha} className="flex flex-wrap items-center gap-4 border-b border-line px-4 py-3 last:border-0">
            <span className={i === 0 ? "text-green" : "text-dim"}>●</span>
            <code className="text-amber">{v.sha.slice(0, 7)}</code>
            <span className="flex-1 text-fg">
              {v.message}
              {i === 0 && <span className="ml-2 rounded bg-green/10 px-1.5 text-xs text-green">HEAD</span>}
              {tags.filter((t) => t.sha === v.sha).map((t) => (
                <span key={t.name} className="ml-2 rounded bg-cyan/10 px-1.5 text-xs text-cyan">🏷 {t.name}</span>
              ))}
            </span>
            <span className="text-xs text-dim">{v.author} · {fmt(v.date)}</span>
            <button onClick={() => freeze(v.sha)} className="text-xs text-cyan hover:underline">冻结为命名版本</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
