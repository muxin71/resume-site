import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireAdmin, issueAdminSession, clearSessions, sameOrigin } from "../auth";
import { verifyPassword, verifyTotp, generateAccessKey, sha256Hex, randomId } from "../crypto";
import { getStore, ensureSeeded } from "../store";
import { parseResume } from "../view";
import { llmRoutes } from "./llm";
import { assistantRoutes } from "./assistant";
import { uploadRoutes } from "./upload";
import { parse as parseYaml } from "yaml";
import { Resume } from "../../shared/schema";

export const adminRoutes = new Hono<AppEnv>();
adminRoutes.use("*", sameOrigin);

// ---------- 登录：密码 + TOTP，失败 5 次锁 15 分钟 ----------
adminRoutes.post("/login", async (c) => {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const rlKey = `rl:login:${ip}`;
  const fails = Number((await c.env.KV.get(rlKey)) ?? 0);
  if (fails >= 5) return c.json({ error: "失败次数过多，请 15 分钟后再试" }, 429);

  const body = await c.req.json<{ password?: string; totp?: string }>().catch(() => ({}) as { password?: string; totp?: string });
  const ok =
    !!c.env.ADMIN_PASSWORD_HASH && !!c.env.ADMIN_TOTP_SECRET &&
    (await verifyPassword(body.password ?? "", c.env.ADMIN_PASSWORD_HASH)) &&
    (await verifyTotp(c.env.ADMIN_TOTP_SECRET, body.totp ?? ""));
  if (!ok) {
    await c.env.KV.put(rlKey, String(fails + 1), { expirationTtl: 900 });
    return c.json({ error: "密码或验证码错误" }, 401);
  }
  await c.env.KV.delete(rlKey);
  await issueAdminSession(c);
  return c.json({ ok: true });
});

adminRoutes.post("/logout", (c) => {
  clearSessions(c, "admin");
  return c.json({ ok: true });
});

adminRoutes.use("*", requireAdmin);

adminRoutes.get("/me", (c) => c.json({ admin: true }));
adminRoutes.route("/llm", llmRoutes);
adminRoutes.route("/assistant", assistantRoutes);
adminRoutes.route("/upload", uploadRoutes);

// ---------- 简历（完整，含来源） ----------
adminRoutes.get("/resume", async (c) => {
  const store = getStore(c.env);
  await ensureSeeded(store);
  const v = await store.read(c.req.query("ref") ?? "HEAD");
  if (!v) return c.json({ error: "not found" }, 404);
  return c.json({ resume: parseResume(v.yaml), yaml: v.yaml, version: v.meta });
});

/** 校验 YAML：语法 + 结构 + 来源完整性，返回逐条错误 */
function validateYaml(yaml: string): { ok: true } | { ok: false; errors: string[] } {
  let data: unknown;
  try {
    data = parseYaml(yaml);
  } catch (e) {
    return { ok: false, errors: [`YAML 语法错误：${(e as Error).message.split("\n")[0]}`] };
  }
  const r = Resume.safeParse(data);
  if (r.success) return { ok: true };
  return { ok: false, errors: r.error.issues.slice(0, 20).map((i) => `${i.path.join(".") || "(根)"}：${i.message}`) };
}

const PublishInput = z.object({
  yaml: z.string().min(1).max(500_000),
  message: z.string().trim().min(1, "请填写修改说明").max(200),
  baseSha: z.string().optional(), // 编辑时基于的版本，用于检测期间是否有其他修改
});

adminRoutes.post("/validate", async (c) => {
  const { yaml } = await c.req.json<{ yaml: string }>();
  return c.json(validateYaml(yaml ?? ""));
});

/** 手动编辑发布：校验通过才提交 */
adminRoutes.post("/resume", async (c) => {
  const p = PublishInput.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: p.error.issues[0].message }, 400);
  const v = validateYaml(p.data.yaml);
  if (!v.ok) return c.json({ error: "校验未通过", errors: v.errors }, 422);
  const store = getStore(c.env);
  const head = await store.read("HEAD");
  if (p.data.baseSha && head && head.meta.sha !== p.data.baseSha)
    return c.json({ error: "编辑期间简历已有新版本，请刷新后重新修改" }, 409);
  if (head && head.yaml === p.data.yaml) return c.json({ error: "内容没有变化" }, 400);
  return c.json(await store.commit(p.data.yaml, p.data.message));
});

// ---------- 版本 ----------
adminRoutes.get("/versions", async (c) => {
  const store = getStore(c.env);
  await ensureSeeded(store);
  const [versions, tags] = await Promise.all([store.log(), store.tags()]);
  return c.json({ backend: store.backend, versions, tags });
});

/** 回滚 = 把旧版本内容作为一个新版本提交，历史不丢失 */
adminRoutes.post("/rollback", async (c) => {
  const { sha } = await c.req.json<{ sha?: string }>().catch(() => ({ sha: undefined }));
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) return c.json({ error: "无效版本" }, 400);
  const store = getStore(c.env);
  const target = await store.read(sha);
  if (!target) return c.json({ error: "版本不存在" }, 404);
  const head = await store.read("HEAD");
  if (head?.yaml === target.yaml) return c.json({ error: "与当前版本内容相同" }, 400);
  return c.json(await store.commit(target.yaml, `revert: 回滚到 ${sha.slice(0, 7)}（${target.meta.message.split("\n")[0]}）`));
});

const TagInput = z.object({
  name: z.string().min(1).max(60).regex(/^[\p{L}\p{N}._-]+$/u, "只能包含文字、数字、. _ -")
    .refine((n) => !/^[0-9a-f]{4,40}$/.test(n) && n !== "HEAD", "名称不能像版本号"),
  sha: z.string().regex(/^[0-9a-f]{40}$/),
  note: z.string().max(200).optional(),
});

adminRoutes.post("/tags", async (c) => {
  const p = TagInput.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: p.error.issues[0].message }, 400);
  const store = getStore(c.env);
  if (!(await store.read(p.data.sha))) return c.json({ error: "版本不存在" }, 404);
  if ((await store.tags()).some((t) => t.name === p.data.name)) return c.json({ error: "名称已存在" }, 409);
  return c.json(await store.tag(p.data.name, p.data.sha, p.data.note));
});

adminRoutes.delete("/tags/:name", async (c) => {
  const name = c.req.param("name");
  const used = await c.env.DB.prepare("SELECT label FROM access_keys WHERE version_ref=? AND revoked=0").bind(name).first<{ label: string }>();
  if (used) return c.json({ error: `仍有有效密钥绑定此版本（${used.label}），请先作废` }, 409);
  await getStore(c.env).deleteTag(name);
  return c.json({ ok: true });
});

// ---------- 访客密钥 ----------
const KeyInput = z.object({
  label: z.string().min(1).max(60),
  versionRef: z.string().nullable().default(null), // null=最新；否则 tag 名
  showPhone: z.boolean().default(false),
  expiresInDays: z.number().int().min(1).max(365).nullable().default(30),
});

adminRoutes.get("/keys", async (c) => {
  const r = await c.env.DB.prepare(
    "SELECT id,label,key_hint,version_ref,show_phone,expires_at,revoked,created_at,last_used_at,view_count FROM access_keys ORDER BY created_at DESC",
  ).all();
  return c.json({ keys: r.results });
});

adminRoutes.post("/keys", async (c) => {
  const p = KeyInput.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: p.error.issues[0].message }, 400);
  const { label, versionRef, showPhone, expiresInDays } = p.data;
  if (versionRef && !(await getStore(c.env).tags()).some((t) => t.name === versionRef))
    return c.json({ error: "命名版本不存在" }, 400);

  const key = generateAccessKey();
  const norm = key.replace(/-/g, "");
  const id = randomId();
  const now = new Date();
  const expiresAt = expiresInDays ? new Date(now.getTime() + expiresInDays * 864e5).toISOString() : null;
  await c.env.DB.prepare(
    "INSERT INTO access_keys (id,label,key_hash,key_hint,version_ref,show_phone,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?)",
  ).bind(id, label, await sha256Hex(norm), norm.slice(-4), versionRef, showPhone ? 1 : 0, expiresAt, now.toISOString()).run();

  const origin = new URL(c.req.url).origin;
  // 明文密钥只在创建时返回这一次
  return c.json({ id, key, link: `${origin}/r/${key}`, expiresAt });
});

adminRoutes.post("/keys/:id/revoke", async (c) => {
  await c.env.DB.prepare("UPDATE access_keys SET revoked=1 WHERE id=?").bind(c.req.param("id")).run();
  return c.json({ ok: true });
});

adminRoutes.get("/keys/:id/logs", async (c) => {
  const r = await c.env.DB.prepare(
    "SELECT at,event,country,city,ua FROM access_logs WHERE key_id=? ORDER BY at DESC LIMIT 200",
  ).bind(c.req.param("id")).all();
  return c.json({ logs: r.results });
});
