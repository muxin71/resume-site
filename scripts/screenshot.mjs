#!/usr/bin/env node
// 页面截图（本地自检用）：node scripts/screenshot.mjs <url> <out.png> [宽] [高] [--full]
import puppeteer from "puppeteer-core";

const [url, out, w = "1280", h = "900"] = process.argv.slice(2);
const full = process.argv.includes("--full");
const browser = await puppeteer.launch({
  browser: "firefox",
  executablePath: process.env.FIREFOX ?? "/snap/firefox/current/usr/lib/firefox/firefox",
  headless: true,
});
const page = await browser.newPage();
await page.setViewport({ width: Number(w), height: Number(h) });
await page.goto(url, { waitUntil: "networkidle0" });
await new Promise((r) => setTimeout(r, 1500)); // 等打字动画
const sel = process.argv.find((a) => a.startsWith("--el="))?.slice(5);
if (sel) await (await page.$(sel)).screenshot({ path: out });
else await page.screenshot({ path: out, fullPage: full });
await browser.close();
console.log("saved", out);
