/**
 * 模型厂商注册表。各家都兼容 OpenAI Chat Completions 接口，新增一家只需加一条配置。
 * Key 从同名环境变量（wrangler secret）读取，或在后台填写后加密存入 KV —— 两者都不会下发到浏览器。
 */
export interface Provider {
  id: string;
  name: string;
  baseURL: string;
  keyEnv: string;
  /** 推荐模型（后台下拉候选；也可手填） */
  models: string[];
  console: string; // 开通/管理 Key 的控制台地址
  /** 深度思考开关的请求参数写法（不支持则省略） */
  thinkingParam?: (on: boolean) => Record<string, unknown>;
}

export const PROVIDERS: Provider[] = [
  {
    id: "ark",
    name: "火山方舟（字节）",
    baseURL: "https://ark.cn-beijing.volces.com/api/v3",
    keyEnv: "ARK_API_KEY",
    models: ["deepseek-v4-1-flash-economy-261017", "deepseek-v4-1-flash-261017", "deepseek-v4-pro-ga-260813"],
    console: "https://console.volcengine.com/ark",
    thinkingParam: (on) => ({ thinking: { type: on ? "enabled" : "disabled" } }),
  },
  {
    id: "deepseek",
    name: "DeepSeek 官方",
    baseURL: "https://api.deepseek.com/v1",
    keyEnv: "DEEPSEEK_API_KEY",
    models: ["deepseek-chat", "deepseek-reasoner"],
    console: "https://platform.deepseek.com",
  },
  {
    id: "qwen",
    name: "通义千问（阿里云百炼）",
    baseURL: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    keyEnv: "QWEN_API_KEY",
    models: ["qwen-plus", "qwen-max", "qwen-turbo"],
    console: "https://bailian.console.aliyun.com",
    thinkingParam: (on) => ({ enable_thinking: on }),
  },
  {
    id: "kimi",
    name: "Kimi（月之暗面）",
    baseURL: "https://api.moonshot.cn/v1",
    keyEnv: "KIMI_API_KEY",
    models: ["kimi-latest", "moonshot-v1-32k"],
    console: "https://platform.moonshot.cn",
  },
  {
    id: "glm",
    name: "智谱 GLM",
    baseURL: "https://open.bigmodel.cn/api/paas/v4",
    keyEnv: "GLM_API_KEY",
    models: ["glm-4-plus", "glm-4-flash"],
    console: "https://open.bigmodel.cn",
  },
  {
    id: "custom",
    name: "自定义（任意 OpenAI 兼容接口）",
    baseURL: "",
    keyEnv: "CUSTOM_LLM_API_KEY",
    models: [],
    console: "",
  },
];

export const getProvider = (id: string) => PROVIDERS.find((p) => p.id === id);
