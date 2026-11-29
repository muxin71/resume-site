-- 简历版本（DATA_BACKEND=d1 时使用；github 后端时版本存在 git 中，此表不用）
CREATE TABLE versions (
  sha         TEXT PRIMARY KEY,
  parent_sha  TEXT,
  message     TEXT NOT NULL,
  author      TEXT NOT NULL DEFAULT 'admin',
  created_at  TEXT NOT NULL,
  resume_yaml TEXT NOT NULL
);
CREATE INDEX idx_versions_created ON versions(created_at);

-- 命名版本（冻结的投递版本）
CREATE TABLE tags (
  name       TEXT PRIMARY KEY,
  sha        TEXT NOT NULL,
  note       TEXT,
  created_at TEXT NOT NULL
);

-- 访客密钥：只存 SHA-256 哈希
CREATE TABLE access_keys (
  id           TEXT PRIMARY KEY,
  label        TEXT NOT NULL,
  key_hash     TEXT NOT NULL UNIQUE,
  key_hint     TEXT NOT NULL,          -- 末 4 位，便于辨认
  version_ref  TEXT,                   -- NULL = 始终最新；否则为 tag 名
  show_phone   INTEGER NOT NULL DEFAULT 0,
  expires_at   TEXT,                   -- NULL = 不过期
  revoked      INTEGER NOT NULL DEFAULT 0,
  created_at   TEXT NOT NULL,
  last_used_at TEXT,
  view_count   INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE access_logs (
  id       INTEGER PRIMARY KEY AUTOINCREMENT,
  key_id   TEXT NOT NULL,
  at       TEXT NOT NULL,
  event    TEXT NOT NULL,              -- open / view
  country  TEXT,
  city     TEXT,
  ua       TEXT
);
CREATE INDEX idx_logs_key ON access_logs(key_id, at);
