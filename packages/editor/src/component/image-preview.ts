import { createStrokeIcon } from "../components/common/stroke-icon.js";
import { editorI18nAt } from "../core/i18n.js";
import type { EditorImageGallery } from "./image-gallery.js";

const icons = {
  view: ["M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5", "M9 12h6m-3-3v6"],
  previous: ["M15 6l-6 6 6 6"],
  next: ["M9 6l6 6-6 6"],
  close: ["M6 6l12 12M18 6L6 18"],
  plus: ["M5 12h14m-7-7v14"],
  minus: ["M5 12h14"],
  size: ["M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5", "M9 9h6v6H9z"],
  copy: ["M8 8h11v12H8z", "M5 16H4V4h11v1"],
};

/** A single viewer belongs to the editor, independent of its virtualized image nodes. */
export function mountEditorImagePreview(
  root: HTMLElement,
  focusEditor: () => void,
  readGallery: (signal: AbortSignal) => Promise<EditorImageGallery | undefined>,
): () => void {
  const document = root.ownerDocument;
  const window = document.defaultView;
  const i18n = editorI18nAt(root);
  const lifetime = new AbortController();
  const listener = { signal: lifetime.signal };
  const label = (button: HTMLButtonElement, phrase: string) => {
    i18n.bind(button, "aria-label", phrase);
    i18n.bind(button, "title", phrase);
  };
  const control = (className: string, icon: keyof typeof icons, phrase: string) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = className;
    button.append(createStrokeIcon(document, icons[icon]));
    label(button, phrase);
    return button;
  };
  const trigger = control("jot-image-preview-trigger", "view", "View image");
  trigger.hidden = true;
  trigger.setAttribute("aria-haspopup", "dialog");

  const dialog = document.createElement("dialog");
  dialog.className = "jot-image-preview";
  i18n.bind(dialog, "aria-label", "Image preview");
  const header = document.createElement("div");
  header.className = "jot-image-preview__header";
  const caption = document.createElement("span");
  caption.className = "jot-image-preview__caption";
  const count = document.createElement("span");
  count.className = "jot-image-preview__count";
  count.setAttribute("aria-live", "polite");
  const close = control("jot-image-preview__close", "close", "Close");
  close.autofocus = true;
  header.append(caption, count, close);

  const viewport = document.createElement("div");
  viewport.className = "jot-image-preview__viewport";
  const preview = document.createElement("img");
  preview.draggable = false;
  const status = document.createElement("p");
  status.setAttribute("role", "status");
  status.hidden = true;
  viewport.append(status);
  const previous = control("jot-image-preview__previous", "previous", "Previous image");
  const next = control("jot-image-preview__next", "next", "Next image");
  const toolbar = document.createElement("div");
  toolbar.className = "jot-image-preview__toolbar";
  const zoomOut = control("jot-image-preview__zoom-out", "minus", "Zoom out");
  const zoomIn = control("jot-image-preview__zoom-in", "plus", "Zoom in");
  const zoomLabel = document.createElement("output");
  const size = control("jot-image-preview__size", "size", "Original size");
  const copy = control("jot-image-preview__copy", "copy", "Copy image source");
  toolbar.append(zoomOut, zoomLabel, zoomIn, size, copy);
  const feedback = document.createElement("span");
  feedback.className = "jot-image-preview__feedback";
  feedback.setAttribute("role", "status");
  feedback.hidden = true;
  dialog.append(viewport, header, previous, next, toolbar, feedback);
  root.append(trigger, dialog);

  let hovered: HTMLImageElement | undefined;
  let previousFocus: HTMLElement | undefined;
  let pending: AbortController | undefined;
  let gallery: EditorImageGallery | undefined;
  let index = -1;
  let zoom: number | undefined;
  let width = 0, height = 0;
  const hideTrigger = () => {
    hovered = undefined;
    trigger.hidden = true;
  };
  const fitScale = () => Math.min(1, viewport.clientWidth / width, viewport.clientHeight / height);
  const zoomScale = () => zoom ?? fitScale();
  const minimumZoom = () => Math.min(.05, fitScale());
  const draw = () => {
    const ready = width > 0 && height > 0;
    const scale = ready ? zoomScale() : 0;
    zoomLabel.value = ready ? `${Math.round(scale * 100)}%` : "—";
    if (ready) preview.style.width = `${Math.max(1, Math.floor(width * scale))}px`;
    zoomOut.disabled = !ready || scale <= minimumZoom();
    zoomIn.disabled = !ready || scale >= 8;
    size.disabled = !ready;
    label(size, zoom === undefined ? "Original size" : "Fit to window");
  };
  const adjustZoom = (value: number | undefined) => {
    if (!width || !height) return;
    const x = (viewport.scrollLeft + viewport.clientWidth / 2) / viewport.scrollWidth;
    const y = (viewport.scrollTop + viewport.clientHeight / 2) / viewport.scrollHeight;
    zoom = value === undefined ? undefined : Math.min(8, Math.max(minimumZoom(), value));
    draw();
    viewport.scrollTo(x * viewport.scrollWidth - viewport.clientWidth / 2, y * viewport.scrollHeight - viewport.clientHeight / 2);
  };
  const updateNavigation = () => {
    const total = gallery?.images.length ?? 0;
    previous.disabled = index <= 0;
    next.disabled = index < 0 || index + 1 >= total;
    copy.disabled = index < 0;
    count.textContent = index < 0 ? "" : `${index + 1} / ${total}`;
  };
  const imageLoaded = () => {
    if (!dialog.open || width > 0 || !preview.naturalWidth || !preview.naturalHeight) return;
    // Measure detached, before the viewport can change WebKit's intrinsic SVG dimensions.
    width = preview.naturalWidth;
    height = preview.naturalHeight;
    status.hidden = true;
    viewport.prepend(preview);
    draw();
  };
  const show = (url: string, alt: string) => {
    caption.textContent = alt;
    preview.alt = alt;
    preview.remove();
    preview.style.removeProperty("width");
    width = height = 0;
    zoom = undefined;
    feedback.hidden = true;
    viewport.scrollTo(0, 0);
    i18n.bind(status, "textContent", "Loading image…");
    status.hidden = false;
    draw();
    preview.src = url;
    if (preview.complete && preview.currentSrc === preview.src) imageLoaded();
  };
  const move = (delta: number) => {
    const entry = gallery?.images[index + delta];
    if (index < 0 || entry === undefined) return;
    index += delta;
    updateNavigation();
    show(entry.url, entry.alt);
  };
  const open = (image: HTMLImageElement) => {
    const url = image.currentSrc || image.src;
    if (!url || dialog.open || root.dataset["jotEditorMode"] !== "live-preview" || !root.contains(image)) return;
    const active = document.activeElement;
    previousFocus = window !== null && active instanceof window.HTMLElement && root.contains(active) &&
      active !== trigger ? active : undefined;
    const id = image.dataset["jotNodeId"], from = Number(image.dataset["jotSourceFrom"]);
    hideTrigger();
    const request = new AbortController();
    pending?.abort();
    pending = request;
    gallery = undefined;
    index = -1;
    updateNavigation();
    dialog.showModal();
    show(url, image.alt);
    void readGallery(request.signal).then(result => {
      if (request.signal.aborted || result === undefined) return;
      index = result.images.findIndex(entry => entry.id === id && entry.from === from);
      if (index < 0) index = result.images.findIndex(entry => entry.id === id);
      gallery = result;
      updateNavigation();
    }).catch(() => {
      // The current image stays usable if an indexing request loses its revision.
    });
  };

  preview.addEventListener("load", imageLoaded, listener);
  preview.addEventListener("error", () => {
    if (!dialog.open) return;
    i18n.bind(status, "textContent", "Unable to load image");
    status.hidden = false;
    preview.remove();
  }, listener);
  previous.addEventListener("click", () => move(-1), listener);
  next.addEventListener("click", () => move(1), listener);
  zoomOut.addEventListener("click", () => adjustZoom(zoomScale() / 1.25), listener);
  zoomIn.addEventListener("click", () => adjustZoom(zoomScale() * 1.25), listener);
  size.addEventListener("click", () => adjustZoom(zoom === undefined ? 1 : undefined), listener);
  copy.addEventListener("click", async () => {
    const current = gallery;
    const entry = current?.images[index];
    if (current === undefined || entry === undefined) return;
    const ok = await writeImageSource(dialog, current.source.slice(entry.from, entry.to));
    if (gallery !== current || !dialog.open) return;
    i18n.bind(feedback, "textContent", ok ? "Image source copied" : "Unable to copy image source");
    feedback.hidden = false;
  }, listener);
  close.addEventListener("click", () => dialog.close(), listener);
  dialog.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    switch (event.key) {
      case "Escape": dialog.close(); break;
      case "ArrowLeft": move(-1); break;
      case "ArrowRight": move(1); break;
      case "+":
      case "=": adjustZoom(zoomScale() * 1.25); break;
      case "-": adjustZoom(zoomScale() / 1.25); break;
      case "0": adjustZoom(undefined); break;
      default: return;
    }
    event.preventDefault();
  }, listener);
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  }, listener);
  dialog.addEventListener("close", () => {
    if (dialog.open) return;
    pending?.abort();
    gallery = undefined;
    preview.remove();
    preview.removeAttribute("src");
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
    else focusEditor();
    previousFocus = undefined;
  }, listener);

  root.addEventListener("pointerover", (event) => {
    if (event.target === trigger) return;
    const image = event.target;
    if (window === null || !(image instanceof window.HTMLImageElement) ||
        !image.matches("img.jot-image[src]") || image.closest(".jot-markdown-editor") !== root ||
        root.dataset["jotEditorMode"] !== "live-preview" || dialog.open || event.pointerType === "touch") {
      hideTrigger();
      return;
    }
    const bounds = image.getBoundingClientRect();
    const editor = root.getBoundingClientRect();
    const pane = image.closest(".cm-scroller")?.getBoundingClientRect() ?? editor;
    const left = Math.max(bounds.left, pane.left, editor.left);
    const right = Math.min(bounds.right, pane.right, editor.right);
    const top = Math.max(bounds.top, pane.top, editor.top);
    const bottom = Math.min(bounds.bottom, pane.bottom, editor.bottom);
    const extent = Math.min(right - left, bottom - top);
    if (extent <= 0) { hideTrigger(); return; }
    const inset = Math.min(5, Math.max(0, (extent - 26) / 2));
    const buttonSize = Math.min(26, extent - inset * 2);
    trigger.style.left = `${right - editor.left - buttonSize - inset}px`;
    trigger.style.top = `${top - editor.top + inset}px`;
    trigger.style.width = trigger.style.height = `${buttonSize}px`;
    hovered = image;
    trigger.hidden = false;
  }, listener);
  root.addEventListener("pointerleave", hideTrigger, listener);
  root.addEventListener("scroll", hideTrigger, { ...listener, capture: true, passive: true });
  window?.addEventListener("resize", () => {
    hideTrigger();
    if (dialog.open) draw();
  }, listener);
  trigger.addEventListener("mousedown", (event) => event.preventDefault(), listener);
  trigger.addEventListener("click", () => {
    if (hovered !== undefined) open(hovered);
  }, listener);

  return () => {
    pending?.abort();
    lifetime.abort();
    if (dialog.open) dialog.close();
    dialog.remove();
    trigger.remove();
  };
}

async function writeImageSource(dialog: HTMLDialogElement, source: string): Promise<boolean> {
  const document = dialog.ownerDocument;
  try {
    const clipboard = document.defaultView?.navigator.clipboard;
    if (clipboard) {
      await clipboard.writeText(source);
      return true;
    }
  } catch {
    if (!dialog.open) return false;
  }
  const input = document.createElement("textarea");
  const active = document.activeElement as HTMLElement | null;
  input.value = source;
  input.readOnly = true;
  input.style.cssText = "position:fixed;opacity:0;pointer-events:none";
  dialog.append(input);
  input.select();
  try { return document.execCommand("copy"); }
  catch { return false; }
  finally {
    input.remove();
    active?.focus({ preventScroll: true });
  }
}
