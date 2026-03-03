# X + arXiv 回归操作手册

## 1. 环境准备

1. 进入项目目录：
```bash
cd /Users/siancao/tmp/chrome-content-exporter
```

2. 安装依赖（首次或依赖变更后）：
```bash
npm install --cache .npm-cache
```

3. 构建扩展：
```bash
npm run build
```

4. Chrome 扩展加载方式：
- 打开 `chrome://extensions`
- 开启开发者模式
- 加载已解压扩展目录：
  `/Users/siancao/tmp/chrome-content-exporter/dist`

## 2. 固定 URL 回归集

- `https://x.com/aparnadhinak/status/2026798086291427435`
- `https://x.com/koylanai/article/2025286163641118915`
- `https://arxiv.org/html/2602.16819v1`

## 3. 命令清单

1. 单元测试：
```bash
cd /Users/siancao/tmp/chrome-content-exporter
npm run test
```

2. 构建验证：
```bash
cd /Users/siancao/tmp/chrome-content-exporter
npm run build
```

3. 端到端回归：
```bash
cd /Users/siancao/tmp/chrome-content-exporter
npm run test:e2e:agent-browser
```

4. 可选：指定 URL 精确回归
```bash
cd /Users/siancao/tmp/chrome-content-exporter
bash ./scripts/agent-browser-regression.sh \
  "https://x.com/koylanai/article/2025286163641118915" \
  "https://x.com/aparnadhinak/status/2026798086291427435" \
  "https://arxiv.org/html/2602.16819v1"
```

## 4. 通过标准

必须全部满足：
- 三条固定 URL 全部 PASS。
- X 页面无巨型图标（认证徽章/头像等）。
- X 页面无内嵌重复（同一 status 不出现“双份正文+卡片”）。
- arXiv 页面图片可见，关键版式可读（表格/公式/图注不崩）。
- 导出链路可触发：print-pdf、image-pdf、epub、long-image。

## 5. 失败分流

出现失败时，按以下四类定位，不要盲目试错：

1. X 提取
- 重点排查：X URL 分流、锚点识别、embed 去重、翻译配对。
- 入口文件：
  - `/Users/siancao/tmp/chrome-content-exporter/src/content/extract-main.ts`
  - `/Users/siancao/tmp/chrome-content-exporter/src/content/x-renderer.ts`

2. arXiv 清洗
- 重点排查：`<base href>` 绝对化、`ltx_*` 结构保留、表格/公式/figure 语义。
- 入口文件：
  - `/Users/siancao/tmp/chrome-content-exporter/src/content/clean-html.ts`
  - `/Users/siancao/tmp/chrome-content-exporter/src/reader/reader.css`

3. 导出层
- 重点排查：EPUB XHTML 合法化、图片 fetch 降级 warning、长图分片。
- 入口文件：
  - `/Users/siancao/tmp/chrome-content-exporter/src/exporters/export-epub.ts`
  - `/Users/siancao/tmp/chrome-content-exporter/src/exporters/export-long-image.ts`

4. 测试钩子
- 重点排查：`__ce_test_hook=1` 是否命中、自动化触发是否等价真实流程。
- 入口文件：
  - `/Users/siancao/tmp/chrome-content-exporter/scripts/agent-browser-regression.sh`

## 6. 最小修复原则

- 一次只改一类根因，不同时改“提取 + 清洗 + 渲染”多层逻辑。
- 每个修复至少补一个单测断言，并复跑固定 URL。
- 失败时优先更新 `pitfall-matrix.md` 对应条目，再提交代码修复。
