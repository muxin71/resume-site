#!/usr/bin/env node
// 生成管理员凭据：密码哈希 + TOTP 两步验证密钥 + 会话签名密钥
// 用法：
//   node scripts/setup-admin.mjs            交互输入密码，写入 .dev.vars（本地开发）
//   node scripts/setup-admin.mjs --print    只打印，用于线上 `wrangler secret put`
import { webcrypto as crypto } from "node:crypto";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import readline from "node:readline";
import qrcode from "qrcode-terminal";

const enc = new TextEncoder();
const hex = (b) => Buffer.from(b).toString("hex");
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const b32 = (bytes) => {
  let bits = 0, v = 0, out = "";
  for (const b of bytes) {
    v = (v << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += B32[(v >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits) out += B32[(v << (5 - bits)) & 31];
  return out;
};

async function hashPassword(pw, iterations = 100000) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(pw), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations }, key, 256);
  return `pbkdf2$${iterations}$${hex(salt)}$${hex(bits)}`;
}

function askHidden(q) {
  if (process.env.ADMIN_PASSWORD) return Promise.resolve(process.env.ADMIN_PASSWORD);
  return new Promise((res) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => {
      if (s.includes(q)) rl.output.write(s);
    };
    rl.question(q, (a) => {
      rl.close();
      process.stdout.write("\n");
      res(a);
    });
  });
}

const pw = await askHidden("设置管理员密码（至少 12 位）：");
if (pw.length < 12) {
  console.error("密码太短");
  process.exit(1);
}
const vars = {
  ADMIN_PASSWORD_HASH: await hashPassword(pw),
  ADMIN_TOTP_SECRET: b32(crypto.getRandomValues(new Uint8Array(20))),
  SESSION_SECRET: hex(crypto.getRandomValues(new Uint8Array(32))),
};

const uri = `otpauth://totp/ResumeSite:admin?secret=${vars.ADMIN_TOTP_SECRET}&issuer=ResumeSite`;
console.log("\n用手机验证器（Google Authenticator / Microsoft Authenticator / 腾讯身份验证器）扫码：\n");
qrcode.generate(uri, { small: true });
console.log(`无法扫码时手动输入密钥：${vars.ADMIN_TOTP_SECRET}\n`);

if (process.argv.includes("--print")) {
  console.log("线上配置（逐条执行，按提示粘贴值）：");
  for (const [k, v] of Object.entries(vars)) console.log(`  npx wrangler secret put ${k}    # 值: ${v}`);
} else {
  const src = existsSync(".dev.vars") ? ".dev.vars" : ".dev.vars.example";
  let text = readFileSync(src, "utf8");
  for (const [k, v] of Object.entries(vars)) {
    const re = new RegExp(`^${k}=.*$`, "m");
    const line = `${k}=${v}`;
    text = re.test(text) ? text.replace(re, line) : `${text}\n${line}`;
  }
  writeFileSync(".dev.vars", text, { mode: 0o600 });
  console.log("已写入 .dev.vars（不会提交到 git）");
}
