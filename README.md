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

## 项目内技能

站点专用提取诊断/实现技能：

- [`skills/site-content-adapters/SKILL.md`](/Users/siancao/work/ai/vibecoding/chrome-content-exporter/skills/site-content-adapters/SKILL.md)
