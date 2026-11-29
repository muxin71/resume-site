#!/usr/bin/env node
// 端到端冒烟测试：访客锁定 → 管理员登录 → 生成密钥 → 访客解锁 → 作废密钥
// 用法：node scripts/smoke.mjs [baseUrl]   （读取 .dev.vars 里的 TOTP 密钥；密码取 ADMIN_PASSWORD 环境变量）
import { webcrypto as crypto } from "node:crypto";
import { readFileSync } from "node:fs";

const BASE = process.argv[2] ?? "http://localhost:5173";
const vars = Object.fromEntries(
  readFileSync(".dev.vars", "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
);

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function b32d(s) {
  let bits = 0, v = 0; const out = [];
  for (const c of s) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
async function totp(secret) {
  const key = await crypto.subtle.importKey("raw", b32d(secret), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new ArrayBuffer(8);
  new DataView(msg).setBigUint64(0, BigInt(Math.floor(Date.now() / 30000)));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0");
}

function client() {
  const jar = new Map();
  return async (path, { method, json, redirect = "follow" } = {}) => {
    const res = await fetch(BASE + path, {
      method: method ?? (json ? "POST" : "GET"),
      redirect,
      headers: {
        origin: BASE,
        cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
        ...(json ? { "content-type": "application/json" } : {}),
      },
      body: json ? JSON.stringify(json) : undefined,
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

let failed = 0;
const check = (name, cond, extra = "") => {
  console.log(`${cond ? "✓" : "✗"} ${name}${extra ? "  " + extra : ""}`);
  if (!cond) failed++;
};

const visitor = client();
const admin = client();

let r = await visitor("/api/public");
check("无密钥：只返回邮箱", r.status === 200 && Object.keys(r.body).join() === "email", JSON.stringify(r.body));
r = await visitor("/api/resume");
check("无密钥：简历接口 401", r.status === 401);
r = await visitor("/api/unlock", { json: { key: "WRONG-KEY" } });
check("错误密钥被拒", r.status === 401);
r = await admin("/api/admin/keys");
check("未登录不能访问管理接口", r.status === 401);
r = await admin("/api/admin/login", { json: { password: "wrong-password", totp: await totp(vars.ADMIN_TOTP_SECRET) } });
check("错误密码被拒", r.status === 401);

r = await admin("/api/admin/login", { json: { password: process.env.ADMIN_PASSWORD, totp: await totp(vars.ADMIN_TOTP_SECRET) } });
check("管理员登录（密码 + TOTP）", r.status === 200, JSON.stringify(r.body));

r = await admin("/api/admin/keys", { json: { label: "smoke-test", expiresInDays: 7 } });
check("生成访客密钥", r.status === 200 && /^[0-9A-Z]{6}(-[0-9A-Z]{6}){3}$/.test(r.body?.key ?? ""), r.body?.key);
const { id, key } = r.body;

r = await visitor(`/r/${key.toLowerCase()}`, { redirect: "manual" });
check("直达链接（大小写不敏感）→ 302 跳转", r.status === 302 && r.headers.get("location") === "/");
r = await visitor("/api/resume");
check("解锁后可读简历", r.status === 200 && r.body?.resume?.basics?.name, r.body?.resume?.basics?.name);
check("默认隐藏手机号", r.status === 200 && r.body.resume.basics.phone === undefined);
check("来源不暴露文件名", r.status === 200 && !JSON.stringify(r.body.resume.sources).includes(".pdf"));

r = await admin(`/api/admin/keys/${id}/logs`);
check("访问日志已记录", r.body?.logs?.length >= 2, `${r.body?.logs?.length} 条`);

r = await admin(`/api/admin/keys/${id}/revoke`, { method: "POST" });
r = await visitor("/api/resume");
check("作废后立即失效", r.status === 401);

r = await fetch(BASE + "/api/admin/keys", { method: "POST", headers: { "content-type": "application/json", origin: "https://evil.example" }, body: "{}" });
check("跨站请求被拒（CSRF）", r.status === 403);

console.log(failed ? `\n${failed} 项失败` : "\n全部通过");
process.exit(failed ? 1 : 0);
