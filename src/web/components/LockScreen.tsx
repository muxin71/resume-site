import { useEffect, useRef, useState } from "react";
import { api } from "../api";

/** 无密钥访客：只展示邮箱，并提示通过邮箱联系 */
export default function LockScreen({ onUnlocked }: { onUnlocked: () => void }) {
  const [email, setEmail] = useState<string | null>(null);
  const [key, setKey] = useState("");
  const [err, setErr] = useState<string | null>(
    new URLSearchParams(location.search).has("invalid") ? "链接中的密钥无效或已过期" : null,
  );
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    api<{ email: string }>("/api/public").then((d) => setEmail(d.email)).catch(() => {});
    inputRef.current?.focus();
    if (location.search) history.replaceState(null, "", "/");
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!key.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await api("/api/unlock", { json: { key } });
      onUnlocked();
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="min-h-screen grid-bg grid place-items-center px-4 font-mono">
      <div className="w-full max-w-xl rounded-lg border border-line bg-panel/90 shadow-2xl">
        <div className="flex items-center gap-2 border-b border-line px-4 py-2">
          <span className="h-3 w-3 rounded-full bg-pink/80" />
          <span className="h-3 w-3 rounded-full bg-amber/80" />
          <span className="h-3 w-3 rounded-full bg-green/80" />
          <span className="ml-3 text-xs text-dim">~/resume — locked</span>
        </div>
        <div className="space-y-4 p-6 text-sm leading-7">
          <p>
            <span className="text-green">$</span> cat resume.yaml
          </p>
          <p className="text-pink">Permission denied: 该简历需要访问密钥</p>
          <p>
            <span className="text-green">$</span> cat contact
          </p>
          <p className="pl-4">
            <span className="text-dim">email:</span>{" "}
            {email ? (
              <a className="text-cyan underline decoration-dotted underline-offset-4 hover:text-green" href={`mailto:${email}`}>
                {email}
              </a>
            ) : (
              <span className="text-dim caret" />
            )}
          </p>
          <p className="text-dim"># 如需查看完整简历，欢迎通过邮箱联系我获取访问密钥。</p>

          <form onSubmit={submit} className="pt-2">
            <label className="flex items-center gap-2">
              <span className="text-green">$</span>
              <span className="shrink-0">unlock</span>
              <input
                ref={inputRef}
                value={key}
                onChange={(e) => setKey(e.target.value)}
                placeholder="XXXXXX-XXXXXX-XXXXXX-XXXXXX"
                autoComplete="off"
                spellCheck={false}
                className="min-w-0 flex-1 border-b border-line bg-transparent px-1 py-0.5 uppercase tracking-wider text-fg placeholder:text-dim/50 focus:border-green focus:outline-none"
              />
              <button disabled={busy} className="rounded border border-green/50 px-3 py-0.5 text-green hover:bg-green/10 disabled:opacity-50">
                {busy ? "…" : "↵"}
              </button>
            </label>
            {err && <p className="mt-3 text-pink">✗ {err}</p>}
          </form>
        </div>
      </div>
    </main>
  );
}
