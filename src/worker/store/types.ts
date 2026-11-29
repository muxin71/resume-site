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

/** 版本存储抽象：D1（本地/备用）与 GitHub 私有仓库（线上）两种实现 */
export interface VersionStore {
  head(): Promise<VersionMeta | null>;
  /** ref 可以是 sha、tag 名，或 "HEAD" */
  read(ref: string): Promise<{ meta: VersionMeta; yaml: string } | null>;
  commit(yaml: string, message: string, author?: string): Promise<VersionMeta>;
  log(limit?: number): Promise<VersionMeta[]>;
  tags(): Promise<TagMeta[]>;
  tag(name: string, sha: string, note?: string): Promise<TagMeta>;
  deleteTag(name: string): Promise<void>;
}
