import assert from "node:assert/strict";
import { waitForEvaluation } from "../../support/browser-test-utils.mjs";

export async function runLinkScenarios({ c, load, confirmed, results }) {
  const source = "起点\n\n段落 [正文链接ABC](https://example.test/body) 结束\n\n" +
    "| 项目 | 内容 |\n| --- | --- |\n| 一 | 前缀 [表格链接XYZ](./other.md) 后缀 |\n\n最后一段\n";
  await load(source);
  const modifier = await c.evaluate("/Mac|iPhone|iPad/u.test(navigator.platform) ? 4 : 2");
  await c.evaluate("window.linkTestGrid = document.querySelector('.jot-table-grid-body')");
  const clickLabel = async (label, revealed, modifiers) => {
    const point = await c.evaluate(`(() => {
      const selector = ${JSON.stringify(revealed ? ".jot-live-preview-source-link, [data-jot-table-link-source]" : "a[href]")};
      const target = [...view.contentDOM.querySelectorAll(selector)].find(n =>
        n.getClientRects().length && n.textContent.includes(${JSON.stringify(label)}));
      const walk = document.createTreeWalker(target, NodeFilter.SHOW_TEXT);
      for (let text; text = walk.nextNode();) {
        const index = text.data.indexOf(${JSON.stringify(label)});
        if (index < 0) continue;
        const range = new Range();
        range.setStart(text, index + 3);
        range.collapse(true);
        const rect = range.getBoundingClientRect();
        return {x: rect.left + .2, y: (rect.top + rect.bottom) / 2};
      }
      throw Error("link label is missing");
    })()`);
    for (const type of ["mousePressed", "mouseReleased"]) {
      await c.command("Input.dispatchMouseEvent", { type, button: "left", clickCount: 1, modifiers, ...point });
    }
  };
  for (const [label, destination, table] of [
    ["正文链接ABC", "https://example.test/body", false],
    ["表格链接XYZ", "./other.md", true],
  ]) {
    const position = source.indexOf(label) + 3;
    await c.evaluate("editor.input.setSelection(0); editor.focus(); openedLinks.length = 0");
    await waitForEvaluation(c, `[...view.contentDOM.querySelectorAll('a[href]')].some(n =>
      n.getClientRects().length && n.textContent === ${JSON.stringify(label)})`, 5000);
    await clickLabel(label, false, modifier);
    assert.deepEqual(await c.evaluate("openedLinks.splice(0)"), [destination]);
    assert.equal(await c.evaluate("view.state.selection.main.head"), 0);
    await clickLabel(label, false, 0);
    await waitForEvaluation(c, `view.state.selection.main.head === ${position} &&
      view.contentDOM.textContent.includes(${JSON.stringify(destination)})`, 5000);
    assert.deepEqual(await c.evaluate("openedLinks"), [], "ordinary clicks edit");
    await clickLabel(label, true, modifier);
    assert.deepEqual(await c.evaluate("openedLinks.splice(0)"), [destination]);
    for (const type of ["keyDown", "keyUp"]) {
      await c.command("Input.dispatchKeyEvent", { type, key: "Enter", code: "Enter", modifiers: modifier });
    }
    assert.deepEqual(await c.evaluate("openedLinks.splice(0)"), [destination]);
    assert.equal(await c.evaluate("view.state.selection.main.head"), position);
    assert.equal(await c.evaluate("editor.value"), source);
    if (table) {
      assert.equal(await c.evaluate("document.querySelector('.jot-table-grid-body') === linkTestGrid"), true);
      const address = source.indexOf(destination) + 2;
      await c.evaluate(`editor.input.setSelection(${address})`);
      await c.command("Input.insertText", { text: "new-" });
      await confirmed();
      assert.equal(await c.evaluate("editor.value"), source.slice(0, address) + "new-" + source.slice(address));
      assert.equal(await c.evaluate("document.querySelector('.jot-table-grid-body') === linkTestGrid"), true);
      const firstLine = await c.evaluate("view.contentDOM.querySelector('.cm-line').getBoundingClientRect().toJSON()");
      for (const type of ["mousePressed", "mouseReleased"]) {
        await c.command("Input.dispatchMouseEvent", {
          type, button: "left", clickCount: 1, x: firstLine.left + 18, y: firstLine.top + 6,
        });
      }
      await waitForEvaluation(c, "!view.contentDOM.querySelector('[data-jot-table-link-source]')", 5000);
    }
    results.push({ case: table ? "table-link-edit-and-open" : "body-link-edit-and-open" });
  }
}
