#!/usr/bin/env bash
# 初始化私有数据仓库：把本地真实简历作为第一个版本推送到 GitHub 私有仓库
# 用法：scripts/init-data-repo.sh <owner/repo> [原始简历文件]
set -euo pipefail

REPO="${1:?用法: $0 <owner/repo> [原始简历文件]}"
ORIGINAL="${2:-}"
SITE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
DATA_DIR="${DATA_DIR:-$HOME/resume-data}"
SEED="$SITE_DIR/data-seed/resume.local.yaml"

[ -f "$SEED" ] || { echo "找不到 $SEED"; exit 1; }
if [ -e "$DATA_DIR" ]; then echo "$DATA_DIR 已存在，请先确认或更换 DATA_DIR"; exit 1; fi

# 确认远程仓库是私有的（未登录访问公开 API：私有仓库返回 404）
code=$(curl -s -o /dev/null -w '%{http_code}' "https://api.github.com/repos/$REPO")
if [ "$code" = "200" ]; then echo "✗ $REPO 是公开仓库！真实简历只能放在私有仓库。"; exit 1; fi

git clone -q "git@github.com:$REPO.git" "$DATA_DIR" 2>/dev/null || { mkdir -p "$DATA_DIR"; git -C "$DATA_DIR" init -q -b main; git -C "$DATA_DIR" remote add origin "git@github.com:$REPO.git"; }
cd "$DATA_DIR"
git config user.name "$(git -C "$SITE_DIR" config user.name)"
git config user.email "$(git -C "$SITE_DIR" config user.email)"

mkdir -p journal uploads
cp "$SEED" resume.yaml
touch journal/.gitkeep
if [ -n "$ORIGINAL" ]; then cp "$ORIGINAL" "uploads/$(basename "$ORIGINAL")"; fi

cat > README.md <<'EOF'
# resume-data（私有）

简历站的数据仓库，由 resume-site 读写。**每一次提交就是简历的一个版本。**

- `resume.yaml` — 简历本体，每条内容带 sources 出处
- `journal/` — 与简历助手沟通时的原话存档（事实来源）
- `uploads/` — 上传过的原始文档
- git tag — 冻结的投递版本
EOF

git add -A
git commit -q -m "init: 从原始简历 PDF 导入"
git push -q -u origin main
echo "✓ 已推送到 $REPO"
git log --oneline
