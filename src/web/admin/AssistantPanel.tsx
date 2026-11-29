import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import DiffView from "./DiffView";

type Issue = { op: number; level: "error" | "warn"; message: string };
type Op = Record<string, unknown> & { op: string; text?: string; value?: string; label?: string; evidence?: string[]; reason?: string };
type Proposal = { summary: string; ops: Op[]; issues: Issue[]; yaml: string; descriptions: string[]; blocking: boolean; baseSha: string };
type Msg = { id?: number; role: "user" | "assistant"; content: string; created_at?: string };
type Session = { id: string; title: string | null; status: string; updated_at: string; published_sha: string | null };

const STATUS: Record<string, [string, string]> = {
  open: ["进行中", "text-green"], published: ["已发布", "text-cyan"], discarded: ["已丢弃", "text-dim"],
};

export default function AssistantPanel() {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [current, setCurrent] = useState<{ id: string; status: string } | null>(null);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const end = useRef<HTMLDivElement>(null);

  const loadSessions = () => api<{ sessions: Session[] }>("/api/admin/assistant/sessions").then((d) => setSessions(d.sessions));
  const open = async (id: string) => {
    const d = await api<{ session: Session; messages: Msg[]; proposal: Proposal | null }>(`/api/admin/assistant/sessions/${id}`);
    setCurrent({ id, status: d.session.status });
    setMsgs(d.messages);
    setProposal(d.proposal);
    setErr(null);
  };
  const newSession = async () => {
    const { id } = await api<{ id: string }>("/api/admin/assistant/sessions", { json: {} });
    setCurrent({ id, status: "open" });
    setMsgs([]);
    setProposal(null);
    loadSessions();
  };

  useEffect(() => { loadSessions(); }, []);
  useEffect(() => end.current?.scrollIntoView({ behavior: "smooth" }), [msgs, busy]);

  const send = async () => {
    const text = input.trim();
    if (!text || busy) return;
    let sid = current?.id;
    if (!sid) {
      sid = (await api<{ id: string }>("/api/admin/assistant/sessions", { json: {} })).id;
      setCurrent({ id: sid, status: "open" });
    }
    setInput("");
    setMsgs((m) => [...m, { role: "user", content: text }]);
    setBusy(true);
    setErr(null);
    try {
      const r = await api<{ reply: string; proposal: Proposal | null }>(`/api/admin/assistant/sessions/${sid}/messages`, { json: { content: text } });
      setMsgs((m) => [...m, { role: "assistant", content: r.reply || "（已生成修改方案，请在右侧确认）" }]);
      if (r.proposal) setProposal(r.proposal);
      loadSessions();
    } catch (e) {
      setErr(`${(e as Error).message}（你的原话已保存，可以直接重发或继续补充）`);
    } finally {
      setBusy(false);
    }
  };

  const readOnly = current?.status !== undefined && current.status !== "open";

  return (
    <div className="grid gap-5 lg:grid-cols-[200px_minmax(0,1fr)_minmax(0,1fr)]">
      {/* 会话列表 */}
      <aside className="space-y-2">
        <button onClick={newSession} className="w-full rounded border border-green/60 py-1.5 text-green hover:bg-green/10">+ 新对话</button>
        <ul className="max-h-[70vh] space-y-1 overflow-y-auto text-xs">
          {sessions.map((s) => (
            <li key={s.id}>
              <button onClick={() => open(s.id)}
                className={`w-full rounded px-2 py-1.5 text-left hover:bg-white/5 ${current?.id === s.id ? "bg-white/5" : ""}`}>
                <div className="truncate text-fg">{s.title ?? "（空对话）"}</div>
                <div className="flex justify-between text-dim">
                  <span className={STATUS[s.status]?.[1]}>{STATUS[s.status]?.[0]}</span>
                  <span>{s.updated_at.slice(5, 16).replace("T", " ")}</span>
                </div>
              </button>
            </li>
          ))}
        </ul>
      </aside>

      {/* 对话 */}
      <section className="flex h-[75vh] flex-col rounded-lg border border-line bg-panel">
        <div className="flex-1 space-y-4 overflow-y-auto p-4">
          {msgs.length === 0 && (
            <div className="space-y-2 text-xs leading-6 text-dim">
              <p className="text-cyan"># 简历助手</p>
              <p>告诉我你最近做了什么工作，我会追问细节，再帮你写成简历条目。</p>
              <p>例：“最近在做 AIOS 记忆中心的多 Agent 并发检索优化”</p>
              <p className="text-amber">原则：只写你说过的事实。没测过的数字可以回答“跳过”，我不会补。</p>
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={m.role === "user" ? "flex justify-end" : ""}>
              <div className={`max-w-[90%] whitespace-pre-wrap rounded-lg px-3 py-2 text-sm leading-6 ${
                m.role === "user" ? "bg-green/10 text-fg" : "border border-line bg-bg text-fg/90"}`}>
                {m.content}
              </div>
            </div>
          ))}
          {busy && <p className="text-xs text-dim caret">思考中（深度思考约 10~30 秒）</p>}
          {err && <p className="text-xs text-pink">✗ {err}</p>}
          <div ref={end} />
        </div>
        {readOnly ? (
          <p className="border-t border-line p-3 text-center text-xs text-dim">该对话已{STATUS[current!.status]?.[0]}，如需继续请新建对话</p>
        ) : (
          <div className="border-t border-line p-3">
            <textarea value={input} onChange={(e) => setInput(e.target.value)} rows={3} disabled={busy}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}
              placeholder="描述你最近的工作，或回答上面的问题…（Ctrl+Enter 发送）"
              className="w-full resize-none rounded border border-line bg-bg px-3 py-2 text-sm focus:border-green focus:outline-none" />
            <div className="mt-2 flex justify-between text-xs">
              <span className="text-dim">原话会逐字存档，作为简历内容的依据</span>
              <button onClick={send} disabled={busy || !input.trim()} className="rounded border border-green/60 px-4 py-1 text-green hover:bg-green/10 disabled:opacity-40">发送</button>
            </div>
          </div>
        )}
      </section>

      {/* 修改方案 */}
      <section>
        {proposal && current ? (
          <ProposalReview key={proposal.yaml + proposal.issues.length} sid={current.id} initial={proposal} readOnly={readOnly}
            onPublished={() => { open(current.id); loadSessions(); }} />
        ) : (
          <div className="rounded-lg border border-dashed border-line p-6 text-xs leading-6 text-dim">
            <p># 修改方案会显示在这里</p>
            <p>每条内容都标注依据（你的原话），并经过两道核对：</p>
            <p>① 程序逐个核对数字、技术名词、角色动词</p>
            <p>② 审核模型逐句判断是否有依据</p>
            <p>有任何问题都不能发布，需要修改或补充原话。</p>
          </div>
        )}
      </section>
    </div>
  );
}

function ProposalReview({ sid, initial, readOnly, onPublished }: { sid: string; initial: Proposal; readOnly: boolean; onPublished: () => void }) {
  const [p, setP] = useState(initial);
  const [ops, setOps] = useState<Op[]>(initial.ops);
  const [summary, setSummary] = useState(initial.summary);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<"" | "recheck" | "publish">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [diff, setDiff] = useState<string | null>(null);

  const edit = (i: number, patch: Partial<Op>) => { setOps((o) => o.map((x, j) => (j === i ? { ...x, ...patch } : x))); setDirty(true); };
  const drop = (i: number) => { setOps((o) => o.filter((_, j) => j !== i)); setDirty(true); };

  const recheck = async () => {
    setBusy("recheck");
    setMsg(null);
    try {
      const r = await api<{ proposal: Proposal }>(`/api/admin/assistant/sessions/${sid}/recheck`, { json: { ops, summary } });
      setP(r.proposal);
      setOps(r.proposal.ops);
      setDirty(false);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy("");
    }
  };

  const publish = async () => {
    setBusy("publish");
    setMsg(null);
    try {
      const r = await api<{ version: { sha: string } }>(`/api/admin/assistant/sessions/${sid}/publish`, { json: {} });
      setMsg({ ok: true, text: `已发布新版本 ${r.version.sha.slice(0, 7)}，原话已存入工作日志` });
      onPublished();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy("");
    }
  };

  const showDiff = async () => {
    if (diff !== null) return setDiff(null);
    setDiff((await api<{ yaml: string }>("/api/admin/resume")).yaml);
  };

  const globalIssues = p.issues.filter((i) => i.op < 0);
  const errors = p.issues.filter((i) => i.level === "error").length;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <span className="text-cyan">修改方案</span>
        <span className="text-xs">{dirty ? <span className="text-amber">已修改，请重新核对</span>
          : errors ? <span className="text-pink">✗ {errors} 个问题需解决</span> : <span className="text-green">✓ 核对通过</span>}</span>
      </div>
      <input value={summary} disabled={readOnly} onChange={(e) => { setSummary(e.target.value); setDirty(true); }}
        className="w-full rounded border border-line bg-bg px-3 py-1.5 text-xs text-fg" title="版本说明" />

      {globalIssues.map((i, k) => (
        <p key={k} className={`text-xs ${i.level === "error" ? "text-pink" : "text-amber"}`}>{i.level === "error" ? "✗" : "⚠"} {i.message}</p>
      ))}

      {ops.map((o, i) => {
        const iss = dirty ? [] : p.issues.filter((x) => x.op === i);
        return (
          <div key={i} className={`space-y-2 rounded-lg border p-3 ${iss.some((x) => x.level === "error") ? "border-pink/50" : "border-line"} bg-panel`}>
            <div className="flex justify-between text-xs">
              <span className="text-violet">{p.descriptions[i] ?? o.op}</span>
              {!readOnly && <button onClick={() => drop(i)} className="text-dim hover:text-pink" title="不要这一项">✕</button>}
            </div>
            {typeof o.text === "string" && (
              <textarea value={o.text} disabled={readOnly} rows={3} onChange={(e) => edit(i, { text: e.target.value })}
                className="w-full resize-y rounded border border-line bg-bg px-2 py-1.5 text-sm leading-6 text-fg" />
            )}
            {o.op === "add_highlight" && (
              <div className="flex gap-2">
                <input value={o.value} disabled={readOnly} onChange={(e) => edit(i, { value: e.target.value })} className="w-28 rounded border border-line bg-bg px-2 py-1 text-sm" />
                <input value={o.label} disabled={readOnly} onChange={(e) => edit(i, { label: e.target.value })} className="flex-1 rounded border border-line bg-bg px-2 py-1 text-sm" />
              </div>
            )}
            {o.op === "add_work" && <pre className="overflow-x-auto rounded bg-bg p-2 text-xs">{JSON.stringify(o.work, null, 2)}</pre>}
            {o.op === "remove_bullet" && <p className="text-xs text-amber">删除理由：{o.reason}</p>}
            {o.evidence?.map((e, k) => <p key={k} className="text-xs text-dim">📎 「{e}」</p>)}
            {iss.map((x, k) => (
              <p key={k} className={`text-xs ${x.level === "error" ? "text-pink" : "text-amber"}`}>{x.level === "error" ? "✗" : "⚠"} {x.message}</p>
            ))}
          </div>
        );
      })}

      {!readOnly && (
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={recheck} disabled={!!busy || ops.length === 0} className="rounded border border-cyan/60 px-3 py-1.5 text-xs text-cyan hover:bg-cyan/10 disabled:opacity-40">
            {busy === "recheck" ? "核对中…" : "重新核对"}
          </button>
          <button onClick={publish} disabled={!!busy || dirty || p.blocking || ops.length === 0}
            className="rounded border border-green/60 px-4 py-1.5 text-xs text-green hover:bg-green/10 disabled:opacity-40">
            {busy === "publish" ? "发布中…" : "确认发布"}
          </button>
          <button onClick={showDiff} className="text-xs text-dim hover:text-fg">{diff === null ? "查看完整改动" : "收起改动"}</button>
        </div>
      )}
      {msg && <p className={`text-xs ${msg.ok ? "text-green" : "text-pink"}`}>{msg.ok ? "✓" : "✗"} {msg.text}</p>}
      {p.blocking && !dirty && !readOnly && (
        <p className="text-xs text-dim"># 修改有问题的文本，或删除该项，或在左侧补充原话后让助手重新生成</p>
      )}
      {diff !== null && p.yaml && <DiffView before={diff} after={p.yaml} />}
    </div>
  );
}
