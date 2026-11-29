import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { requireAdmin, issueAdminSession, clearSessions, sameOrigin } from "../auth";
import { verifyPassword, verifyTotp, generateAccessKey, sha256Hex, randomId } from "../crypto";
import { getStore, ensureSeeded } from "../store";
import { parseResume } from "../view";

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

// ---------- 简历（完整，含来源） ----------
adminRoutes.get("/resume", async (c) => {
  const store = getStore(c.env);
  await ensureSeeded(store);
  const v = await store.read(c.req.query("ref") ?? "HEAD");
  if (!v) return c.json({ error: "not found" }, 404);
  return c.json({ resume: parseResume(v.yaml), yaml: v.yaml, version: v.meta });
});

// ---------- 版本（基础；对比/回滚在第 3 阶段完善） ----------
adminRoutes.get("/versions", async (c) => {
  const store = getStore(c.env);
  await ensureSeeded(store);
  return c.json({ versions: await store.log(), tags: await store.tags() });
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
