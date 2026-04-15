import { resolve } from "node:path";
import { defineConfig } from "vite";
import { crx } from "@crxjs/vite-plugin";
import manifest from "./manifest.json";

export default defineConfig({
  plugins: [crx({ manifest })],
  build: {
    rollupOptions: {
      input: {
        "src/reader/reader": resolve(__dirname, "src/reader/reader.html")
      }
    }
  },
  test: {
    environment: "jsdom",
    include: ["src/tests/**/*.test.ts"]
  }
});
