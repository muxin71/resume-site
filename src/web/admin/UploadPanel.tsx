import { useState } from "react";
import { api } from "../api";
import DiffView from "./DiffView";
import { extractText, fileToBase64 } from "./extractText";

type Issue = { level: "error" | "warn"; message: string };
type Result = { id: string; yaml: string; before: string; issues: Issue[]; blocking: boolean };

/** 上传整份简历：浏览器提取文字 → 模型逐字结构化 → 与原文逐条核对 → 预览对比 → 发布（原始文件一并存档） */
export default function UploadPanel() {
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [stage, setStage] = useState<"idle" | "extracting" | "extracted" | "structuring" | "review" | "done">("idle");
  const [result, setResult] = useState<Result | null>(null);
  const [yaml, setYaml] = useState("");
  const [view, setView] = useState<"diff" | "yaml">("diff");
  const [message, setMessage] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [showText, setShowText] = useState(false);

  const pick = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > 10 * 1024 * 1024) return setErr("文件不能超过 10MB");
    setErr(null);
    setFile(f);
    setResult(null);
    setStage("extracting");
    try {
      const t = await extractText(f);
      setText(t);
      setStage("extracted");
      setMessage(`import: 上传 ${f.name}`);
    } catch (e) {
      setErr((e as Error).message);
      setStage("idle");
    }
  };

  const structure = async () => {
    setStage("structuring");
    setErr(null);
    try {
      const r = await api<Result>("/api/admin/upload/structure", { json: { filename: file!.name, text } });
      setResult(r);
      setYaml(r.yaml);
      setStage("review");
    } catch (e) {
      setErr((e as Error).message);
      setStage("extracted");
    }
  };

  const recheck = async () => {
    setBusy(true);
    try {
      const r = await api<{ issues: Issue[]; blocking: boolean }>(`/api/admin/upload/${result!.id}/recheck`, { json: { yaml } });
      setResult({ ...result!, yaml, ...r });
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    setBusy(true);
    setErr(null);
    try {
      const fileBase64 = await fileToBase64(file!);
      await api(`/api/admin/upload/${result!.id}/publish`, { json: { message, fileBase64 } });
      setStage("done");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const errors = result?.issues.filter((i) => i.level === "error") ?? [];
  const warns = result?.issues.filter((i) => i.level === "warn") ?? [];
  const yamlDirty = result !== null && yaml !== result.yaml;

  return (
    <div className="space-y-5">
      <label className="block cursor-pointer rounded-lg border-2 border-dashed border-line p-8 text-center hover:border-green/60"
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); pick(e.dataTransfer.files[0]); }}>
        <input type="file" accept=".pdf,.docx,.md,.markdown,.txt" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
        <p className="text-green">{file ? `📄 ${file.name}` : "点击或拖入简历文件"}</p>
        <p className="mt-1 text-xs text-dim">PDF / Word(.docx) / Markdown / TXT，≤10MB。上传后将<span className="text-amber">整体替换</span>当前简历（旧版本仍可在版本记录中回滚）</p>
      </label>

      {stage === "extracting" && <p className="text-dim caret">正在提取文字</p>}

      {text && stage !== "idle" && stage !== "extracting" && (
        <div className="space-y-2">
          <div className="flex items-center gap-4 text-xs">
            <span className="text-dim">已提取 {text.length} 字</span>
            <button onClick={() => setShowText(!showText)} className="text-cyan hover:underline">{showText ? "收起原文" : "查看提取的原文"}</button>
          </div>
          {showText && <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg border border-line bg-bg p-3 text-xs text-fg/80">{text}</pre>}
          {stage === "extracted" && (
            <button onClick={structure} className="rounded border border-green/60 px-4 py-2 text-green hover:bg-green/10">开始结构化</button>
          )}
        </div>
      )}

      {stage === "structuring" && <p className="text-dim caret">模型正在逐字整理（较长的简历约需 1~3 分钟）</p>}

      {result && (stage === "review" || stage === "done") && (
        <div className="space-y-4">
          <div className="rounded-lg border border-line bg-panel p-4 text-xs">
            <p className={errors.length ? "text-pink" : "text-green"}>
              {errors.length ? `✗ ${errors.length} 处与原文不符，必须修正后才能发布` : "✓ 数字、技术名词、角色与原文核对一致"}
              {warns.length > 0 && <span className="ml-3 text-amber">⚠ {warns.length} 条提醒</span>}
            </p>
            <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
              {[...errors, ...warns].map((i, k) => (
                <li key={k} className={i.level === "error" ? "text-pink" : "text-amber"}>{i.level === "error" ? "✗" : "⚠"} {i.message}</li>
              ))}
            </ul>
          </div>

          <div className="flex gap-4 text-xs">
            <button onClick={() => setView("diff")} className={view === "diff" ? "text-green" : "text-dim hover:text-fg"}>与当前简历对比</button>
            <button onClick={() => setView("yaml")} className={view === "yaml" ? "text-green" : "text-dim hover:text-fg"}>查看/修正 YAML</button>
          </div>
          {view === "diff" ? <DiffView before={result.before} after={yaml} /> : (
            <textarea value={yaml} onChange={(e) => setYaml(e.target.value)} spellCheck={false}
              className="h-[50vh] w-full rounded-lg border border-line bg-[#06090d] p-3 text-xs leading-5 text-fg" />
          )}

          {stage === "review" ? (
            <div className="flex flex-wrap items-center gap-3">
              {yamlDirty && <button onClick={recheck} disabled={busy} className="rounded border border-cyan/60 px-3 py-2 text-cyan hover:bg-cyan/10">重新核对</button>}
              <input value={message} onChange={(e) => setMessage(e.target.value)} className="min-w-0 flex-1 rounded border border-line bg-bg px-3 py-2" placeholder="版本说明" />
              <button onClick={publish} disabled={busy || yamlDirty || result.blocking || !message.trim()}
                className="rounded border border-green/60 px-5 py-2 text-green hover:bg-green/10 disabled:opacity-40">
                {busy ? "发布中…" : "确认发布"}
              </button>
            </div>
          ) : (
            <p className="text-green">✓ 已发布为新版本，原始文件已存档到数据仓库 uploads/</p>
          )}
        </div>
      )}
      {err && <p className="text-pink">✗ {err}</p>}
    </div>
  );
}
