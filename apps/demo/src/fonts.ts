import jetbrains from "@expo-google-fonts/jetbrains-mono/400Regular/JetBrainsMono_400Regular.ttf?url";
import lora from "@expo-google-fonts/lora/400Regular/Lora_400Regular.ttf?url";

export const systemFont = 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
const preset: Record<string, string> = {
  sans: systemFont,
  serif: 'Georgia, "Songti SC", STSong, "Noto Serif CJK SC", SimSun, serif',
  mono: 'ui-monospace, SFMono-Regular, Consolas, "Liberation Mono", monospace',
  maple: '"Maple Mono NF CN", "Maple Mono CN", "Maple Mono NF", "Maple Mono", ui-monospace, monospace',
};
const files = new Map<string, Blob | string>([["jetbrains", jetbrains], ["lora", lora]]);
const loaded = new Map<string, Promise<Blob>>();
const alias = (key: string) => "JotFont-" + key;

export function printFamilies(key: string): string[] {
  const fallback = key === "serif" || key === "lora"
    ? ["Georgia", "Songti SC", "Noto Serif CJK SC"] : ["Arial", "PingFang SC", "Microsoft YaHei"];
  return files.has(key) ? [alias(key), ...fallback] : fallback;
}

// Keep file bytes in the page session. The PDF worker can read the same Blob without a data URL.
export function loadFont(key: string): Promise<Blob | undefined> {
  const source = files.get(key);
  if (!source) return Promise.resolve(undefined);
  const task = loaded.get(key);
  if (task) return task;
  const load = (async () => {
    const blob = typeof source === "string" ? await (await fetch(source)).blob() : source;
    const face = await new FontFace(alias(key), await blob.arrayBuffer()).load();
    document.fonts.add(face);
    return blob;
  })();
  loaded.set(key, load);
  void load.catch(() => loaded.delete(key));
  return load;
}

export async function editorFont(key: string) {
  if (await loadFont(key)) return alias(key) + ", " + systemFont;
  return preset[key] ?? systemFont;
}

export async function addFont(file: File, editor: HTMLSelectElement, output: HTMLSelectElement) {
  if (!/\.(ttf|otf)$/iu.test(file.name)) throw new Error("Invalid font format");
  const key = "local" + files.size;
  files.set(key, file);
  try {
    await loadFont(key);
  } catch (error) {
    files.delete(key);
    throw error;
  }
  for (const select of [editor, output]) {
    select.add(new Option(file.name.replace(/\.[^.]+$/u, ""), key));
    select.value = key;
    select.dispatchEvent(new Event("change", { bubbles: true }));
  }
}
