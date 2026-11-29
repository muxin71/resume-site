#!/usr/bin/env node
// 简历助手实测：多轮对话（不发布，最后丢弃会话）
// 用法：ADMIN_PASSWORD=… node scripts/assistant-demo.mjs "第一句" "第二句" …
import { adminLogin } from "./lib/admin-client.mjs";

const turns = process.argv.slice(2);
const admin = await adminLogin();

let r = await admin("/api/admin/llm/test", { json: { role: "chat" } });
console.log("模型连通性：", r.body.ok ? `✓ ${r.body.provider}/${r.body.model} ${r.body.ms}ms` : `✗ ${r.body.error}`);
if (!r.body.ok) process.exit(1);

const { id } = (await admin("/api/admin/assistant/sessions", { json: {} })).body;
for (const text of turns) {
  console.log(`\n🧑 ${text}`);
  const t0 = Date.now();
  r = await admin(`/api/admin/assistant/sessions/${id}/messages`, { json: { content: text } });
  if (r.status !== 200) { console.log("✗", r.status, r.body); break; }
  console.log(`🤖 [${r.body.action}] (${((Date.now() - t0) / 1000).toFixed(1)}s)\n${r.body.reply}`);
  const p = r.body.proposal;
  if (p) {
    console.log(`\n📝 方案：${p.summary}`);
    p.ops.forEach((o, i) => {
      console.log(`  [${i}] ${p.descriptions[i]}\n      「${o.text ?? JSON.stringify(o.work ?? o.fields ?? o)}」`);
      (o.evidence ?? []).forEach((e) => console.log(`      📎 ${e}`));
    });
    console.log(p.issues.length ? p.issues.map((i) => `  ${i.level === "error" ? "✗" : "⚠"} [op ${i.op}] ${i.message}`).join("\n") : "  ✓ 核对全部通过");
    console.log(`  可发布：${p.blocking ? "否" : "是"}`);
  }
}
await admin(`/api/admin/assistant/sessions/${id}/discard`, { json: {} });
console.log("\n（会话已丢弃，未写入简历）");
