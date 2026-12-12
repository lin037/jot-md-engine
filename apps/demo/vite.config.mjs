import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { defineConfig } from "vite";

import { editorChunkGroups } from "../../scripts/build/vite-editor-chunks.mjs";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root,
  base: "./",
  plugins: [{
    name: "demo-pdf-notices",
    apply: "build",
    generateBundle() {
      const notices = [
        ["JetBrains Mono", "@expo-google-fonts/jetbrains-mono/LICENSE_FONT"],
        ["Lora", "@expo-google-fonts/lora/LICENSE_FONT"],
        ["Noto Emoji", "@expo-google-fonts/noto-emoji/LICENSE_FONT"],
        ["Noto Sans Arabic", "@expo-google-fonts/noto-sans-arabic/LICENSE_FONT"],
        ["Noto Sans Hebrew", "@expo-google-fonts/noto-sans-hebrew/LICENSE_FONT"],
        ["Noto Sans SC", "@expo-google-fonts/noto-sans-sc/LICENSE_FONT"],
        ["Noto Serif SC", "@expo-google-fonts/noto-serif-sc/LICENSE_FONT"],
        ["html-to-image", "html-to-image/LICENSE"],
        ["PDF.js and @myriaddreamin/typst-ts-web-compiler", "pdfjs-dist/LICENSE"],
      ];
      const source = notices.map(([title, file]) =>
        title + "\n" + readFileSync(new URL("./node_modules/" + file, import.meta.url), "utf8")
      ).join("\n\n");
      this.emitFile({ type: "asset", fileName: "pdf-notices.txt", source });
    },
  }],
  optimizeDeps: { include: ["mermaid", "@mermaid-js/layout-elk"] },
  worker: {
    format: "es",
  },
  build: {
    outDir: "../../dist/demo",
    emptyOutDir: true,
    sourcemap: true,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            ...editorChunkGroups,
            {
              name: "demo-panels",
              test: /[\\/]apps[\\/]demo[\\/]src[\\/](?:runtime-panel|style-lab)\.ts$/u,
              tags: ["$initial"],
            },
          ],
        },
      },
    },
  },
  server: {
    host: "127.0.0.1",
    port: 4173,
    strictPort: true,
  },
});
