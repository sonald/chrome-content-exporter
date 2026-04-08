# Chrome Content Exporter

## 正确加载方式（避免 .ts MIME 报错）

1. 进入项目目录：
   `cd /Users/siancao/work/ai/vibecoding/chrome-content-exporter`
2. 安装依赖（首次）：
   `npm install --cache .npm-cache`
3. 构建：
   `npm run build`
4. 在 Chrome 打开 `chrome://extensions`，开启开发者模式。
5. 点击“加载已解压的扩展程序”，选择：
   `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/dist`

注意：
- 不要选择项目根目录 `/Users/siancao/work/ai/vibecoding/chrome-content-exporter`。
- 根目录 manifest 指向的是源码入口（.ts），Chrome 不能直接加载 TypeScript 文件。

## 快捷键提取

扩展支持快捷键触发提取当前页面正文：

- `Alt+Shift+E`

触发后会直接打开阅读页（`reader.html`），无需手动点 popup 按钮。

## 使用 agent-browser 自动回归测试

脚本路径：

- `/Users/siancao/work/ai/vibecoding/chrome-content-exporter/scripts/agent-browser-regression.sh`

运行默认回归集（X Status + X Article + arXiv）：

```bash
cd /Users/siancao/work/ai/vibecoding/chrome-content-exporter
npm run test:e2e:agent-browser
```

运行指定 URL：

```bash
cd /Users/siancao/work/ai/vibecoding/chrome-content-exporter
bash ./scripts/agent-browser-regression.sh "https://arxiv.org/html/2602.16819v1" "https://x.com/aparnadhinak/status/2026798086291427435"
```

运行压力回归（默认同一外网页面重复 12 轮，校验 session 回收与缓存上限）：

```bash
cd /Users/siancao/work/ai/vibecoding/chrome-content-exporter
npm run test:e2e:agent-browser:stress
```

脚本会做这些事情：

1. 用 `agent-browser --extension dist` 启动并加载扩展。
2. 打开目标 URL（自动追加 `__ce_test_hook=1` 参数，仅用于自动化触发）。
3. 通过内容脚本 test hook 触发提取（不依赖浏览器快捷键）。
4. 检查是否进入 `reader.html` 且正文状态正常。
5. 对首个 smoke case 触发一次长图导出 smoke，并拦截下载 API，避免系统保存对话框阻塞。
6. 关闭 reader 后重新打开同一个 `reader.html?sessionId=...`，确认会话已失效。
7. 在压力模式下重复多轮提取，检查缓存条目不会超过上限。
8. 输出截图、页面文本和报告到 `tmp/agent-browser-regression/<timestamp>/`。

## 项目内技能

站点专用提取诊断/实现技能：

- [`skills/site-content-adapters/SKILL.md`](/Users/siancao/work/ai/vibecoding/chrome-content-exporter/skills/site-content-adapters/SKILL.md)
