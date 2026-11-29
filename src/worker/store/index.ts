import type { Env } from "../env";
import type { VersionStore } from "./types";
import { D1Store } from "./d1";
import { GitHubStore } from "./github";

// 种子数据仅用于本地开发（D1 后端首次运行）：有 resume.local.yaml（真实简历，已 gitignore）就用它，否则用公开的示例简历。
// 用 DEV 判断包住 glob：生产构建时整段被摇树删除，真实简历不会进入部署包。
const seeds: Record<string, string> = import.meta.env.DEV
  ? import.meta.glob<string>("../../../data-seed/*.yaml", { query: "?raw", import: "default", eager: true })
  : {};
const localSeed = Object.entries(seeds).find(([p]) => p.endsWith("resume.local.yaml"))?.[1];
const seedYaml = localSeed ?? seeds["../../../data-seed/resume.example.yaml"];

/** 配置了 GITHUB_TOKEN + GITHUB_DATA_REPO 就用 GitHub 私有仓库，否则用 D1 */
export function getStore(env: Env): VersionStore {
  if (env.GITHUB_TOKEN && env.GITHUB_DATA_REPO) return new GitHubStore(env.GITHUB_TOKEN, env.GITHUB_DATA_REPO, env.KV);
  return new D1Store(env.DB);
}

/** D1 后端首次运行时用种子数据创建第一个版本；GitHub 后端由 scripts/init-data-repo.sh 初始化 */
export async function ensureSeeded(store: VersionStore) {
  if (store.backend === "d1" && seedYaml && !(await store.head()))
    await store.commit(seedYaml, localSeed ? "init: 从原始简历 PDF 导入" : "init: 示例简历", { author: "system" });
}
