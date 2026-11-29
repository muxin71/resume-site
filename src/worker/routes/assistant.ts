import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, Env } from "../env";
import { getStore } from "../store";
import { parseResume } from "../view";
import { randomId } from "../crypto";
import { runTurn, buildProposal, finalCheck, userCorpus, type Proposal } from "../assistant/engine";
import { describeOp, type Op } from "../../shared/ops";
import { hasBlocking } from "../../shared/factcheck";
import { LlmError } from "../llm/client";

export const assistantRoutes = new Hono<AppEnv>();

type SessionRow = {
  id: string; kind: string; title: string | null; status: string; created_at: string; updated_at: string;
  proposal_json: string | null; published_sha: string | null;
};
type MsgRow = { id: number; role: string; content: string; meta_json: string | null; created_at: string };

const now = () => new Date().toISOString();

/** 每个会话对应一条事实来源 + 一个 journal 文件 */
export function journalRef(sid: string, createdAt: string) {
  const d = createdAt.slice(0, 10);
  return {
    sourceId: `j-${d.replace(/-/g, "")}-${sid.slice(0, 6)}`,
    path: `journal/${d}-${sid.slice(0, 6)}.md`,
    source: { type: "journal" as const, title: `简历助手对话 ${d}`, date: d, file: `journal/${d}-${sid.slice(0, 6)}.md` },
  };
}

async function loadSession(env: Env, id: string) {
  const s = await env.DB.prepare("SELECT * FROM assistant_sessions WHERE id=?").bind(id).first<SessionRow>();
  if (!s) return null;
  const msgs = await env.DB.prepare("SELECT id,role,content,meta_json,created_at FROM assistant_messages WHERE session_id=? ORDER BY id")
    .bind(id).all<MsgRow>();
  return { s, msgs: msgs.results };
}

function present(resumeForDesc: ReturnType<typeof parseResume> | null, p: Proposal | null) {
  if (!p) return null;
  return {
    ...p,
    descriptions: resumeForDesc ? p.ops.map((o) => describeOp(o, resumeForDesc)) : [],
    blocking: hasBlocking(p.issues),
  };
}

async function headResume(env: Env) {
  const head = await getStore(env).read("HEAD");
  if (!head) throw new Error("简历尚未初始化");
  return { head, resume: parseResume(head.yaml) };
}

// ---------- 会话 ----------
assistantRoutes.get("/sessions", async (c) => {
  const r = await c.env.DB.prepare(
    "SELECT id,kind,title,status,created_at,updated_at,published_sha FROM assistant_sessions WHERE kind='chat' ORDER BY updated_at DESC LIMIT 50",
  ).all();
  return c.json({ sessions: r.results });
});

assistantRoutes.post("/sessions", async (c) => {
  const id = randomId(16);
  const t = now();
  await c.env.DB.prepare("INSERT INTO assistant_sessions (id,kind,status,created_at,updated_at) VALUES (?,?,?,?,?)")
    .bind(id, "chat", "open", t, t).run();
  return c.json({ id });
});

assistantRoutes.get("/sessions/:id", async (c) => {
  const data = await loadSession(c.env, c.req.param("id"));
  if (!data) return c.json({ error: "会话不存在" }, 404);
  const proposal = data.s.proposal_json ? (JSON.parse(data.s.proposal_json) as Proposal) : null;
  const { resume } = proposal ? await headResume(c.env) : { resume: null };
  return c.json({
    session: { ...data.s, proposal_json: undefined },
    messages: data.msgs.map((m) => ({ ...m, meta: m.meta_json ? JSON.parse(m.meta_json) : null, meta_json: undefined })),
    proposal: present(resume, proposal),
  });
});

/** 发送一条消息：原话立即落库 → 模型追问或给出方案 → 方案经过核对后返回 */
assistantRoutes.post("/sessions/:id/messages", async (c) => {
  const sid = c.req.param("id");
  const body = z.object({ content: z.string().trim().min(1).max(4000) }).safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "消息不能为空，且不超过 4000 字" }, 400);
  const data = await loadSession(c.env, sid);
  if (!data) return c.json({ error: "会话不存在" }, 404);
  if (data.s.status !== "open") return c.json({ error: "会话已结束，请新建对话" }, 400);

  const t = now();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO assistant_messages (session_id,role,content,created_at) VALUES (?,?,?,?)").bind(sid, "user", body.data.content, t),
    c.env.DB.prepare("UPDATE assistant_sessions SET updated_at=?, title=COALESCE(title, ?) WHERE id=?").bind(t, body.data.content.slice(0, 40), sid),
  ]);
  const history = [...data.msgs, { role: "user", content: body.data.content }];

  const { head, resume } = await headResume(c.env);
  let turn;
  try {
    turn = await runTurn(c.env, resume, history);
  } catch (e) {
    if (e instanceof LlmError) return c.json({ error: e.message, saved: true }, 502);
    throw e;
  }

  let proposal: Proposal | null = null;
  if (turn.action === "propose" && turn.proposal) {
    const ref = journalRef(sid, data.s.created_at);
    proposal = await buildProposal(c.env, resume, head.meta.sha, turn.proposal.summary, turn.proposal.operations, userCorpus(history), ref.sourceId, ref.source);
  }

  const replyText = [turn.reply, ...turn.questions.map((q, i) => `${i + 1}. ${q}`)].filter(Boolean).join("\n");
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO assistant_messages (session_id,role,content,meta_json,created_at) VALUES (?,?,?,?,?)")
      .bind(sid, "assistant", replyText || "（已生成修改方案）", JSON.stringify({ action: turn.action, questions: turn.questions }), now()),
    c.env.DB.prepare("UPDATE assistant_sessions SET proposal_json=?, updated_at=? WHERE id=?")
      .bind(proposal ? JSON.stringify(proposal) : data.s.proposal_json, now(), sid),
  ]);
  return c.json({ reply: replyText, action: turn.action, questions: turn.questions, proposal: present(resume, proposal) });
});

/** 用户在确认界面手动修改了方案文本 → 重新核对 */
const OpsInput = z.object({ ops: z.array(z.any()).min(1).max(30), summary: z.string().trim().min(1).max(200) });

assistantRoutes.post("/sessions/:id/recheck", async (c) => {
  const sid = c.req.param("id");
  const body = OpsInput.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "参数错误" }, 400);
  const data = await loadSession(c.env, sid);
  if (!data || data.s.status !== "open") return c.json({ error: "会话不存在或已结束" }, 404);
  const { head, resume } = await headResume(c.env);
  const ref = journalRef(sid, data.s.created_at);
  const proposal = await buildProposal(c.env, resume, head.meta.sha, body.data.summary, body.data.ops as Op[], userCorpus(data.msgs), ref.sourceId, ref.source);
  await c.env.DB.prepare("UPDATE assistant_sessions SET proposal_json=?, updated_at=? WHERE id=?").bind(JSON.stringify(proposal), now(), sid).run();
  return c.json({ proposal: present(resume, proposal) });
});

/** 发布：服务端重新做确定性核对 + 结构校验，原话与简历修改在同一次提交中入库 */
assistantRoutes.post("/sessions/:id/publish", async (c) => {
  const sid = c.req.param("id");
  const data = await loadSession(c.env, sid);
  if (!data || data.s.status !== "open" || !data.s.proposal_json) return c.json({ error: "没有待发布的方案" }, 400);
  const proposal = JSON.parse(data.s.proposal_json) as Proposal;
  if (hasBlocking(proposal.issues)) return c.json({ error: "方案仍有未解决的核对问题，不能发布" }, 422);

  const store = getStore(c.env);
  const { head, resume } = await headResume(c.env);
  if (head.meta.sha !== proposal.baseSha) return c.json({ error: "简历在此期间已有新版本，请点击「重新核对」后再发布" }, 409);

  const ref = journalRef(sid, data.s.created_at);
  const corpus = userCorpus(data.msgs);
  const { issues, next } = finalCheck(resume, proposal.ops, corpus, ref.sourceId, ref.source);
  if (hasBlocking(issues)) return c.json({ error: "服务端核对未通过", issues }, 422);

  const { stringify } = await import("yaml");
  const journal = renderJournal(sid, data.s.created_at, data.msgs, proposal);
  const meta = await store.commit(stringify(next, { lineWidth: 0 }), proposal.summary, { files: { [ref.path]: journal } });
  await c.env.DB.prepare("UPDATE assistant_sessions SET status='published', published_sha=?, updated_at=? WHERE id=?").bind(meta.sha, now(), sid).run();
  return c.json({ ok: true, version: meta });
});

assistantRoutes.post("/sessions/:id/discard", async (c) => {
  await c.env.DB.prepare("UPDATE assistant_sessions SET status='discarded', updated_at=? WHERE id=? AND status='open'").bind(now(), c.req.param("id")).run();
  return c.json({ ok: true });
});

/** 工作日志：用户原话逐字保存，作为简历内容的事实来源 */
function renderJournal(sid: string, createdAt: string, msgs: MsgRow[], p: Proposal): string {
  const lines = [
    `# 简历助手对话 ${createdAt.slice(0, 10)}`,
    "",
    `- 会话：${sid}`,
    `- 修改说明：${p.summary}`,
    "",
    "## 对话记录（用户原话逐字保存）",
    "",
  ];
  for (const m of msgs) {
    const time = m.created_at.slice(0, 16).replace("T", " ");
    if (m.role === "user") lines.push(`### 🧑 ${time}`, "", ...m.content.split("\n").map((l) => `> ${l}`), "");
    else lines.push(`### 🤖 ${time}`, "", m.content, "");
  }
  lines.push("## 写入简历的内容", "");
  for (const o of p.ops) lines.push(`- \`${o.op}\` ${"text" in o ? o.text : "work" in o ? o.work.project : ""}`, ...("evidence" in o ? o.evidence.map((e) => `  - 依据：「${e}」`) : []));
  return lines.join("\n") + "\n";
}
