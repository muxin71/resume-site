import type { Env } from "../env";
import { getProvider } from "./providers";
import { loadSettings, resolveApiKey, type Role } from "./settings";

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export class LlmError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
  }
}

export interface ChatResult {
  content: string;
  model: string;
  provider: string;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  ms: number;
}

/** 统一调用入口：按角色（chat / verify）读取当前设置的厂商与模型 */
export async function chat(
  env: Env,
  role: Role,
  messages: ChatMessage[],
  /** thinking：覆盖该角色的深度思考设置（如文档结构化强制关闭）。思考消耗的 token 也计入 maxTokens */
  opts: { json?: boolean; maxTokens?: number; temperature?: number; timeoutMs?: number; thinking?: boolean } = {},
): Promise<ChatResult> {
  const settings = await loadSettings(env);
  const { provider: pid, model, thinking } = settings[role];
  const think = opts.thinking ?? thinking;
  const p = getProvider(pid);
  if (!p) throw new LlmError(`未知厂商：${pid}`, 400);
  const baseURL = pid === "custom" ? settings.customBaseURL : p.baseURL;
  if (!baseURL) throw new LlmError("自定义厂商未填写接口地址", 400);
  const key = await resolveApiKey(env, p);
  if (!key) throw new LlmError(`${p.name} 的 API Key 未配置，请在「模型设置」中填写`, 400);

  // 实测：部分模型（如方舟 deepseek-v4-1-flash）在“关闭思考 + 强制 JSON 模式”下会输出空壳。
  // 关闭思考时不用强制 JSON 模式，改靠提示词约束 + parseJson 容错解析。
  const jsonMode = !!opts.json && (think || !p.thinkingParam);

  const started = Date.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 120_000);
  let res: Response;
  try {
    res = await fetch(`${baseURL.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      signal: ctrl.signal,
      headers: { authorization: `Bearer ${key.key}`, "content-type": "application/json" },
      body: JSON.stringify({
        model,
        messages,
        temperature: opts.temperature ?? 0.3,
        max_tokens: opts.maxTokens ?? 2000,
        ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
        ...(p.thinkingParam ? p.thinkingParam(think) : {}),
      }),
    });
  } catch (e) {
    throw new LlmError((e as Error).name === "AbortError" ? "模型响应超时" : `无法连接模型服务：${(e as Error).message}`);
  } finally {
    clearTimeout(timer);
  }

  const data = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string }; finish_reason?: string }[];
    usage?: ChatResult["usage"];
    error?: { message?: string; code?: string };
  } | null;
  if (!res.ok || !data?.choices?.[0]) {
    const msg = data?.error?.message ?? `HTTP ${res.status}`;
    // 错误信息里可能回显 Key 片段，统一脱敏
    throw new LlmError(`模型调用失败（${p.name} / ${model}）：${msg.replaceAll(key.key, "***").slice(0, 300)}`, res.status === 401 ? 400 : 502);
  }
  const choice = data.choices[0];
  if (choice.finish_reason === "length")
    throw new LlmError(`模型输出被截断（超出 ${opts.maxTokens ?? 2000} token 上限${think ? "，深度思考也会占用额度" : ""}）`);
  return { content: choice.message?.content ?? "", model, provider: pid, usage: data.usage, ms: Date.now() - started };
}

/** 解析模型返回的 JSON（容忍 ```json 代码块包裹） */
export function parseJson<T>(text: string): T {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const s = cleaned.indexOf("{"), e = cleaned.lastIndexOf("}");
    if (s >= 0 && e > s) return JSON.parse(cleaned.slice(s, e + 1)) as T;
    throw new LlmError("模型返回的不是合法 JSON");
  }
}
