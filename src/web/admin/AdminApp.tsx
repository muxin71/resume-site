import { useEffect, useState } from "react";
import { api } from "../api";
import KeysPanel from "./KeysPanel";
import VersionsPanel from "./VersionsPanel";
import EditorPanel from "./EditorPanel";
import AssistantPanel from "./AssistantPanel";
import UploadPanel from "./UploadPanel";
import ModelsPanel from "./ModelsPanel";

const TABS = [
  ["assistant", "简历助手"],
  ["upload", "上传文档"],
  ["versions", "版本记录"],
  ["editor", "手动编辑"],
  ["keys", "访客密钥"],
  ["models", "模型设置"],
] as const;
type Tab = (typeof TABS)[number][0];

export default function AdminApp() {
  // 默认打开简历助手
  const [authed, setAuthed] = useState<boolean | null>(null);
  const [tab, setTab] = useState<Tab>("assistant");

  useEffect(() => {
    api("/api/admin/me").then(() => setAuthed(true)).catch(() => setAuthed(false));
  }, []);

  if (authed === null) return <div className="min-h-screen grid place-items-center font-mono text-dim"><span className="caret">loading</span></div>;
  if (!authed) return <Login onOk={() => setAuthed(true)} />;

  return (
    <div className="min-h-screen font-mono text-sm">
      <header className="border-b border-line bg-panel">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-6 px-5 py-3">
          <span className="text-green">~/resume/admin</span>
          <nav className="flex gap-1">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className={`rounded px-3 py-1 ${tab === id ? "bg-green/10 text-green" : "text-dim hover:text-fg"}`}
              >
                {label}
              </button>
            ))}
          </nav>
          <div className="ml-auto flex gap-4 text-xs">
            <a href="/" target="_blank" className="text-green hover:underline">预览简历 ↗</a>
            <button
              onClick={() => api("/api/admin/logout", { method: "POST" }).then(() => setAuthed(false))}
              className="text-dim hover:text-pink"
            >
              退出
            </button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-5 py-8">
        {tab === "keys" && <KeysPanel />}
        {tab === "versions" && <VersionsPanel />}
        {tab === "editor" && <EditorPanel />}
        {tab === "assistant" && <AssistantPanel />}
        {tab === "upload" && <UploadPanel />}
        {tab === "models" && <ModelsPanel />}
      </main>
    </div>
  );
}

function Login({ onOk }: { onOk: () => void }) {
  const [password, setPassword] = useState("");
  const [totp, setTotp] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    try {
      await api("/api/admin/login", { json: { password, totp } });
      onOk();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid-bg grid min-h-screen place-items-center px-4 font-mono text-sm">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-lg border border-line bg-panel p-6">
        <p className="text-green">$ sudo -i</p>
        <input
          type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="password"
          autoComplete="current-password"
          className="w-full rounded border border-line bg-bg px-3 py-2 focus:border-green focus:outline-none"
        />
        <input
          value={totp} onChange={(e) => setTotp(e.target.value.replace(/\D/g, "").slice(0, 6))} placeholder="6 位动态验证码"
          inputMode="numeric" autoComplete="one-time-code"
          className="w-full rounded border border-line bg-bg px-3 py-2 tracking-[0.4em] focus:border-green focus:outline-none"
        />
        <button disabled={busy} className="w-full rounded border border-green/60 py-2 text-green hover:bg-green/10 disabled:opacity-50">
          {busy ? "verifying…" : "login"}
        </button>
        {err && <p className="text-pink">✗ {err}</p>}
      </form>
    </main>
  );
}
