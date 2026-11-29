#!/usr/bin/env node
// 后台页面自检截图：浏览器登录 → 依次截图各页面；可选上传文件跑到“预览”为止（不发布）
// 用法：ADMIN_PASSWORD=… node scripts/admin-shots.mjs <输出目录> [要上传的文件]
import puppeteer from "puppeteer-core";
import { webcrypto as crypto } from "node:crypto";
import { readFileSync } from "node:fs";

const [outDir, uploadFile] = process.argv.slice(2);
const BASE = process.env.BASE ?? "http://localhost:5173";
const secret = readFileSync(".dev.vars", "utf8").match(/^ADMIN_TOTP_SECRET=(.*)$/m)[1].trim();

async function totp() {
  const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, v = 0; const out = [];
  for (const c of secret) { v = (v << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((v >>> (bits - 8)) & 255); bits -= 8; } }
  const key = await crypto.subtle.importKey("raw", new Uint8Array(out), { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const msg = new ArrayBuffer(8);
  new DataView(msg).setBigUint64(0, BigInt(Math.floor(Date.now() / 30000)));
  const h = new Uint8Array(await crypto.subtle.sign("HMAC", key, msg));
  const o = h[19] & 15;
  return String((((h[o] & 127) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1e6).padStart(6, "0");
}

const browser = await puppeteer.launch({ browser: "firefox", executablePath: process.env.FIREFOX ?? "/usr/bin/firefox", headless: true });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shot = async (name) => { await page.screenshot({ path: `${outDir}/${name}.png` }); console.log("saved", name); };
const clickTab = async (label) => {
  await page.evaluate((l) => [...document.querySelectorAll("nav button")].find((b) => b.textContent === l)?.click(), label);
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 30000 }).catch(() => {});
  await sleep(500);
};

await page.goto(`${BASE}/admin`, { waitUntil: "networkidle0" });
await page.type('input[type="password"]', process.env.ADMIN_PASSWORD);
await page.type('input[inputmode="numeric"]', await totp());
await page.click("form button");
await sleep(2500);
await shot("admin-assistant");

await clickTab("模型设置");
await shot("admin-models");
await clickTab("版本记录");
await shot("admin-versions");

if (uploadFile) {
  await clickTab("上传文档");
  const input = await page.$('input[type="file"]');
  await input.uploadFile(uploadFile);
  await page.waitForFunction(() => document.body.innerText.includes("开始结构化"), { timeout: 60000 });
  await shot("admin-upload-extracted");
  await page.evaluate(() => [...document.querySelectorAll("button")].find((b) => b.textContent === "开始结构化").click());
  await page.waitForFunction(() => /与原文|核对一致|处与原文不符/.test(document.body.innerText) || document.body.innerText.includes("✗"), { timeout: 400000 });
  await sleep(1000);
  await page.screenshot({ path: `${outDir}/admin-upload-review.png`, fullPage: true });
  console.log("saved admin-upload-review");
  console.log(await page.evaluate(() => document.querySelector(".max-h-48")?.innerText ?? document.body.innerText.slice(0, 1500)));
}
await browser.close();
