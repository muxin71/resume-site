import { z } from "zod";
import type { Env } from "../env";
import { PROVIDERS, getProvider, type Provider } from "./providers";

/**
 * 模型设置存 KV（非机密：只有厂商与模型名）。
 * 机密 Key：优先读 wrangler secret 环境变量；后台填写的 Key 用 AES-GCM 加密后存 KV，只能写入/替换，不能读回明文。
 */

const RoleSetting = z.object({ provider: z.string(), model: z.string().min(1).max(100), thinking: z.boolean().default(true) });
export const LlmSettings = z.object({
  chat: RoleSetting, // 对话、追问、润色、文档结构化
  verify: RoleSetting, // 交叉审核
  customBaseURL: z.string().url().optional().or(z.literal("")),
});
export type LlmSettings = z.infer<typeof LlmSettings>;
export type Role = "chat" | "verify";

const DEFAULTS: LlmSettings = {
  chat: { provider: "ark", model: "deepseek-v4-1-flash-economy-261017", thinking: true },
  verify: { provider: "ark", model: "deepseek-v4-1-flash-economy-261017", thinking: true },
  customBaseURL: "",
};

const SETTINGS_KEY = "llm:settings";
const keySlot = (provider: string) => `llm:key:${provider}`;

export async function loadSettings(env: Env): Promise<LlmSettings> {
  const raw = await env.KV.get(SETTINGS_KEY, "json");
  const p = LlmSettings.safeParse(raw);
  return p.success ? p.data : DEFAULTS;
}

export async function saveSettings(env: Env, s: LlmSettings) {
  for (const role of ["chat", "verify"] as const)
    if (!getProvider(s[role].provider)) throw new Error(`未知厂商：${s[role].provider}`);
  await env.KV.put(SETTINGS_KEY, JSON.stringify(s));
}

// ---------- Key 加密存储 ----------
async function aesKey(env: Env) {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SESSION_SECRET), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(16), info: new TextEncoder().encode("llm-api-keys") },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

export async function storeApiKey(env: Env, provider: string, apiKey: string) {
  if (!getProvider(provider)) throw new Error("未知厂商");
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(env), new TextEncoder().encode(apiKey)));
  await env.KV.put(keySlot(provider), JSON.stringify({ iv: b64(iv), ct: b64(ct), hint: apiKey.slice(-4) }));
}

export async function deleteStoredApiKey(env: Env, provider: string) {
  await env.KV.delete(keySlot(provider));
}

async function readStoredApiKey(env: Env, provider: string): Promise<string | null> {
  const rec = await env.KV.get<{ iv: string; ct: string }>(keySlot(provider), "json");
  if (!rec) return null;
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(rec.iv) }, await aesKey(env), unb64(rec.ct));
    return new TextDecoder().decode(pt);
  } catch {
    return null; // SESSION_SECRET 变更后旧密文失效，需要重新填写
  }
}

/** 解析某厂商可用的 Key：环境变量优先，其次 KV */
export async function resolveApiKey(env: Env, p: Provider): Promise<{ key: string; from: "env" | "kv" } | null> {
  const fromEnv = env[p.keyEnv];
  if (typeof fromEnv === "string" && fromEnv.trim()) return { key: fromEnv.trim(), from: "env" };
  const fromKv = await readStoredApiKey(env, p.id);
  return fromKv ? { key: fromKv, from: "kv" } : null;
}

/** 给后台展示的状态：只有“是否已配置 + 末 4 位 + 来源”，绝不返回明文 */
export async function providerStatus(env: Env) {
  return Promise.all(
    PROVIDERS.map(async (p) => {
      const k = await resolveApiKey(env, p);
      return {
        id: p.id,
        name: p.name,
        baseURL: p.baseURL,
        keyEnv: p.keyEnv,
        models: p.models,
        console: p.console,
        configured: !!k,
        keyHint: k ? `…${k.key.slice(-4)}` : null,
        keyFrom: k?.from ?? null,
      };
    }),
  );
}
