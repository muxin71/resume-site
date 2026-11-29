-- 简历助手会话（草稿区）。用户原话在发送时即落库；发布时连同简历修改一起提交到数据仓库 journal/
CREATE TABLE assistant_sessions (
  id            TEXT PRIMARY KEY,
  kind          TEXT NOT NULL,              -- chat / upload
  title         TEXT,
  status        TEXT NOT NULL DEFAULT 'open', -- open / published / discarded
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL,
  proposal_json TEXT,                       -- 当前待确认的修改方案
  upload_name   TEXT,
  upload_text   TEXT,
  published_sha TEXT
);

CREATE TABLE assistant_messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id  TEXT NOT NULL,
  role        TEXT NOT NULL,                -- user / assistant
  content     TEXT NOT NULL,                -- user：原话逐字保存；assistant：回复文本
  meta_json   TEXT,
  created_at  TEXT NOT NULL
);
CREATE INDEX idx_msgs_session ON assistant_messages(session_id, id);
