import type { Env } from "../env";
import type { VersionStore } from "./types";
import { D1Store } from "./d1";

// 种子数据：本地有 resume.local.yaml（真实简历，已 gitignore）就用它，否则用公开的示例简历
const seeds = import.meta.glob<string>("../../../data-seed/*.yaml", { query: "?raw", import: "default", eager: true });
const localSeed = Object.entries(seeds).find(([p]) => p.endsWith("resume.local.yaml"))?.[1];
const seedYaml = localSeed ?? seeds["../../../data-seed/resume.example.yaml"];

export function getStore(env: Env): VersionStore {
  // github 后端在第 3 阶段接入
  return new D1Store(env.DB);
}

/** 首次运行时用种子数据创建第一个版本 */
export async function ensureSeeded(store: VersionStore) {
  if (!(await store.head()))
    await store.commit(seedYaml, localSeed ? "init: 从原始简历 PDF 导入" : "init: 示例简历", "system");
}
