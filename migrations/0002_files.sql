-- D1 后端下随版本提交的附加文件（工作日志原话、上传的原始文档等）
CREATE TABLE version_files (
  version_sha TEXT NOT NULL,
  path        TEXT NOT NULL,
  content     TEXT NOT NULL,      -- 文本原文；二进制文件以 base64: 前缀存储
  PRIMARY KEY (version_sha, path)
);
CREATE INDEX idx_vfiles_path ON version_files(path);
