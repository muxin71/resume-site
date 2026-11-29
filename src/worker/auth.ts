import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import type { AppEnv } from "./env";
import { signToken, verifyToken } from "./crypto";

const ADMIN_COOKIE = "__Host-adm";
const VISITOR_COOKIE = "__Host-vis";
const ADMIN_TTL = 60 * 60 * 8; // 8 小时
const VISITOR_TTL = 60 * 60 * 24 * 7; // 7 天

function secret(c: Context<AppEnv>) {
  const s = c.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET 未配置或过短（至少 32 字符）");
  return s;
}

const cookieOpts = (maxAge: number) =>
  ({ httpOnly: true, secure: true, sameSite: "Lax", path: "/", maxAge }) as const;

export async function issueAdminSession(c: Context<AppEnv>) {
  const exp = Math.floor(Date.now() / 1000) + ADMIN_TTL;
  setCookie(c, ADMIN_COOKIE, await signToken({ role: "admin", exp }, secret(c)), cookieOpts(ADMIN_TTL));
}

export async function issueVisitorSession(c: Context<AppEnv>, kid: string, keyExpiresAt: string | null) {
  let exp = Math.floor(Date.now() / 1000) + VISITOR_TTL;
  if (keyExpiresAt) exp = Math.min(exp, Math.floor(new Date(keyExpiresAt).getTime() / 1000));
  const maxAge = Math.max(0, exp - Math.floor(Date.now() / 1000));
  setCookie(c, VISITOR_COOKIE, await signToken({ role: "visitor", kid, exp }, secret(c)), cookieOpts(maxAge));
}

export function clearSessions(c: Context<AppEnv>, which: "admin" | "visitor") {
  deleteCookie(c, which === "admin" ? ADMIN_COOKIE : VISITOR_COOKIE, { path: "/", secure: true });
}

export const requireAdmin: MiddlewareHandler<AppEnv> = async (c, next) => {
  const t = getCookie(c, ADMIN_COOKIE);
  const p = t ? await verifyToken<{ role: string; exp: number }>(t, secret(c)) : null;
  if (!p || p.role !== "admin") return c.json({ error: "unauthorized" }, 401);
  c.set("admin", true);
  await next();
};

/** 是否为已登录的管理员（不拦截，仅判断） */
export async function isAdmin(c: Context<AppEnv>): Promise<boolean> {
  const t = getCookie(c, ADMIN_COOKIE);
  const p = t ? await verifyToken<{ role: string; exp: number }>(t, secret(c)) : null;
  return p?.role === "admin";
}

export async function readVisitor(c: Context<AppEnv>): Promise<string | null> {
  const t = getCookie(c, VISITOR_COOKIE);
  const p = t ? await verifyToken<{ role: string; kid: string; exp: number }>(t, secret(c)) : null;
  return p?.role === "visitor" ? p.kid : null;
}

/** 管理员的写操作额外校验 Origin，防 CSRF */
export const sameOrigin: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.method !== "GET" && c.req.method !== "HEAD") {
    const origin = c.req.header("origin");
    if (!origin || new URL(origin).host !== new URL(c.req.url).host) return c.json({ error: "bad origin" }, 403);
  }
  await next();
};
