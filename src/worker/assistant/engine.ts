import { z } from "zod";
import { stringify } from "yaml";
import type { Env } from "../env";
import { Resume } from "../../shared/schema";
import { applyOps, OpError, type Op } from "../../shared/ops";
import { checkOps, normalize, type Issue } from "../../shared/factcheck";
import { chat, parseJson, LlmError, type ChatMessage } from "../llm/client";
import { chatSystemPrompt, verifySystemPrompt, maskPII } from "./prompts";

// ---------- 模型输出的结构校验 ----------
const Ev = z.array(z.string()).default([]);
const OpSchema: z.ZodType<Op> = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add_bullet"), work_id: z.string(), section: z.string(), text: z.string(), evidence: Ev }),
  z.object({ op: z.literal("replace_bullet"), work_id: z.string(), section: z.string(), index: z.number().int(), text: z.string(), evidence: Ev }),
  z.object({ op: z.literal("remove_bullet"), work_id: z.string(), section: z.string(), index: z.number().int(), reason: z.string().default("") }),
  z.object({
    op: z.literal("add_work"),
    work: z.object({
      id: z.string(), company: z.string(), project: z.string(), role: z.string().optional(),
      start: z.string(), end: z.string(), stack: z.array(z.string()).optional(), intro: z.string().optional(),
      sections: z.array(z.object({ title: z.string(), bullets: z.array(z.string()) })),
    }),
    evidence: Ev,
  }),
  z.object({
    op: z.literal("update_work_meta"), work_id: z.string(),
    fields: z.object({ project: z.string().optional(), role: z.string().optional(), start: z.string().optional(), end: z.string().optional(), stack: z.array(z.string()).optional() }),
    evidence: Ev,
  }),
  z.object({ op: z.literal("add_skill"), category: z.string(), text: z.string(), evidence: Ev }),
  z.object({ op: z.literal("add_highlight"), value: z.string(), label: z.string(), evidence: Ev }),
  z.object({ op: z.literal("add_award"), text: z.string(), evidence: Ev }),
]) as z.ZodType<Op>;

const TurnSchema = z.preprocess(
  // 模型在追问时常附带空的 proposal（{} 或 null），直接忽略
  (v) => {
    if (v && typeof v === "object") {
      const o = { ...(v as Record<string, unknown>) };
      if (o.action !== "propose" || o.proposal == null) delete o.proposal;
      if (o.questions == null) delete o.questions;
      return o;
    }
    return v;
  },
  z.object({
    reply: z.string().default(""),
    action: z.enum(["ask", "propose"]),
    questions: z.array(z.string()).default([]),
    proposal: z.object({ summary: z.string(), operations: z.array(OpSchema).min(1) }).optional(),
  }),
);
export type Turn = z.infer<typeof TurnSchema>;

export type VerifyResult = { index: number; supported: boolean; problems: string[] };

export interface Proposal {
  summary: string;
  ops: Op[];
  baseSha: string;
  issues: Issue[];
  verify: VerifyResult[] | null;
  verifyError?: string;
  yaml: string; // 应用后的完整 YAML（预览/对比用）
}

/** 对话中所有用户原话（事实依据） */
export const userCorpus = (msgs: { role: string; content: string }[]) =>
  msgs.filter((m) => m.role === "user").map((m) => m.content).join("\n");

/** 一轮对话：把历史交给模型，得到追问或修改方案 */
export async function runTurn(env: Env, resume: Resume, history: { role: string; content: string }[]): Promise<Turn> {
  const messages: ChatMessage[] = [
    { role: "system", content: chatSystemPrompt(resume) },
    ...history.map((m) => ({ role: m.role as "user" | "assistant", content: maskPII(m.content, resume) })),
  ];
  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await chat(env, "chat", attempt ? [...messages, { role: "user", content: `上一次输出不合规：${lastErr}。请严格按 JSON 格式重新输出。` }] : messages, {
      json: true,
      maxTokens: 12000,
      timeoutMs: 180_000,
    });
    try {
      const t = TurnSchema.parse(parseJson(res.content));
      if (t.action === "propose" && !t.proposal) throw new Error("action=propose 但缺少 proposal");
      if (t.action === "ask" && !t.questions.length && !t.reply) throw new Error("没有追问内容");
      return t;
    } catch (e) {
      lastErr = e instanceof z.ZodError ? e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).slice(0, 5).join("; ") : (e as Error).message;
    }
  }
  throw new LlmError(`模型输出格式错误：${lastErr}`);
}

/** 交叉审核：第二个模型逐条判断新文本是否有依据 */
export async function crossVerify(env: Env, ops: Op[], corpus: string, resume: Resume): Promise<VerifyResult[]> {
  const items = ops
    .map((o, index) => ({ o, index }))
    .filter(({ o }) => o.op !== "remove_bullet")
    .map(({ o, index }) => {
      const target = "work_id" in o ? resume.work.find((w) => w.id === o.work_id) : undefined;
      const old = o.op === "replace_bullet" ? target?.sections.find((s) => s.title === o.section)?.bullets[o.index]?.text : undefined;
      const texts = o.op === "add_work" ? JSON.stringify(o.work) : o.op === "add_highlight" ? `${o.value} ${o.label}` : o.op === "update_work_meta" ? JSON.stringify(o.fields) : "text" in o ? o.text : "";
      return { index, 新文本: texts, ...(old ? { 原条目: old } : {}), ...(target ? { 所属经历已有内容: target.sections.flatMap((s) => s.bullets.map((b) => b.text)).join("；").slice(0, 1500) } : {}) };
    });
  if (!items.length) return [];
  const res = await chat(
    env,
    "verify",
    [
      { role: "system", content: verifySystemPrompt() },
      { role: "user", content: maskPII(`# 用户原话\n${corpus}\n\n# 待审核\n${JSON.stringify(items, null, 1)}`, resume) },
    ],
    { json: true, maxTokens: 8000, temperature: 0, timeoutMs: 180_000 },
  );
  const parsed = z.object({ results: z.array(z.object({ index: z.number(), supported: z.boolean(), problems: z.array(z.string()).default([]) })) }).parse(parseJson(res.content));
  return parsed.results;
}

/** 生成完整的修改方案：应用操作 → 确定性核对 → 交叉审核 */
export async function buildProposal(
  env: Env,
  resume: Resume,
  baseSha: string,
  summary: string,
  ops: Op[],
  corpus: string,
  sourceId: string,
  source: Resume["sources"][string],
  opts: { verify?: boolean } = {},
): Promise<Proposal> {
  let next: Resume;
  try {
    next = applyOps(resume, ops, sourceId);
    next.sources[sourceId] = source;
  } catch (e) {
    if (e instanceof OpError) return { summary, ops, baseSha, issues: [{ op: -1, level: "error", message: e.message }], verify: null, yaml: "" };
    throw e;
  }
  const issues = checkOps(ops, corpus, resume);

  let verify: VerifyResult[] | null = null;
  let verifyError: string | undefined;
  if (opts.verify !== false) {
    try {
      verify = await crossVerify(env, ops, corpus, resume);
      for (const v of verify)
        if (!v.supported)
          issues.push({ op: v.index, level: "error", message: `交叉审核：${v.problems.join("；") || "存在无依据的信息"}` });
    } catch (e) {
      verifyError = (e as Error).message;
      issues.push({ op: -1, level: "warn", message: `交叉审核未能完成：${verifyError}（确定性核对仍然有效）` });
    }
  }
  return { summary, ops, baseSha, issues, verify, verifyError, yaml: stringify(next, { lineWidth: 0 }) };
}

/** 发布前在服务端重新核对（不信任前端） */
export function finalCheck(resume: Resume, ops: Op[], corpus: string, sourceId: string, source: Resume["sources"][string]) {
  const issues = checkOps(ops, corpus, resume);
  const next = applyOps(resume, ops, sourceId);
  next.sources[sourceId] = source;
  const parsed = Resume.safeParse(next);
  if (!parsed.success) issues.push(...parsed.error.issues.map((i) => ({ op: -1, level: "error" as const, message: `${i.path.join(".")}：${i.message}` })));
  return { issues, next };
}

export const evidenceInCorpus = (ev: string, corpus: string) => normalize(corpus).includes(normalize(ev));
