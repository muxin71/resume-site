import { useEffect, useState } from "react";
import { api } from "../api";

type ProviderStatus = {
  id: string; name: string; baseURL: string; keyEnv: string; models: string[]; console: string;
  configured: boolean; keyHint: string | null; keyFrom: "env" | "kv" | null;
};
type RoleSetting = { provider: string; model: string; thinking: boolean };
type Settings = { chat: RoleSetting; verify: RoleSetting; customBaseURL?: string };

const ROLES = [
  ["chat", "对话 · 追问 · 润色 · 文档结构化", "主力模型"],
  ["verify", "交叉审核", "建议选与主力不同厂商的模型，审核更独立"],
] as const;

/** 模型设置：切换厂商与模型；Key 只能写入/替换，永远不会回显明文 */
export default function ModelsPanel() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [providers, setProviders] = useState<ProviderStatus[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tests, setTests] = useState<Record<string, string>>({});
  const [keyInput, setKeyInput] = useState<Record<string, string>>({});

  const load = () =>
    api<{ settings: Settings; providers: ProviderStatus[] }>("/api/admin/llm").then((d) => {
      setSettings(d.settings);
      setProviders(d.providers);
    });
  useEffect(() => { load(); }, []);

  if (!settings) return <p className="text-dim caret">loading</p>;

  const flash = (ok: boolean, text: string) => { setMsg({ ok, text }); setTimeout(() => setMsg(null), 4000); };

  const save = async (next: Settings) => {
    setSettings(next);
    try {
      await api("/api/admin/llm", { method: "PUT", json: next });
      flash(true, "已保存，立即生效");
    } catch (e) {
      flash(false, (e as Error).message);
    }
  };

  const setRole = (role: "chat" | "verify", patch: Partial<RoleSetting>) => {
    const cur = settings[role];
    const next = { ...cur, ...patch };
    if (patch.provider && patch.provider !== cur.provider) next.model = providers.find((p) => p.id === patch.provider)?.models[0] ?? "";
    save({ ...settings, [role]: next });
  };

  const test = async (role: string) => {
    setTests((t) => ({ ...t, [role]: "测试中…" }));
    const r = await api<{ ok: boolean; ms?: number; error?: string; model?: string }>("/api/admin/llm/test", { json: { role } });
    setTests((t) => ({ ...t, [role]: r.ok ? `✓ 可用（${r.model}，${r.ms}ms）` : `✗ ${r.error}` }));
  };

  const saveKey = async (pid: string) => {
    try {
      await api(`/api/admin/llm/keys/${pid}`, { method: "PUT", json: { apiKey: keyInput[pid] } });
      setKeyInput((k) => ({ ...k, [pid]: "" }));
      flash(true, "Key 已加密保存");
      load();
    } catch (e) {
      flash(false, (e as Error).message);
    }
  };

  return (
    <div className="space-y-8">
      {msg && <p className={msg.ok ? "text-green" : "text-pink"}>{msg.ok ? "✓" : "✗"} {msg.text}</p>}

      <div className="grid gap-4 md:grid-cols-2">
        {ROLES.map(([role, title, hint]) => {
          const s = settings[role];
          const prov = providers.find((p) => p.id === s.provider);
          return (
            <div key={role} className="space-y-3 rounded-lg border border-line bg-panel p-5">
              <div>
                <div className="text-cyan">{title}</div>
                <div className="text-xs text-dim">{hint}</div>
              </div>
              <label className="block text-xs text-dim">厂商
                <select value={s.provider} onChange={(e) => setRole(role, { provider: e.target.value })}
                  className="mt-1 block w-full rounded border border-line bg-bg px-3 py-2 text-sm text-fg">
                  {providers.map((p) => (
                    <option key={p.id} value={p.id}>{p.name}{p.configured ? "" : "（未配置 Key）"}</option>
                  ))}
                </select>
              </label>
              <label className="block text-xs text-dim">模型（可从候选中选，也可手动输入）
                <input list={`models-${role}`} defaultValue={s.model} key={`${s.provider}-${s.model}`}
                  onBlur={(e) => e.target.value.trim() && e.target.value !== s.model && setRole(role, { model: e.target.value.trim() })}
                  className="mt-1 block w-full rounded border border-line bg-bg px-3 py-2 text-sm text-fg" />
                <datalist id={`models-${role}`}>{prov?.models.map((m) => <option key={m} value={m} />)}</datalist>
              </label>
              <label className="flex items-center gap-2 text-xs text-dim">
                <input type="checkbox" checked={s.thinking} onChange={(e) => setRole(role, { thinking: e.target.checked })} />
                深度思考（更守规矩、审核更严，但更慢；文档结构化始终关闭）
              </label>
              <div className="flex items-center gap-3 text-xs">
                <button onClick={() => test(role)} className="rounded border border-cyan/60 px-3 py-1 text-cyan hover:bg-cyan/10">测试连通</button>
                <span className={tests[role]?.startsWith("✓") ? "text-green" : tests[role]?.startsWith("✗") ? "text-pink" : "text-dim"}>{tests[role]}</span>
              </div>
            </div>
          );
        })}
      </div>

      {(settings.chat.provider === "custom" || settings.verify.provider === "custom") && (
        <label className="block rounded-lg border border-line bg-panel p-5 text-xs text-dim">自定义接口地址（OpenAI 兼容，到 /v1 为止）
          <input defaultValue={settings.customBaseURL} placeholder="https://example.com/v1"
            onBlur={(e) => save({ ...settings, customBaseURL: e.target.value.trim() })}
            className="mt-1 block w-full rounded border border-line bg-bg px-3 py-2 text-sm text-fg" />
        </label>
      )}

      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full text-left text-xs">
          <thead className="bg-panel text-dim">
            <tr>{["厂商", "Key 状态", "替换 Key（只写，不回显）", ""].map((h) => <th key={h} className="px-3 py-2 font-normal">{h}</th>)}</tr>
          </thead>
          <tbody>
            {providers.map((p) => (
              <tr key={p.id} className="border-t border-line">
                <td className="px-3 py-2">
                  <div className="text-fg">{p.name}</div>
                  {p.console && <a href={p.console} target="_blank" rel="noreferrer" className="text-dim hover:text-cyan">控制台 ↗</a>}
                </td>
                <td className="px-3 py-2">
                  {p.configured ? (
                    <span className="text-green">✓ 已配置 {p.keyHint} <span className="text-dim">（{p.keyFrom === "env" ? `环境变量 ${p.keyEnv}` : "后台加密存储"}）</span></span>
                  ) : <span className="text-dim">未配置</span>}
                </td>
                <td className="px-3 py-2">
                  <div className="flex gap-2">
                    <input type="password" autoComplete="off" value={keyInput[p.id] ?? ""} placeholder={p.keyFrom === "env" ? "环境变量优先，无需在此填写" : "粘贴 API Key"}
                      onChange={(e) => setKeyInput((k) => ({ ...k, [p.id]: e.target.value }))}
                      className="w-56 rounded border border-line bg-bg px-2 py-1" />
                    <button disabled={!keyInput[p.id]} onClick={() => saveKey(p.id)} className="text-cyan hover:underline disabled:opacity-40">保存</button>
                  </div>
                </td>
                <td className="px-3 py-2 text-right">
                  {p.keyFrom === "kv" && (
                    <button onClick={() => confirm(`删除 ${p.name} 的后台存储 Key？`) && api(`/api/admin/llm/keys/${p.id}`, { method: "DELETE" }).then(load)}
                      className="text-pink hover:underline">删除</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-dim"># Key 加密保存在服务端，网页只显示末 4 位；发给模型的内容会先把手机号、邮箱替换为占位符。</p>
    </div>
  );
}
