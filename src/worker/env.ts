export interface Env {
  DB: D1Database;
  KV: KVNamespace;
  ASSETS: Fetcher;
  DATA_BACKEND: "d1" | "github";
  // secrets
  SESSION_SECRET: string;
  ADMIN_PASSWORD_HASH: string;
  ADMIN_TOTP_SECRET: string;
  DEEPSEEK_API_KEY?: string;
  GITHUB_TOKEN?: string;
  GITHUB_DATA_REPO?: string; // owner/repo
  [key: string]: unknown; // 其他模型厂商的 *_API_KEY
}

export type AppEnv = {
  Bindings: Env;
  Variables: { visitor?: { kid: string }; admin?: true };
};
