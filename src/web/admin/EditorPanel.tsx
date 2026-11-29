import { useEffect, useState } from "react";
import { api } from "../api";
import DiffView from "./DiffView";

/** 手动编辑：直接改 YAML → 实时校验 → 预览改动 → 填写说明后发布为新版本 */
export default function EditorPanel() {
  const [base, setBase] = useState<{ yaml: string; sha: string } | null>(null);
  const [yaml, setYaml] = useState("");
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState<string[]>([]);
  const [mode, setMode] = useState<"edit" | "diff">("edit");
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<{ yaml: string; version: { sha: string } }>("/api/admin/resume").then((d) => {
      setBase({ yaml: d.yaml, sha: d.version.sha });
      setYaml(d.yaml);
      setErrors([]);
      setMode("edit");
    });
  useEffect(() => { load(); }, []);

  // 停止输入 600ms 后校验
  useEffect(() => {
    if (!base) return;
    const t = setTimeout(() => {
      api<{ ok: boolean; errors?: string[] }>("/api/admin/validate", { json: { yaml } }).then((r) => setErrors(r.ok ? [] : r.errors ?? []));
    }, 600);
    return () => clearTimeout(t);
  }, [yaml, base]);

  const dirty = base !== null && yaml !== base.yaml;

  const publish = async () => {
    setBusy(true);
    setStatus(null);
    try {
      const v = await api<{ sha: string }>("/api/admin/resume", { json: { yaml, message, baseSha: base?.sha } });
      setStatus({ ok: true, text: `已发布新版本 ${v.sha.slice(0, 7)}` });
      setMessage("");
      await load();
    } catch (e) {
      setStatus({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  if (!base) return <p className="text-dim caret">loading</p>;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <button onClick={() => setMode("edit")} className={mode === "edit" ? "text-green" : "text-dim hover:text-fg"}>编辑</button>
        <button onClick={() => setMode("diff")} disabled={!dirty} className={`${mode === "diff" ? "text-green" : "text-dim hover:text-fg"} disabled:opacity-40`}>
          预览改动
        </button>
        <span className="text-dim">基于版本 {base.sha.slice(0, 7)}</span>
        {dirty && <button onClick={() => confirm("放弃所有未发布的修改？") && setYaml(base.yaml)} className="text-pink hover:underline">放弃修改</button>}
        <span className="ml-auto">
          {errors.length ? <span className="text-pink">✗ {errors.length} 处校验错误</span> : <span className="text-green">✓ 校验通过</span>}
        </span>
      </div>

      {mode === "edit" ? (
        <textarea
          value={yaml}
          onChange={(e) => setYaml(e.target.value)}
          spellCheck={false}
          onKeyDown={(e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              const el = e.currentTarget, s = el.selectionStart;
              setYaml(yaml.slice(0, s) + "  " + yaml.slice(el.selectionEnd));
              requestAnimationFrame(() => el.setSelectionRange(s + 2, s + 2));
            }
          }}
          className="h-[60vh] w-full resize-y rounded-lg border border-line bg-[#06090d] p-4 text-xs leading-5 text-fg focus:border-green focus:outline-none"
        />
      ) : (
        <DiffView before={base.yaml} after={yaml} />
      )}

      {errors.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-pink/40 bg-pink/5 p-3 text-xs text-pink">
          {errors.map((e, i) => <li key={i}>• {e}</li>)}
        </ul>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <input
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="修改说明，如：fix(com): 修正错别字"
          className="min-w-0 flex-1 rounded border border-line bg-bg px-3 py-2 focus:border-green focus:outline-none"
        />
        <button
          onClick={publish}
          disabled={busy || !dirty || errors.length > 0 || !message.trim()}
          className="rounded border border-green/60 px-5 py-2 text-green hover:bg-green/10 disabled:opacity-40"
        >
          {busy ? "发布中…" : "发布新版本"}
        </button>
      </div>
      {status && <p className={status.ok ? "text-green" : "text-pink"}>{status.ok ? "✓" : "✗"} {status.text}</p>}
      <p className="text-xs text-dim"># 新增内容需在 sources 里登记来源，并在条目的 sources 中引用；手动编辑可使用 type: manual 的来源。</p>
    </div>
  );
}
