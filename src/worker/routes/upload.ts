import { Hono } from "hono";
import { z } from "zod";
import { stringify } from "yaml";
import type { AppEnv } from "../env";
import { getStore } from "../store";
import { parseResume } from "../view";
import { randomId } from "../crypto";
import { Resume } from "../../shared/schema";
import { checkResumeAgainst, hasBlocking, type Issue } from "../../shared/factcheck";
import { chat, parseJson, LlmError } from "../llm/client";
import { structureSystemPrompt, maskPII } from "../assistant/prompts";

/**
 * 上传整份简历文档 → 模型逐字结构化 → 逐条与原文核对 → 预览对比 → 发布。
 * 文本提取在浏览器完成（PDF/Word 解析很耗 CPU，放在 Worker 里会超出免费额度的 CPU 限制）。
 */
export const uploadRoutes = new Hono<AppEnv>();

const now = () => new Date().toISOString();
const safeName = (n: string) => n.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").slice(0, 120);

function uploadRef(sid: string, filename: string, createdAt: string) {
  const d = createdAt.slice(0, 10);
  const path = `uploads/${d}-${sid.slice(0, 6)}-${safeName(filename)}`;
  return { sourceId: `up-${d.replace(/-/g, "")}-${sid.slice(0, 6)}`, path, source: { type: "upload" as const, title: `上传文档：${safeName(filename)}`, date: d, file: path } };
}

/** 模型输出（无 sources）→ 补上来源，恢复脱敏占位符 */
function attachSources(raw: Record<string, unknown>, sourceId: string, pii: { email: string; phone?: string }, prev: Resume | null): unknown {
  const src = [sourceId];
  const b = (t: string) => ({ text: t, sources: src });
  const r = raw as {
    basics?: { name?: string; title?: string; email?: string; phone?: string; highlights?: { value: string; label: string }[] };
    education?: Record<string, unknown>[]; skills?: { category: string; items: string[] }[];
    work?: { intro?: string; sections?: { title: string; bullets: string[] }[]; [k: string]: unknown }[];
    architecture?: { nodes: { work?: string }[] }; awards?: string[]; summary?: string[];
  };
  /** 容忍模型的常见偏差：字符串数组 / {text} 对象数组 / 单个字符串 / 字段名不同 */
  const strs = (x: unknown): string[] =>
    Array.isArray(x)
      ? x.map((i) => (typeof i === "string" ? i : i && typeof i === "object" ? String((i as { text?: unknown }).text ?? Object.values(i)[0] ?? "") : String(i))).filter(Boolean)
      : typeof x === "string" ? [x] : [];
  const firstArr = (o: Record<string, unknown>, keys: string[]) => keys.map((k) => o[k]).find((v) => v !== undefined);
  const restore = (s?: string) => (s ?? "").replaceAll("<EMAIL>", pii.email).replaceAll("<PHONE>", pii.phone ?? "");
  const work = (r.work ?? []).map((w) => ({
    ...w,
    id: String(w.id ?? ""),
    intro: w.intro ? b(w.intro) : undefined,
    sections: (w.sections ?? []).map((s) => ({ title: s.title, bullets: strs(firstArr(s as Record<string, unknown>, ["bullets", "items", "points"])).map(b) })),
  }));
  const workIds = new Set(work.map((w) => w.id));
  // 模型没给架构图时，沿用原架构图（前提是其关联的经历都还在）
  let architecture = r.architecture;
  if (!architecture && prev?.architecture && prev.architecture.nodes.every((n) => !n.work || workIds.has(n.work))) architecture = prev.architecture;
  return {
    basics: {
      name: r.basics?.name, title: r.basics?.title,
      email: restore(r.basics?.email) || pii.email,
      phone: restore(r.basics?.phone) || undefined,
      highlights: (r.basics?.highlights ?? []).map((h) => ({ ...h, sources: src })),
    },
    education: (r.education ?? []).map((e) => ({ ...e, sources: src })),
    skills: (r.skills ?? []).map((g) => ({
      category: String((g as Record<string, unknown>).category ?? (g as Record<string, unknown>).name ?? "技能"),
      items: strs(firstArr(g as Record<string, unknown>, ["items", "skills", "bullets", "list"])).map(b),
    })),
    work,
    architecture,
    awards: strs(r.awards).map(b),
    summary: strs(r.summary).map(b),
    sources: { [sourceId]: {} }, // 由调用方填入
  };
}

const StructureInput = z.object({ filename: z.string().min(1).max(200), text: z.string().min(50, "文档文字太少，可能是扫描件（图片），暂不支持").max(60_000) });

uploadRoutes.post("/structure", async (c) => {
  const body = StructureInput.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: body.error.issues[0].message }, 400);
  const { filename, text } = body.data;

  const sid = randomId(16);
  const t = now();
  await c.env.DB.prepare("INSERT INTO assistant_sessions (id,kind,title,status,created_at,updated_at,upload_name,upload_text) VALUES (?,?,?,?,?,?,?,?)")
    .bind(sid, "upload", filename, "open", t, t, filename, text).run();

  const store = getStore(c.env);
  const head = await store.read("HEAD");
  const prev = head ? parseResume(head.yaml) : null;
  const pii = {
    email: text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/)?.[0] ?? prev?.basics.email ?? "",
    phone: text.match(/(?<!\d)1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)/)?.[0],
  };

  const ref = uploadRef(sid, filename, t);
  const build = (raw: Record<string, unknown>) => {
    const cand = attachSources(raw, ref.sourceId, pii, prev) as Resume;
    cand.sources = { [ref.sourceId]: ref.source };
    return cand;
  };

  // 结构化：结构校验不通过时，把错误反馈给模型重试一次
  const messages: { role: "system" | "user" | "assistant"; content: string }[] = [
    { role: "system", content: structureSystemPrompt() },
    { role: "user", content: maskPII(text) },
  ];
  let candidate: Resume | null = null;
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await chat(c.env, "chat", messages, { json: true, maxTokens: 16000, temperature: 0, timeoutMs: 300_000, thinking: false });
      candidate = build(parseJson(res.content));
      const check = Resume.safeParse(candidate);
      if (check.success) break;
      messages.push(
        { role: "assistant", content: res.content },
        { role: "user", content: `输出不符合格式要求：\n${check.error.issues.slice(0, 15).map((i) => `- ${i.path.join(".")}：${i.message}`).join("\n")}\n请按示例的字段名重新输出完整 JSON。` },
      );
    }
  } catch (e) {
    if (e instanceof LlmError) return c.json({ error: e.message }, 502);
    throw e;
  }
  const parsed = Resume.safeParse(candidate);
  const issues: Issue[] = parsed.success
    ? checkResumeAgainst(parsed.data, text)
    : parsed.error.issues.slice(0, 20).map((i) => ({ op: -1, level: "error" as const, message: `结构错误 ${i.path.join(".")}：${i.message}` }));

  const yaml = stringify(parsed.success ? parsed.data : candidate, { lineWidth: 0 });
  const proposal = { yaml, issues, baseSha: head?.meta.sha ?? null, ref };
  await c.env.DB.prepare("UPDATE assistant_sessions SET proposal_json=? WHERE id=?").bind(JSON.stringify(proposal), sid).run();
  return c.json({ id: sid, ...proposal, before: head?.yaml ?? "", blocking: hasBlocking(issues) });
});

/** 预览后可以手动修正 YAML，再重新核对 */
uploadRoutes.post("/:id/recheck", async (c) => {
  const { yaml } = await c.req.json<{ yaml: string }>();
  const s = await c.env.DB.prepare("SELECT upload_text, proposal_json, status FROM assistant_sessions WHERE id=? AND kind='upload'")
    .bind(c.req.param("id")).first<{ upload_text: string; proposal_json: string; status: string }>();
  if (!s || s.status !== "open") return c.json({ error: "会话不存在或已结束" }, 404);
  const prev = JSON.parse(s.proposal_json);
  let issues: Issue[];
  try {
    issues = checkResumeAgainst(parseResume(yaml), s.upload_text);
  } catch (e) {
    issues = [{ op: -1, level: "error", message: e instanceof z.ZodError ? e.issues.slice(0, 5).map((i) => `${i.path.join(".")}：${i.message}`).join("；") : `YAML 错误：${(e as Error).message}` }];
  }
  await c.env.DB.prepare("UPDATE assistant_sessions SET proposal_json=? WHERE id=?").bind(JSON.stringify({ ...prev, yaml, issues }), c.req.param("id")).run();
  return c.json({ issues, blocking: hasBlocking(issues) });
});

const PublishInput = z.object({
  message: z.string().trim().min(1).max(200),
  fileBase64: z.string().max(14_000_000).optional(), // 原始文件（≤10MB），一并存档
});

uploadRoutes.post("/:id/publish", async (c) => {
  const sid = c.req.param("id");
  const body = PublishInput.safeParse(await c.req.json().catch(() => null));
  if (!body.success) return c.json({ error: "参数错误（原始文件不能超过 10MB）" }, 400);
  const s = await c.env.DB.prepare("SELECT upload_text, proposal_json, status FROM assistant_sessions WHERE id=? AND kind='upload'")
    .bind(sid).first<{ upload_text: string; proposal_json: string; status: string }>();
  if (!s || s.status !== "open") return c.json({ error: "会话不存在或已结束" }, 404);
  const p = JSON.parse(s.proposal_json) as { yaml: string; baseSha: string | null; ref: ReturnType<typeof uploadRef> };

  const store = getStore(c.env);
  const head = await store.head();
  if ((head?.sha ?? null) !== p.baseSha) return c.json({ error: "简历在此期间已有新版本，请重新上传" }, 409);

  let resume: Resume;
  try {
    resume = parseResume(p.yaml);
  } catch {
    return c.json({ error: "简历结构校验未通过" }, 422);
  }
  const issues = checkResumeAgainst(resume, s.upload_text);
  if (hasBlocking(issues)) return c.json({ error: "与原文核对未通过，不能发布", issues }, 422);

  const files: Record<string, string | { base64: string }> = { [`${p.ref.path}.txt`]: s.upload_text };
  if (body.data.fileBase64) files[p.ref.path] = { base64: body.data.fileBase64 };
  const meta = await store.commit(stringify(resume, { lineWidth: 0 }), body.data.message, { files });
  await c.env.DB.prepare("UPDATE assistant_sessions SET status='published', published_sha=?, updated_at=? WHERE id=?").bind(meta.sha, now(), sid).run();
  return c.json({ ok: true, version: meta });
});
