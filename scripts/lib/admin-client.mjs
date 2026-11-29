// 本地测试用：管理员登录（读取 .dev.vars 中的 TOTP 密钥）+ 带 cookie 的请求客户端
import { webcrypto as crypto } from "node:crypto";
import { readFileSync } from "node:fs";

export const BASE = process.env.BASE ?? "http://localhost:5173";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
async function totp(secret) {
  let bits = 0, v = 0; const out = [];
  for (const c of secret) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  const key = await crypto.subtle.importKey("raw", new Uint8Array(out), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new ArrayBuffer(8);
  new DataView(msg).setBigUint64(0, BigInt(Math.floor(Date.now() / 30000)));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0");
}

export function client() {
  const jar = new Map();
  return async (path, { method, json, redirect = "follow" } = {}) => {
    const res = await fetch(BASE + path, {
      method: method ?? (json !== undefined ? "POST" : "GET"),
      redirect,
      headers: {
        origin: BASE,
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(json !== undefined ? { "content-type": "application/json" } : {}),
      },
      body: json !== undefined ? JSON.stringify(json) : undefined,
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(";");
      const [k, v] = kv.split("=");
      if (/max-age=0/i.test(c) || v === "") jar.delete(k); else jar.set(k, v);
    }
    const body = await res.json().catch(() => null);
    return { status: res.status, body, headers: res.headers };
  };
}

export async function adminLogin() {
  const vars = readFileSync(".dev.vars", "utf8");
  const secret = vars.match(/^ADMIN_TOTP_SECRET=(.*)$/m)[1].trim();
  const c = client();
  const r = await c("/api/admin/login", { json: { password: process.env.ADMIN_PASSWORD, totp: await totp(secret) } });
  if (r.status !== 200) throw new Error(`登录失败：${JSON.stringify(r.body)}`);
  return c;
}
