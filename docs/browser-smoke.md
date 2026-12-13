# 双屏浏览器冒烟验证

仅使用合成示例。使用仓库锁定的 Playwright 和 Chromium 无头浏览器，验证真实按钮、前后台展示和服务响应。单元测试继续覆盖规则边界，浏览器检查单独执行，避免日常单测依赖浏览器安装。

## 本地运行

在仓库根目录使用支持 `node:sqlite` 的 Node.js 运行。

```bash
npm ci
PLAYWRIGHT_SKIP_BROWSER_GC=1 npx playwright install --only-shell chromium
npm run test:browser
```

脚本为本次运行启动独立临时端口和 SQLite 内存数据库，退出时关闭服务及浏览器。浏览器视口为 1440×960。合成报案时间固定为业务时区上午 10 点，避免夜间分流影响日间断言。

| 操作 | 可见结果 |
| --- | --- |
| 输入合成刮擦示例，估损 3200 元，点击运行分流 | 前台显示放行自助，后台显示 D9_SELF_SERVICE 和影像校验步骤 |
| 同金额输入拒绝自助，再次运行 | 前台提示人工确认，后台更新为 D9_NEED_CONSENT 和转人工步骤 |
| 点击核损锁 R4 | 护栏输出 R4_ASSESSMENT_LOCK，结果为 deny |

任何一步未观察到预期结果、启动失败或页面脚本异常，命令以非零状态退出。此测试不覆盖生产登录、外部平台或真实客户数据。

## 持续集成

两项必需检查保留原名。业务脱敏统一由 `Scan for sensitive content` 执行一次。原有 `Typecheck, test and sanitize` 检查在单元测试与治理检查通过后运行浏览器验证。仅同一个 PR 的新运行取消旧运行，主干每次推送分别检查。Linux 运行环境另需 Playwright 的浏览器系统依赖，由工作流的 `--with-deps` 安装。
