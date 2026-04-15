import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const distRoot = resolve(process.cwd(), "dist");
const readerHtmlPath = resolve(distRoot, "src/reader/reader.html");
const manifestPath = resolve(distRoot, "manifest.json");

function fail(message) {
  console.error(`[build-smoke] ${message}`);
  process.exit(1);
}

if (!existsSync(readerHtmlPath)) {
  fail("缺少 dist/src/reader/reader.html；点击提取后 reader 页面会直接 404。");
}

if (!existsSync(manifestPath)) {
  fail("缺少 dist/manifest.json。");
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
if (manifest.options_page !== "src/options/options.html") {
  fail(`options_page 异常，当前值为 ${JSON.stringify(manifest.options_page)}。`);
}

const readerHtml = readFileSync(readerHtmlPath, "utf8");
if (!readerHtml.includes("src/reader/reader-") && !readerHtml.includes("assets/src/reader/reader-")) {
  fail("reader.html 未正确注入 reader 脚本入口。");
}

console.log("[build-smoke] reader/options 构建入口检查通过。");
