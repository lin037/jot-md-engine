import init, { get_font_info, TypstCompilerBuilder } from "@myriaddreamin/typst-ts-web-compiler";
import wasm from "@myriaddreamin/typst-ts-web-compiler/wasm?url";
import sans from "@expo-google-fonts/noto-sans-sc/400Regular/NotoSansSC_400Regular.ttf?url";
import serif from "@expo-google-fonts/noto-serif-sc/400Regular/NotoSerifSC_400Regular.ttf?url";
import emoji from "@expo-google-fonts/noto-emoji/400Regular/NotoEmoji_400Regular.ttf?url";
import arabic from "@expo-google-fonts/noto-sans-arabic/400Regular/NotoSansArabic_400Regular.ttf?url";
import hebrew from "@expo-google-fonts/noto-sans-hebrew/400Regular/NotoSansHebrew_400Regular.ttf?url";
import template from "../../export-lab/layout.typ?raw";
import type { ExportNode, ExportOptions } from "../../export-lab/project.js";

export interface PdfInput {
  nodes: ExportNode[];
  options: ExportOptions;
  serif: boolean;
  font: Blob | undefined;
  colors: Record<string, string>;
  assets: { name: string; width: number; height: number; bytes: ArrayBuffer }[];
}

export type PdfResult = { bytes: Uint8Array<ArrayBuffer>; fonts: number; typeset: number };

async function compile({ nodes, options, serif: useSerif, font, colors, assets }: PdfInput) {
  const start = performance.now();
  const [, response] = await Promise.all([
    init({ module_or_path: wasm }),
    fetch(useSerif ? serif : sans),
  ]);
  if (!response.ok) throw new Error("Could not load the PDF font");
  const builder = new TypstCompilerBuilder();
  builder.set_dummy_access_model();
  options.font = [useSerif ? "Noto Serif SC" : "Noto Sans SC"];
  if (font) {
    const bytes = new Uint8Array(await font.arrayBuffer());
    const family = get_font_info(bytes)?.info?.[0]?.family;
    if (!family) throw new Error("Unsupported PDF font");
    options.font.unshift(family);
    await builder.add_raw_font(bytes);
  }
  await builder.add_raw_font(new Uint8Array(await response.arrayBuffer()));
  const content = JSON.stringify(nodes);
  const fallbacks = [
    [/\p{Extended_Pictographic}/u, "Noto Emoji", emoji],
    [/\p{Script=Arabic}/u, "Noto Sans Arabic", arabic],
    [/\p{Script=Hebrew}/u, "Noto Sans Hebrew", hebrew],
  ] as const;
  for (const [pattern, name, url] of fallbacks) {
    if (!pattern.test(content)) continue;
    const response = await fetch(url);
    if (!response.ok) throw new Error("Could not load " + name);
    await builder.add_raw_font(new Uint8Array(await response.arrayBuffer()));
    options.font.push(name);
  }
  const compiler = await builder.build();
  const prepared = performance.now();
  // Only the bundled template is executable. Document text stays in the JSON input.
  compiler.add_source("/main.typ", template);
  const files = Object.fromEntries(assets.map(({ bytes, ...info }) => {
    compiler.map_shadow("/" + info.name, new Uint8Array(bytes));
    return [info.name, info];
  }));
  compiler.map_shadow("/document.json", new TextEncoder().encode(JSON.stringify({ nodes, assets: files, options, colors })));
  const { result, diagnostics } = compiler.compile("/main.typ", [], "pdf", 1);
  if (!(result instanceof Uint8Array) || !result.length) throw new Error(JSON.stringify(diagnostics));
  return { bytes: result, fonts: prepared - start, typeset: performance.now() - prepared };
}

self.onmessage = (event: MessageEvent<PdfInput>) => {
  void compile(event.data).then(result => self.postMessage(result, { transfer: [result.bytes.buffer] }),
    error => self.postMessage({ error: String(error) }));
};
