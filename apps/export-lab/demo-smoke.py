"""Exercise the Demo's inline export panel and editor input."""

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from subprocess import run
from threading import Thread
from time import perf_counter
from playwright.sync_api import expect, sync_playwright


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, *_):
        pass


parser = argparse.ArgumentParser()
parser.add_argument("--url", help="Run against a live Demo, including a Vite development server")
parser.add_argument("--browser", choices=("chromium", "webkit"), default="chromium")
parser.add_argument("--chrome-bin")
parser.add_argument("--large-table", action="store_true")
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
sentinel = "EDITED WHILE EXPORT WAS PENDING"
gate = """
const send = Worker.prototype.postMessage;
Worker.prototype.postMessage = function (message, ...options) {
  if (message.documentId === 'document-export' && message.body?.type === 'open-document') {
    window.exportOpenRequests = (window.exportOpenRequests ?? 0) + 1;
    window.releaseExport = () => send.call(this, message, ...options);
    return;
  }
  return send.call(this, message, ...options);
};
window.print = () => { window.printInvoked = true; };
"""


def exercise(context, url):
    context.add_init_script(gate)
    editor = context.new_page()
    requests = []
    editor.on("request", lambda request: requests.append(request.url))
    editor.goto(url)
    starting_url = editor.url
    content = editor.locator("#editor-root .cm-content")
    expect(content).to_contain_text("排版手记")
    expect(editor.locator("#open-export")).to_be_enabled()
    assert not any("/assets/export-" in url or "/src/export-preview" in url or "/samples/" in url
                   for url in requests), requests

    sample_url = "**/samples/engine-technical-note.md"
    editor.route(sample_url, lambda route: route.fulfill(status=404))
    editor.locator("#sample").select_option("export-report")
    editor.locator("#load").click()
    expect(editor.locator("#status")).to_have_attribute("data-error", "true")
    content.focus()
    editor.keyboard.insert_text("EDITOR STILL WORKS")
    expect(content).to_contain_text("EDITOR STILL WORKS")
    editor.unroute(sample_url)
    editor.locator("#load").click()
    expect(content).to_contain_text("Jot Markdown Engine 技术说明")

    editor.locator("#open-export").click()
    panel = editor.locator("#export-panel")
    paper = panel.locator("#export-paper")
    save = panel.locator("#save-pdf")
    expect(panel).to_be_visible()
    editor.wait_for_function("typeof window.releaseExport === 'function'")
    expect(save).to_be_disabled()
    content.focus()
    editor.keyboard.press("Home")
    started = perf_counter()
    editor.keyboard.insert_text(sentinel)
    expect(content).to_contain_text(sentinel)
    edit_ms = (perf_counter() - started) * 1000
    editor.evaluate("releaseExport()")
    expect(save).to_be_enabled(timeout=30_000)
    expect(paper.locator("h1")).to_have_text("Jot Markdown Engine 技术说明")
    expect(paper).not_to_contain_text(sentinel)
    expect(paper.locator("figure svg")).to_have_count(1)
    expect(paper.locator("figure figcaption")).to_have_text("图 1：正文输入、Worker 确认与保存的时序")
    expect(paper.locator(".katex")).to_have_count(3)
    panel.locator('input[name="columns"]').fill("2")
    panel.locator('input[name="fontSize"]').fill("12")
    expect(save).to_be_disabled()
    panel.locator("#arrange").click()
    expect(save).to_be_enabled(timeout=15_000)
    assert editor.evaluate("window.exportOpenRequests") == 1
    assert paper.locator(".print").first.evaluate("(node) => getComputedStyle(node).columnCount") == "2"
    figure = paper.locator("figure:has(svg)")
    assert figure.evaluate("(node) => getComputedStyle(node).columnSpan") == "none"
    # The same figure can span in place when the author requests it.
    example = root / "apps/demo/public/samples/engine-technical-note.md"
    span_line = next(i for i, line in enumerate(example.read_text().splitlines(), 1)
                     if line == "```mermaid")
    panel.locator("summary").filter(has_text="原位通栏").click()
    panel.locator('input[name="spanBefore"]').fill(str(span_line))
    panel.locator("#arrange").click()
    expect(save).to_be_enabled(timeout=15_000)
    assert figure.evaluate("(node) => getComputedStyle(node).columnSpan") == "all"
    save.click()
    assert editor.evaluate("window.printInvoked") is True
    assert editor.url == starting_url and context.pages == [editor]
    if args.browser == "chromium":
        output = editor.pdf(print_background=True, prefer_css_page_size=True)
        printed = run(["pdftotext", "-", "-"], input=output, capture_output=True, check=True).stdout.decode("utf-8")
        assert "146 MiB" in printed and sentinel not in printed and "打开示例" not in printed
    editor.set_viewport_size({"width": 320, "height": 740})
    expect(panel).to_be_visible()
    editor.wait_for_function("document.documentElement.scrollWidth <= innerWidth + 1")
    panel.locator('input[name="spanBefore"]').fill("")
    editor.locator("#close-inspector").click()
    editor.set_viewport_size({"width": 1280, "height": 950})
    expect(panel).to_be_hidden()
    assert editor.locator("style[data-export-layout]").count() == 0
    print(f"{args.browser}: same-page export, missing sample recovery, editing ({edit_ms:.1f} ms), settings and print passed.")

    if args.large_table:
        editor.locator("#sample").select_option("table")
        editor.locator("#load").click()
        expect(content).to_contain_text("大表格", timeout=30_000)
        editor.evaluate("delete window.releaseExport")
        editor.locator("#open-export").click()
        editor.wait_for_function("typeof window.releaseExport === 'function'")
        content.focus()
        editor.keyboard.press("Home")
        editor.evaluate("releaseExport()")
        editor.keyboard.insert_text("INPUT DURING TABLE LAYOUT")
        expect(content).to_contain_text("INPUT DURING TABLE LAYOUT")
        expect(save).to_be_enabled(timeout=30_000)
        expect(paper.locator("tbody tr")).to_have_count(2000)
        expect(paper).not_to_contain_text("INPUT DURING TABLE LAYOUT")
        assert editor.url == starting_url and context.pages == [editor]
        print(f"{args.browser}: editor input during same-page 2,000-row export passed.")


with sync_playwright() as playwright:
    options = {"executable_path": args.chrome_bin} if args.chrome_bin else {}
    browser = getattr(playwright, args.browser).launch(**options)
    try:
        context = browser.new_context(viewport={"width": 1280, "height": 950})
        if args.url:
            exercise(context, args.url)
        else:
            handler = partial(QuietHandler, directory=root / "dist/demo")
            with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
                Thread(target=server.serve_forever, daemon=True).start()
                try:
                    exercise(context, f"http://127.0.0.1:{server.server_port}/")
                finally:
                    server.shutdown()
    finally:
        browser.close()
