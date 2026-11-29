import { useEffect, useState } from "react";
import { api } from "../api";

type KeyRow = {
  id: string; label: string; key_hint: string; version_ref: string | null; show_phone: number;
  expires_at: string | null; revoked: number; created_at: string; last_used_at: string | null; view_count: number;
};
type Log = { at: string; event: string; country: string | null; city: string | null; ua: string };
type Tag = { name: string; sha: string };

const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("zh-CN", { hour12: false }) : "—");

export default function KeysPanel() {
  const [keys, setKeys] = useState<KeyRow[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [form, setForm] = useState({ label: "", versionRef: "", showPhone: false, expiresInDays: "30" });
  const [created, setCreated] = useState<{ key: string; link: string } | null>(null);
  const [logsFor, setLogsFor] = useState<{ id: string; logs: Log[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = () => {
    api<{ keys: KeyRow[] }>("/api/admin/keys").then((d) => setKeys(d.keys));
    api<{ tags: Tag[] }>("/api/admin/versions").then((d) => setTags(d.tags));
  };
  useEffect(load, []);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr(null);
    try {
      const r = await api<{ key: string; link: string }>("/api/admin/keys", {
        json: {
          label: form.label,
          versionRef: form.versionRef || null,
          showPhone: form.showPhone,
          expiresInDays: form.expiresInDays ? Number(form.expiresInDays) : null,
        },
      });
      setCreated(r);
      setForm({ ...form, label: "" });
      load();
    } catch (e) {
      setErr((e as Error).message);
    }
  };

  const status = (k: KeyRow) =>
    k.revoked ? <span className="text-pink">已作废</span>
    : k.expires_at && new Date(k.expires_at) < new Date() ? <span className="text-amber">已过期</span>
    : <span className="text-green">有效</span>;

  return (
    <div className="space-y-8">
      <form onSubmit={create} className="grid gap-3 rounded-lg border border-line bg-panel p-5 md:grid-cols-[2fr_1.5fr_1fr_auto_auto]">
        <input required value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })}
          placeholder="给谁的？如：某公司-内推" className="rounded border border-line bg-bg px-3 py-2 focus:border-green focus:outline-none" />
        <select value={form.versionRef} onChange={(e) => setForm({ ...form, versionRef: e.target.value })}
          className="rounded border border-line bg-bg px-3 py-2">
          <option value="">始终显示最新版本</option>
          {tags.map((t) => <option key={t.name} value={t.name}>冻结版本：{t.name}</option>)}
        </select>
        <select value={form.expiresInDays} onChange={(e) => setForm({ ...form, expiresInDays: e.target.value })}
          className="rounded border border-line bg-bg px-3 py-2">
          <option value="7">7 天有效</option>
          <option value="30">30 天有效</option>
          <option value="90">90 天有效</option>
          <option value="">永不过期</option>
        </select>
        <label className="flex items-center gap-2 text-dim">
          <input type="checkbox" checked={form.showPhone} onChange={(e) => setForm({ ...form, showPhone: e.target.checked })} />
          显示手机号
        </label>
        <button className="rounded border border-green/60 px-4 py-2 text-green hover:bg-green/10">生成密钥</button>
        {err && <p className="text-pink md:col-span-5">✗ {err}</p>}
      </form>

      {created && (
        <div className="rounded-lg border border-amber/60 bg-amber/5 p-5">
          <p className="text-amber">⚠ 密钥只显示这一次，请立即复制发给对方：</p>
          <CopyRow label="直达链接" value={created.link} />
          <CopyRow label="密钥" value={created.key} />
          <button onClick={() => setCreated(null)} className="mt-3 text-xs text-dim hover:text-fg">我已保存，关闭</button>
        </div>
      )}

      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-left text-xs">
          <thead className="bg-panel text-dim">
            <tr>
              {["对象", "密钥", "版本", "手机号", "状态", "到期", "打开/浏览", "最近访问", ""].map((h) => (
                <th key={h} className="px-3 py-2 font-normal">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k.id} className="border-t border-line">
                <td className="px-3 py-2 text-fg">{k.label}</td>
                <td className="px-3 py-2 text-dim">…{k.key_hint}</td>
                <td className="px-3 py-2">{k.version_ref ?? <span className="text-dim">最新</span>}</td>
                <td className="px-3 py-2">{k.show_phone ? "显示" : <span className="text-dim">隐藏</span>}</td>
                <td className="px-3 py-2">{status(k)}</td>
                <td className="px-3 py-2 text-dim">{k.expires_at ? fmt(k.expires_at) : "永久"}</td>
                <td className="px-3 py-2">{k.view_count}</td>
                <td className="px-3 py-2 text-dim">{fmt(k.last_used_at)}</td>
                <td className="space-x-3 px-3 py-2 text-right">
                  <button className="text-cyan hover:underline"
                    onClick={() => api<{ logs: Log[] }>(`/api/admin/keys/${k.id}/logs`).then((d) => setLogsFor({ id: k.id, logs: d.logs }))}>
                    日志
                  </button>
                  {!k.revoked && (
                    <button className="text-pink hover:underline"
                      onClick={() => confirm(`作废「${k.label}」的密钥？对方将立即无法访问。`) &&
                        api(`/api/admin/keys/${k.id}/revoke`, { method: "POST" }).then(load)}>
                      作废
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {keys.length === 0 && (
              <tr><td colSpan={9} className="px-3 py-6 text-center text-dim">还没有密钥</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {logsFor && (
        <div className="rounded-lg border border-line bg-panel p-5">
          <div className="mb-3 flex justify-between">
            <span className="text-cyan">访问日志 · {keys.find((k) => k.id === logsFor.id)?.label}</span>
            <button onClick={() => setLogsFor(null)} className="text-dim hover:text-fg">✕</button>
          </div>
          <ul className="space-y-1 text-xs">
            {logsFor.logs.map((l, i) => (
              <li key={i} className="flex gap-4">
                <span className="text-dim">{fmt(l.at)}</span>
                <span className={l.event === "open" ? "text-green" : "text-fg"}>{l.event === "open" ? "打开链接" : "浏览简历"}</span>
                <span className="text-dim">{[l.country, l.city].filter(Boolean).join(" ") || "—"}</span>
                <span className="truncate text-dim/60">{l.ua}</span>
              </li>
            ))}
            {logsFor.logs.length === 0 && <li className="text-dim">暂无访问</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [ok, setOk] = useState(false);
  return (
    <div className="mt-3 flex items-center gap-3">
      <span className="w-16 text-dim">{label}</span>
      <code className="flex-1 break-all rounded bg-bg px-3 py-1.5 text-fg">{value}</code>
      <button
        onClick={() => navigator.clipboard.writeText(value).then(() => { setOk(true); setTimeout(() => setOk(false), 1500); })}
        className="text-cyan hover:text-green"
      >
        {ok ? "✓ 已复制" : "复制"}
      </button>
    </div>
  );
}
