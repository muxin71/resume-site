import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv } from "../env";
import { loadSettings, saveSettings, storeApiKey, deleteStoredApiKey, providerStatus, LlmSettings } from "../llm/settings";
import { chat, LlmError } from "../llm/client";

/** 模型设置：切换厂商/模型、写入（不可读回）Key、连通性测试 */
export const llmRoutes = new Hono<AppEnv>();

llmRoutes.get("/", async (c) => c.json({ settings: await loadSettings(c.env), providers: await providerStatus(c.env) }));

llmRoutes.put("/", async (c) => {
  const p = LlmSettings.safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: p.error.issues[0].message }, 400);
  try {
    await saveSettings(c.env, p.data);
  } catch (e) {
    return c.json({ error: (e as Error).message }, 400);
  }
  return c.json({ ok: true });
});

llmRoutes.put("/keys/:provider", async (c) => {
  const p = z.object({ apiKey: z.string().trim().min(8).max(500) }).safeParse(await c.req.json().catch(() => null));
  if (!p.success) return c.json({ error: "Key 格式不正确" }, 400);
  await storeApiKey(c.env, c.req.param("provider"), p.data.apiKey);
  return c.json({ ok: true });
});

llmRoutes.delete("/keys/:provider", async (c) => {
  await deleteStoredApiKey(c.env, c.req.param("provider"));
  return c.json({ ok: true });
});

llmRoutes.post("/test", async (c) => {
  const { role } = await c.req.json<{ role?: "chat" | "verify" }>().catch(() => ({ role: undefined }));
  try {
    const r = await chat(c.env, role === "verify" ? "verify" : "chat", [{ role: "user", content: "只回复 JSON：{\"ok\":true}" }], { json: true, maxTokens: 2000, timeoutMs: 90_000 });
    return c.json({ ok: true, provider: r.provider, model: r.model, ms: r.ms, reply: r.content.slice(0, 100) });
  } catch (e) {
    return c.json({ ok: false, error: e instanceof LlmError ? e.message : String(e) }, 200);
  }
});
