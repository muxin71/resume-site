#!/usr/bin/env node
// 生成管理员凭据：密码哈希 + TOTP 两步验证密钥 + 会话签名密钥
// 用法：
//   node scripts/setup-admin.mjs            交互输入密码，写入 .dev.vars（本地开发）
//   node scripts/setup-admin.mjs --print    只打印，用于线上 `wrangler secret put`
//
// 这是启动器：只用老语法，保证 Node 版本过低时也能给出清晰提示，而不是语法错误。
var major = Number(process.versions.node.split(".")[0]);
if (major < 22) {
  console.error(
    "当前终端的 Node 版本是 v" + process.versions.node + "，本项目需要 Node 22。\n\n" +
    "请执行下面任意一种方式后重试：\n" +
    "  1) 关闭当前终端，重新打开一个新终端\n" +
    "  2) 或在当前终端运行：source ~/.bashrc && nvm use 22\n",
  );
  process.exit(1);
}
import("./lib/setup-admin-main.mjs").catch(function (e) {
  console.error(e);
  process.exit(1);
});
