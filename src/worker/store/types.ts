export interface VersionMeta {
  sha: string;
  parent: string | null;
  message: string;
  author: string;
  date: string; // ISO
}

export interface TagMeta {
  name: string;
  sha: string;
  note: string | null;
  date: string;
}

/** 附加文件：文本，或二进制（base64） */
export type FileContent = string | { base64: string };

export const RESUME_PATH = "resume.yaml";

/**
 * 版本存储抽象：D1（本地/备用）与 GitHub 私有仓库（线上）两种实现。
 * 一个版本 = 一次修改了 resume.yaml 的提交；工作日志、上传文档作为附加文件随同一次提交入库。
 */
export interface VersionStore {
  readonly backend: "d1" | "github";
  head(): Promise<VersionMeta | null>;
  /** ref 可以是 sha（可缩写）、tag 名，或 "HEAD" */
  read(ref: string): Promise<{ meta: VersionMeta; yaml: string } | null>;
  commit(yaml: string, message: string, opts?: { files?: Record<string, FileContent>; author?: string }): Promise<VersionMeta>;
  log(limit?: number): Promise<VersionMeta[]>;
  tags(): Promise<TagMeta[]>;
  tag(name: string, sha: string, note?: string): Promise<TagMeta>;
  deleteTag(name: string): Promise<void>;
  /** 读取最新版本中的附加文件（文本） */
  readFile(path: string): Promise<string | null>;
  /** 列出某个目录下的附加文件路径 */
  listFiles(prefix: string): Promise<string[]>;
}
