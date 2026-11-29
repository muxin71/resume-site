import type { VersionMeta, VersionStore, TagMeta, FileContent } from "./types";
import { sha256Hex } from "../crypto";

type Row = { sha: string; parent_sha: string | null; message: string; author: string; created_at: string };

const toMeta = (r: Row): VersionMeta => ({
  sha: r.sha,
  parent: r.parent_sha,
  message: r.message,
  author: r.author,
  date: r.created_at,
});

const COLS = "sha,parent_sha,message,author,created_at";

export class D1Store implements VersionStore {
  readonly backend = "d1" as const;
  constructor(private db: D1Database) {}

  async head() {
    const r = await this.db.prepare(`SELECT ${COLS} FROM versions ORDER BY created_at DESC, rowid DESC LIMIT 1`).first<Row>();
    return r ? toMeta(r) : null;
  }

  async read(ref: string) {
    let sha = ref;
    if (ref === "HEAD") {
      const h = await this.head();
      if (!h) return null;
      sha = h.sha;
    } else {
      const t = await this.db.prepare("SELECT sha FROM tags WHERE name=?").bind(ref).first<{ sha: string }>();
      if (t) sha = t.sha;
      else if (!/^[0-9a-f]{4,40}$/.test(ref)) return null;
    }
    const r = await this.db
      .prepare(`SELECT ${COLS},resume_yaml FROM versions WHERE sha LIKE ? LIMIT 2`)
      .bind(`${sha}%`)
      .all<Row & { resume_yaml: string }>();
    if (r.results.length !== 1) return null;
    const row = r.results[0];
    return { meta: toMeta(row), yaml: row.resume_yaml };
  }

  async commit(yaml: string, message: string, opts: { files?: Record<string, FileContent>; author?: string } = {}) {
    const parent = await this.head();
    const author = opts.author ?? "admin";
    const date = new Date().toISOString();
    const sha = (await sha256Hex(`${parent?.sha ?? ""}\n${date}\n${message}\n${yaml}`)).slice(0, 40);
    const stmts = [
      this.db
        .prepare("INSERT INTO versions (sha,parent_sha,message,author,created_at,resume_yaml) VALUES (?,?,?,?,?,?)")
        .bind(sha, parent?.sha ?? null, message, author, date, yaml),
      ...Object.entries(opts.files ?? {}).map(([path, c]) =>
        this.db
          .prepare("INSERT INTO version_files (version_sha,path,content) VALUES (?,?,?)")
          .bind(sha, path, typeof c === "string" ? c : `base64:${c.base64}`),
      ),
    ];
    await this.db.batch(stmts);
    return { sha, parent: parent?.sha ?? null, message, author, date };
  }

  async log(limit = 100) {
    const r = await this.db.prepare(`SELECT ${COLS} FROM versions ORDER BY created_at DESC, rowid DESC LIMIT ?`).bind(limit).all<Row>();
    return r.results.map(toMeta);
  }

  async tags() {
    const r = await this.db.prepare("SELECT name,sha,note,created_at FROM tags ORDER BY created_at DESC").all<{
      name: string; sha: string; note: string | null; created_at: string;
    }>();
    return r.results.map((t) => ({ name: t.name, sha: t.sha, note: t.note, date: t.created_at }));
  }

  async tag(name: string, sha: string, note?: string): Promise<TagMeta> {
    const date = new Date().toISOString();
    await this.db.prepare("INSERT INTO tags (name,sha,note,created_at) VALUES (?,?,?,?)").bind(name, sha, note ?? null, date).run();
    return { name, sha, note: note ?? null, date };
  }

  async deleteTag(name: string) {
    await this.db.prepare("DELETE FROM tags WHERE name=?").bind(name).run();
  }

  async readFile(path: string) {
    const r = await this.db
      .prepare(
        "SELECT f.content FROM version_files f JOIN versions v ON v.sha=f.version_sha WHERE f.path=? ORDER BY v.created_at DESC LIMIT 1",
      )
      .bind(path)
      .first<{ content: string }>();
    return r && !r.content.startsWith("base64:") ? r.content : null;
  }

  async listFiles(prefix: string) {
    const p = prefix.endsWith("/") ? prefix : `${prefix}/`;
    const r = await this.db
      .prepare("SELECT DISTINCT path FROM version_files WHERE substr(path, 1, ?) = ? ORDER BY path")
      .bind(p.length, p)
      .all<{ path: string }>();
    return r.results.map((x) => x.path);
  }
}
