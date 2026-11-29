import { Hono } from "hono";
import type { AppEnv } from "../env";
import { getStore, ensureSeeded } from "../store";
import { parseResume, toVisitorResume } from "../view";
import { issueVisitorSession, readVisitor, clearSessions, isAdmin } from "../auth";
import { sha256Hex } from "../crypto";

type KeyRow = {
  id: string; label: string; version_ref: string | null; show_phone: number;
  expires_at: string | null; revoked: number;
};

export const publicRoutes = new Hono<AppEnv>();

const normalizeKey = (k: string) => k.toUpperCase().replace(/[^0-9A-Z]/g, "");

async function findKey(db: D1Database, rawKey: string): Promise<KeyRow | null> {
  const hash = await sha256Hex(normalizeKey(rawKey));
  const row = await db
    .prepare("SELECT id,label,version_ref,show_phone,expires_at,revoked FROM access_keys WHERE key_hash=?")
    .bind(hash)
    .first<KeyRow>();
  return row && isUsable(row) ? row : null;
}

const isUsable = (k: KeyRow) => !k.revoked && (!k.expires_at || new Date(k.expires_at) > new Date());

async function logAccess(c: { req: { raw: Request; header(n: string): string | undefined }; env: AppEnv["Bindings"] }, kid: string, event: string) {
  const cf = (c.req.raw as Request & { cf?: { country?: string; city?: string } }).cf;
  const now = new Date().toISOString();
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT INTO access_logs (key_id,at,event,country,city,ua) VALUES (?,?,?,?,?,?)").bind(
      kid, now, event, cf?.country ?? null, cf?.city ?? null, (c.req.header("user-agent") ?? "").slice(0, 200),
    ),
    c.env.DB.prepare("UPDATE access_keys SET last_used_at=?, view_count=view_count+(?='view') WHERE id=?").bind(now, event, kid),
  ]);
}

/** 无密钥：只有邮箱 */
publicRoutes.get("/api/public", async (c) => {
  const store = getStore(c.env);
  await ensureSeeded(store);
  const head = await store.read("HEAD");
  const r = parseResume(head!.yaml);
  return c.json({ email: r.basics.email });
});

/** 输入密钥（POST，适合首页输入框） */
publicRoutes.post("/api/unlock", async (c) => {
  const ip = c.req.header("cf-connecting-ip") ?? "local";
  const rlKey = `rl:unlock:${ip}`;
  const fails = Number((await c.env.KV.get(rlKey)) ?? 0);
  if (fails >= 10) return c.json({ error: "尝试次数过多，请 15 分钟后再试" }, 429);

  const { key } = await c.req.json<{ key?: string }>().catch(() => ({ key: undefined }));
  const row = key ? await findKey(c.env.DB, key) : null;
  if (!row) {
    await c.env.KV.put(rlKey, String(fails + 1), { expirationTtl: 900 });
    return c.json({ error: "密钥无效或已过期" }, 401);
  }
  await issueVisitorSession(c, row.id, row.expires_at);
  await logAccess(c, row.id, "open");
  return c.json({ ok: true });
});

/** 链接直达：/r/<密钥> → 写入会话后跳转首页，地址栏不再保留密钥 */
publicRoutes.get("/r/:key", async (c) => {
  const row = await findKey(c.env.DB, c.req.param("key"));
  if (!row) return c.redirect("/?invalid=1", 302);
  await issueVisitorSession(c, row.id, row.expires_at);
  await logAccess(c, row.id, "open");
  return c.redirect("/", 302);
});

/** 访客读取简历：每次都重新查库，密钥作废即刻生效 */
publicRoutes.get("/api/resume", async (c) => {
  // 管理员预览：登录后台的状态下可直接看到完整简历（含手机号），可用 ?ref= 预览任意版本；不记入访问日志
  if (await isAdmin(c)) {
    const store = getStore(c.env);
    await ensureSeeded(store);
    const v = await store.read(c.req.query("ref") ?? "HEAD");
    if (!v) return c.json({ error: "version not found" }, 404);
    return c.json({
      resume: toVisitorResume(parseResume(v.yaml), { showPhone: true }),
      version: { ref: v.meta.sha.slice(0, 7), date: v.meta.date },
      preview: true,
    });
  }
  const kid = await readVisitor(c);
  if (!kid) return c.json({ error: "locked" }, 401);
  const row = await c.env.DB.prepare(
    "SELECT id,label,version_ref,show_phone,expires_at,revoked FROM access_keys WHERE id=?",
  ).bind(kid).first<KeyRow>();
  if (!row || !isUsable(row)) {
    clearSessions(c, "visitor");
    return c.json({ error: "locked" }, 401);
  }
  const store = getStore(c.env);
  await ensureSeeded(store);
  const v = await store.read(row.version_ref ?? "HEAD");
  if (!v) return c.json({ error: "version not found" }, 404);
  await logAccess(c, kid, "view");
  return c.json({
    resume: toVisitorResume(parseResume(v.yaml), { showPhone: !!row.show_phone }),
    version: { ref: row.version_ref ?? v.meta.sha.slice(0, 7), date: v.meta.date },
  });
});

publicRoutes.post("/api/lock", (c) => {
  clearSessions(c, "visitor");
  return c.json({ ok: true });
});
