import type { VersionMeta, VersionStore, TagMeta, FileContent } from "./types";
import { RESUME_PATH } from "./types";

/**
 * GitHub 私有仓库存储：每个版本就是一次真实的 git commit，命名版本就是 git tag。
 * 通过 REST API 读写，令牌只需对数据仓库的 Contents 读写权限。
 * 已提交的内容按 sha 永久缓存到 KV；HEAD 指针短期缓存，提交后立即失效。
 */
export class GitHubStore implements VersionStore {
  readonly backend = "github" as const;
  private base: string;

  constructor(
    private token: string,
    repo: string,
    private kv: KVNamespace,
    private branch = "main",
  ) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error("GITHUB_DATA_REPO 格式应为 owner/repo");
    this.base = `https://api.github.com/repos/${repo}`;
  }

  private async gh<T>(path: string, init: RequestInit & { raw?: boolean } = {}): Promise<T> {
    const res = await fetch(this.base + path, {
      ...init,
      headers: {
        authorization: `Bearer ${this.token}`,
        accept: init.raw ? "application/vnd.github.raw+json" : "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "resume-site",
        ...(init.body ? { "content-type": "application/json" } : {}),
      },
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new GitHubError(res.status, `GitHub ${init.method ?? "GET"} ${path} → ${res.status} ${text.slice(0, 200)}`);
    }
    if (res.status === 204) return undefined as T;
    return (init.raw ? await res.text() : await res.json()) as T;
  }

  private toMeta(c: GhCommit): VersionMeta {
    return {
      sha: c.sha,
      parent: c.parents[0]?.sha ?? null,
      message: c.commit.message,
      author: c.commit.author?.name ?? "unknown",
      date: c.commit.author?.date ?? c.commit.committer?.date ?? "",
    };
  }

  async head() {
    const cached = await this.kv.get<VersionMeta>("gh:head", "json");
    if (cached) return cached;
    const list = await this.gh<GhCommit[]>(`/commits?sha=${this.branch}&path=${RESUME_PATH}&per_page=1`).catch((e) => {
      if (e instanceof GitHubError && e.status === 409) return []; // 空仓库
      throw e;
    });
    const meta = list[0] ? this.toMeta(list[0]) : null;
    if (meta) await this.kv.put("gh:head", JSON.stringify(meta), { expirationTtl: 60 });
    return meta;
  }

  private async resolve(ref: string): Promise<string | null> {
    if (ref === "HEAD") return (await this.head())?.sha ?? null;
    const tag = await this.gh<GhRef>(`/git/ref/tags/${encodeURIComponent(ref)}`).catch(() => null);
    if (tag) return tag.object.type === "commit" ? tag.object.sha : (await this.gh<GhTag>(`/git/tags/${tag.object.sha}`)).object.sha;
    return /^[0-9a-f]{4,40}$/.test(ref) ? ref : null;
  }

  async read(ref: string) {
    const sha = await this.resolve(ref);
    if (!sha) return null;
    if (sha.length === 40) {
      const hit = await this.kv.get<{ meta: VersionMeta; yaml: string }>(`gh:v:${sha}`, "json");
      if (hit) return hit;
    }
    try {
      const commit = await this.gh<GhCommit>(`/commits/${sha}`);
      const yaml = await this.gh<string>(`/contents/${RESUME_PATH}?ref=${commit.sha}`, { raw: true });
      const v = { meta: this.toMeta(commit), yaml };
      await this.kv.put(`gh:v:${commit.sha}`, JSON.stringify(v)); // 已提交内容不可变，永久缓存
      return v;
    } catch (e) {
      if (e instanceof GitHubError && (e.status === 404 || e.status === 422)) return null;
      throw e;
    }
  }

  async commit(yaml: string, message: string, opts: { files?: Record<string, FileContent>; author?: string } = {}) {
    const files: Record<string, FileContent> = { [RESUME_PATH]: yaml, ...opts.files };
    for (let attempt = 0; attempt < 2; attempt++) {
      const ref = await this.gh<GhRef>(`/git/ref/heads/${this.branch}`);
      const parentSha = ref.object.sha;
      const parent = await this.gh<{ tree: { sha: string } }>(`/git/commits/${parentSha}`);
      const tree = await Promise.all(
        Object.entries(files).map(async ([path, c]) => {
          const blob = await this.gh<{ sha: string }>(`/git/blobs`, {
            method: "POST",
            body: JSON.stringify(typeof c === "string" ? { content: c, encoding: "utf-8" } : { content: c.base64, encoding: "base64" }),
          });
          return { path, mode: "100644", type: "blob", sha: blob.sha };
        }),
      );
      const newTree = await this.gh<{ sha: string }>(`/git/trees`, {
        method: "POST",
        body: JSON.stringify({ base_tree: parent.tree.sha, tree }),
      });
      const fullMessage = opts.author && opts.author !== "admin" ? `${message}\n\nvia: ${opts.author}` : message;
      const commit = await this.gh<GhGitCommit>(`/git/commits`, {
        method: "POST",
        body: JSON.stringify({ message: fullMessage, tree: newTree.sha, parents: [parentSha] }),
      });
      try {
        await this.gh(`/git/refs/heads/${this.branch}`, { method: "PATCH", body: JSON.stringify({ sha: commit.sha, force: false }) });
      } catch (e) {
        if (e instanceof GitHubError && e.status === 422 && attempt === 0) continue; // 并发写入，重试一次
        throw e;
      }
      await this.kv.delete("gh:head");
      return {
        sha: commit.sha,
        parent: parentSha,
        message: fullMessage,
        author: commit.author?.name ?? "admin",
        date: commit.author?.date ?? new Date().toISOString(),
      };
    }
    throw new Error("提交失败：数据仓库被并发修改，请重试");
  }

  async log(limit = 100) {
    const list = await this.gh<GhCommit[]>(`/commits?sha=${this.branch}&path=${RESUME_PATH}&per_page=${Math.min(limit, 100)}`);
    return list.map((c) => this.toMeta(c));
  }

  async tags(): Promise<TagMeta[]> {
    const refs = await this.gh<GhRef[]>(`/git/matching-refs/tags/`);
    return refs
      .filter((r) => r.object.type === "commit")
      .map((r) => ({ name: decodeURIComponent(r.ref.replace("refs/tags/", "")), sha: r.object.sha, note: null, date: "" }))
      .reverse();
  }

  async tag(name: string, sha: string, note?: string): Promise<TagMeta> {
    await this.gh(`/git/refs`, { method: "POST", body: JSON.stringify({ ref: `refs/tags/${name}`, sha }) });
    return { name, sha, note: note ?? null, date: new Date().toISOString() };
  }

  async deleteTag(name: string) {
    await this.gh(`/git/refs/tags/${encodeURIComponent(name)}`, { method: "DELETE" });
  }

  async readFile(path: string) {
    try {
      return await this.gh<string>(`/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${this.branch}`, { raw: true });
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return null;
      throw e;
    }
  }

  async listFiles(prefix: string) {
    const dir = prefix.replace(/\/$/, "");
    try {
      const items = await this.gh<{ path: string; type: string }[]>(
        `/contents/${dir.split("/").map(encodeURIComponent).join("/")}?ref=${this.branch}`,
      );
      return items.filter((i) => i.type === "file").map((i) => i.path).sort();
    } catch (e) {
      if (e instanceof GitHubError && e.status === 404) return [];
      throw e;
    }
  }
}

export class GitHubError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

type GhCommit = {
  sha: string;
  parents: { sha: string }[];
  commit: { message: string; author?: { name: string; date: string }; committer?: { date: string } };
};
type GhGitCommit = { sha: string; author?: { name: string; date: string } };
type GhRef = { ref: string; object: { sha: string; type: "commit" | "tag" } };
type GhTag = { object: { sha: string } };
