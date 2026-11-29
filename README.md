# resume-site

带访问密钥、版本记录和 AI 简历助手的极客风个人简历站。

- 前端：React + Tailwind（`src/web`）
- 后端：Cloudflare Workers + Hono（`src/worker`），D1 存密钥与访问日志
- 数据：`resume.yaml`，每条内容带 `sources` 出处（结构见 `src/shared/schema.ts`）
- 公开仓库只含虚构示例 `data-seed/resume.example.yaml`；真实简历放 `data-seed/resume.local.yaml`（gitignore）或私有数据仓库

## 本地开发

```bash
npm install
node scripts/setup-admin.mjs        # 设置管理员密码，手机验证器扫码，写入 .dev.vars
npm run db:migrate:local            # 初始化本地数据库
npm run dev                         # http://localhost:5173  管理后台 /admin
npm test                            # 单元测试
ADMIN_PASSWORD=你的密码 node scripts/smoke.mjs   # 端到端冒烟测试（需先 npm run dev；加 SMOKE_WRITE=1 测试版本写入）
```

## 机密信息

API Key、管理员密码哈希、会话密钥只放在 `.dev.vars`（本地，已 gitignore）或 `wrangler secret put`（线上），
不进代码仓库，也不会下发到浏览器。
