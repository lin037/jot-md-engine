"""Exercise the Demo's inline export panel and editor input."""

import argparse
from hashlib import sha256
import re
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
parser.add_argument("--large-document", action="store_true")
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
sentinel = "EDITED WHILE EXPORT WAS PENDING"
gate = """
const send = Worker.prototype.postMessage;
Worker.prototype.postMessage = function (message, ...options) {
  if (message.documentId === 'document-export' && message.body?.type === 'open-document') {
    window.exportOpenRequests = (window.exportOpenRequests ?? 0) + 1;
    if (!window.exportReleased) {
      window.releaseExport = () => { window.exportReleased = true; send.call(this, message, ...options); };
      return;
    }
  }
  return send.call(this, message, ...options);
};
window.print = () => { window.printInvoked = true; };
"""


def check_pdf(editor, multiple=False, *, samples=None):
    dialog = editor.locator("#pdf-dialog")
    download = dialog.locator("#pdf-download")
    editor.locator("#preview-pdf").click()
    expect(download).to_be_visible(timeout=180_000 if args.large_document else 60_000)
    expect(dialog.locator("canvas")).to_be_visible()
    assert dialog.locator("canvas").evaluate("c => c.width > 0 && c.height > 0")
    timings = editor.evaluate("""performance.getEntriesByName("jot.export.pdf", "measure")
        .map(({duration, detail}) => ({duration, detail}))""")
    assert len(timings) == 1
    stages = timings[0]["detail"]
    assert set(stages) == {"draftWait", "setup", "artwork", "fonts", "typeset", "firstPage"}
    assert min(stages.values()) >= 0 and abs(sum(stages.values()) - timings[0]["duration"]) < 10
    if multiple:
        dialog.locator("#pdf-forward").click()
        expect(dialog.locator("#pdf-jump")).to_have_value("2")
        dialog.locator("#pdf-back").click()
        jump = dialog.locator("#pdf-jump")
        expect(jump).to_have_value("1")
        jump.fill(dialog.locator("#pdf-position").text_content())
        jump.press("Enter")
        expect(jump).to_be_enabled()
        expect(dialog.locator("#pdf-forward")).to_be_disabled()
    digest = download.evaluate("""async a => {
        const bytes = await (await fetch(a.href)).arrayBuffer();
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, "0")).join("");
    }""")
    with editor.expect_download() as result:
        download.click()
    output = result.value.path().read_bytes()
    assert output.startswith(b"%PDF-") and sha256(output).hexdigest() == digest
    if samples is not None:
        samples.append(dict(**timings[0], bytes=len(output), digest=digest))
    dialog.locator("form button").click()
    expect(download).not_to_have_attribute("href", re.compile(".+"))
    return run(["pdftotext", "-bbox", "-", "-"], input=output, capture_output=True, check=True).stdout.decode()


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
    editor.keyboard.press("End")
    started = perf_counter()
    editor.keyboard.insert_text(sentinel)
    expect(content).to_contain_text(sentinel)
    edit_ms = (perf_counter() - started) * 1000
    editor.evaluate("releaseExport()")
    expect(save).to_be_enabled(timeout=30_000)
    expect(paper).to_contain_text("Jot Markdown Engine 技术说明")
    expect(paper).to_contain_text(sentinel, timeout=30_000)
    expect(paper.locator("figure svg")).to_have_count(1)
    expect(paper.locator("figure figcaption")).to_have_text("图 1：正文输入、Worker 确认与保存的时序")
    expect(paper.locator(".katex")).to_have_count(3)
    requests_before = editor.evaluate("window.exportOpenRequests")
    panel.locator('[name="columns"]').select_option("double")
    panel.locator('[name="fontSize"]').select_option("large")
    expect(paper.locator(".print")).to_have_css("column-count", "2")
    expect(panel.locator("#next-page")).to_be_enabled()
    panel.locator("#next-page").click()
    assert paper.locator(".draft-body").evaluate("node => node.scrollTop > 0")
    panel.locator("#previous-page").click()
    assert paper.locator(".draft-body").evaluate("node => node.scrollTop === 0")
    assert editor.evaluate("window.exportOpenRequests") == requests_before
    assert not any("typst_ts_web_compiler" in url or "NotoSansSC" in url or "pdf.worker" in url for url in requests)
    panel.locator("#preview-pdf").click()
    expect(editor.locator("#pdf-dialog")).to_be_visible()
    editor.keyboard.press("Escape")
    expect(editor.locator("#pdf-dialog")).not_to_be_visible()
    proof = check_pdf(editor, multiple=True)
    assert "EDITED" in proof and "146" in proof
    assert editor.evaluate("window.exportOpenRequests") == requests_before
    save.click()
    assert editor.evaluate("window.printInvoked") is True
    assert editor.url == starting_url and context.pages == [editor]
    if args.browser == "chromium":
        output = editor.pdf(print_background=True, prefer_css_page_size=True)
        printed = run(["pdftotext", "-", "-"], input=output, capture_output=True, check=True).stdout.decode("utf-8")
        assert "146MiB" in "".join(printed.split()) and "EDITED" in printed and "@jot-md/editor" not in printed
    editor.set_viewport_size({"width": 320, "height": 740})
    expect(panel).to_be_visible()
    panel.locator('[name="paper"]').select_option("A3")
    for key, count in [("triple", "3"), ("quad", "4")]:
        panel.locator('[name="columns"]').select_option(key)
        expect(paper.locator(".print")).to_have_css("column-count", count)
        assert paper.evaluate("node => node.querySelector('table').offsetWidth >= node.querySelector('.print').clientWidth - 1")
    assert paper.evaluate("el => el.parentElement.style.getPropertyValue('--export-paper-height')") == '420mm'
    panel.locator('[name="paper"]').select_option("A4")
    editor.wait_for_function("document.documentElement.scrollWidth <= innerWidth + 1")
    panel.locator('[name="columns"]').select_option("single")
    editor.locator("#close-inspector").click()
    editor.set_viewport_size({"width": 1280, "height": 950})
    expect(panel).to_be_hidden()
    editor.locator("#open-performance").click()
    expect(editor.locator("#export-timings details")).to_have_count(2)
    expect(editor.locator("#export-timings details[open] > div")).to_have_count(6)
    editor.locator("#close-inspector").click()
    assert editor.locator("style[data-export-layout]").count() == 0
    print(f"{args.browser}: same-page export, missing sample recovery, editing ({edit_ms:.1f} ms), settings and print passed.")

    # The export Worker has different node IDs. Map by source offset and compare actual widths.
    editor.locator("#sample").select_option("travel")
    editor.locator("#load").click()
    expect(content).to_contain_text("雪山脚下的清晨")
    grid = editor.locator(".jot-table-grid-header").first
    handle = grid.locator(".jot-table-column-resize").first
    handle.scroll_into_view_if_needed()
    def ratio(locator, selector):
        return locator.evaluate("""(node, selector) => {
          const [a,b] = node.querySelectorAll(selector);
          return a.offsetWidth / (a.offsetWidth + b.offsetWidth);
        }""", selector)
    def drag(target, delta):
        target.scroll_into_view_if_needed()
        rect = target.bounding_box()
        x, y = rect["x"] + rect["width"]/2, rect["y"] + rect["height"]/2
        editor.mouse.move(x, y)
        editor.mouse.down()
        editor.mouse.move(x + delta, y, steps=8)
        editor.mouse.up()
    original = ratio(grid, ".jot-table-cell")
    drag(handle, 85)
    manual = ratio(grid, ".jot-table-cell")
    assert manual > original + .04
    editor.locator("#open-export").click()
    expect(save).to_be_enabled()
    expect(paper.locator("col")).to_have_count(2)
    assert abs(ratio(paper, "th") - manual) < .01
    drag(paper.locator(".print-divider"), 40)
    expect(panel.locator(".width-reset").first).to_be_enabled()
    adjusted = ratio(paper, "th")
    after_drag = ratio(grid, ".jot-table-cell")
    assert adjusted > manual + .04 and abs(after_drag - manual) < .01, (manual, adjusted, after_drag)
    panel.locator('[name="paper"]').select_option("A5")
    editor.wait_for_function("document.querySelector('.export-preview-viewport').style.getPropertyValue('--export-paper-width')==='148mm'")
    assert abs(ratio(paper, "th") - adjusted) < .01
    proofs = []
    proof = check_pdf(editor, samples=proofs)
    assert proof == check_pdf(editor, samples=proofs)
    assert proofs[0]["digest"] == proofs[1]["digest"] and proofs[1]["detail"]["typeset"] == 0, proofs
    starts = [float(x) for x in re.findall(r'<word xMin="([0-9.]+)"[^>]*>(?:时|行)', proof)]
    assert abs((starts[1] - starts[0]) / ((148 - 36) * 72 / 25.4) - adjusted) < .015, (starts, adjusted)
    panel.locator(".width-reset").first.click()
    assert abs(ratio(paper, "th") - manual) < .01
    reset = check_pdf(editor, samples=proofs)
    positions = [float(x) for x in re.findall(r'<word xMin="([0-9.]+)"[^>]*>(?:时|行)', reset)]
    assert abs((positions[1] - positions[0]) / ((148 - 36) * 72 / 25.4) - manual) < .015, positions
    assert proofs[-1]["detail"]["typeset"] > 0, proofs
    if args.browser == "chromium":
        output = editor.pdf(print_background=True, prefer_css_page_size=True)
        bbox = run(["pdftotext", "-bbox", "-", "-"], input=output, capture_output=True, check=True).stdout.decode()
        assert "09:30" in bbox and "12:00" in bbox and "GitHub" not in bbox
        positions = [float(x) for x in re.findall(r'<word xMin="([0-9.]+)"[^>]*>(?:时|行)', bbox)]
        # A5, 18 mm margins. Header cell starts include equal padding.
        assert abs((positions[1] - positions[0]) / ((148 - 36) * 72 / 25.4) - manual) < .015, positions
    panel.locator('[name="paper"]').select_option("A3")
    changed = check_pdf(editor, samples=proofs)
    assert proofs[-1]["detail"]["typeset"] > 0 and changed != reset, proofs
    editor.locator("#close-inspector").click()
    editor.locator("#mode").select_option("source")
    expect(editor.locator("#editor-root")).to_have_attribute("data-jot-editor-mode", "source")
    editor.locator("#open-export").click()
    expect(save).to_be_enabled()
    assert abs(ratio(paper, "th") - manual) < .01
    check_pdf(editor, samples=proofs)
    content.focus()
    editor.keyboard.press("Control+End")
    editor.keyboard.insert_text("UPDATEDTEXT ")
    expect(paper).to_contain_text("UPDATEDTEXT")
    assert "UPDATEDTEXT" in check_pdf(editor, samples=proofs)
    editor.locator("#close-inspector").click()
    editor.locator("#mode").select_option("live-preview")
    expect(editor.locator("#editor-root")).to_have_attribute("data-jot-editor-mode", "live-preview")
    print(f"{args.browser}: editor and export ratios {manual:.3f}, temporary override {adjusted:.3f}, reset passed.")

    # Only the current page of controls is mounted, and widths outlive that page.
    many = "\n\n".join(f"| Item {i} | Details |\n| --- | --- |\n| a | b |" for i in range(1, 19))
    editor.route(sample_url, lambda route: route.fulfill(body=many, content_type="text/markdown"))
    editor.locator("#sample").select_option("export-report")
    editor.locator("#load").click()
    expect(content).to_contain_text("Item 1")
    editor.locator("#open-export").click()
    tracks = panel.locator(".width-track")
    pages = panel.locator("#width-pages button")
    expect(tracks).to_have_count(8)
    assert tracks.first.evaluate("el => el.offsetHeight") == 14
    assert panel.locator("#width-list").evaluate("el => el.scrollHeight > el.clientHeight && el.clientHeight <= 156")
    original_width = tracks.first.locator("span").first.inner_text()
    drag(tracks.first.get_by_role("slider"), 25)
    changed = tracks.first.locator("span").first.inner_text()
    assert changed != original_width
    pages.last.click()
    pages.last.click()
    expect(tracks).to_have_count(2)
    panel.locator(".width-title").last.click()
    expect(panel.locator("#previous-page")).to_be_enabled()
    tracks.last.get_by_role("slider").press("ArrowLeft")
    pages.first.click()
    pages.first.click()
    expect(tracks.first.locator("span").first).to_have_text(changed)
    panel.locator(".width-reset").first.click()
    expect(tracks.first.locator("span").first).to_have_text(original_width)
    pages.last.click()
    pages.last.click()
    expect(panel.locator(".width-reset").last).to_be_enabled()
    editor.locator("#close-inspector").click()
    editor.unroute(sample_url)
    print(f"{args.browser}: 18 tables, paged width controls, jump and per-table reset passed.")

    if args.large_table:
        editor.locator("#sample").select_option("table")
        editor.locator("#load").click()
        expect(content).to_contain_text("大表格", timeout=30_000)
        editor.evaluate("delete window.releaseExport; window.exportReleased = false")
        editor.locator("#open-export").click()
        editor.wait_for_function("typeof window.releaseExport === 'function'")
        content.focus()
        editor.keyboard.press("Home")
        editor.evaluate("releaseExport()")
        editor.keyboard.insert_text("INPUT DURING TABLE LAYOUT")
        expect(content).to_contain_text("INPUT DURING TABLE LAYOUT")
        expect(save).to_be_enabled(timeout=30_000)
        expect(paper.locator("tbody tr")).to_have_count(2000)
        expect(paper).to_contain_text("INPUT DURING TABLE LAYOUT", timeout=30_000)
        expect(panel.locator("#next-page")).to_be_enabled()
        assert editor.url == starting_url and context.pages == [editor]
        track = panel.locator(".width-track")
        expect(track.get_by_role("slider")).to_have_count(2)
        segments = track.locator("div")
        before = segments.evaluate_all("all => all.map(node => node.offsetWidth)")
        track.get_by_role("slider").first.press("ArrowRight")
        after = segments.evaluate_all("all => all.map(node => node.offsetWidth)")
        assert after[0] > before[0] and after[2] == before[2]
        panel.locator(".width-reset").first.click()
        proof = check_pdf(editor, multiple=True)
        assert ">2000</word>" in proof and "表格结束" in proof and "INPUT" in proof
        print(f"{args.browser}: editor input during same-page 2,000-row export passed.")

    if args.large_document:
        if panel.is_visible():
            editor.locator("#close-inspector").click()
        editor.locator("#sample").select_option("text")
        editor.locator("#load").click()
        expect(content).to_contain_text("大文本", timeout=30_000)
        editor.locator("#open-export").click()
        expect(panel.locator("#export-full")).to_be_visible(timeout=30_000)
        expect(paper).not_to_contain_text("长文档结束")
        initial = paper.locator("*").count()
        samples = []
        proof = check_pdf(editor, multiple=True, samples=samples)
        assert "长文档结束" in proof and paper.locator("*").count() > initial
        assert "长文档结束" in check_pdf(editor, multiple=True, samples=samples)
        assert samples[0]["digest"] == samples[1]["digest"] and samples[1]["detail"]["typeset"] == 0, samples
        print(f"{args.browser}: 1 MiB first and repeat PDF previews {samples}", flush=True)
        editor.locator("#close-inspector").click()
        paragraph = "正文内容用于核对分栏、页边距和断行。" * 15 + "\n\n"
        text = "# Test\n\n" + paragraph * (3 * 1048576 // len(paragraph.encode()) + 1) + "ENDOFREPORT"
        editor.route(sample_url, lambda route: route.fulfill(body=text, content_type="text/markdown; charset=utf-8"))
        editor.locator("#sample").select_option("export-report")
        editor.locator("#load").click()
        expect(content).to_contain_text("Test", timeout=30_000)
        editor.locator("#open-export").click()
        expect(panel.locator("#export-full")).to_be_visible(timeout=30_000)
        expect(paper).not_to_contain_text("ENDOFREPORT")
        assert "ENDOFREPORT" in check_pdf(editor, multiple=True)
        print(f"{args.browser}: bounded drafts and final pages of 1 MiB mixed and 3 MiB prose documents passed.")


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
