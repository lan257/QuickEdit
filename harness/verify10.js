const results = [];
const ok = (name, pass, detail = "") => results.push({ name, pass: Boolean(pass), detail: String(detail) });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// 真实 DOM：直接注入应用的 index.html body，保证 elements.ts 拿到的是同一批节点。
const html = await (await fetch("/index.html")).text();
document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1];

const dataUrl = (() => {
  const canvas = document.createElement("canvas");
  canvas.width = 600;
  canvas.height = 400;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 600, 400);
  ctx.fillStyle = "#e91e63";
  ctx.fillRect(0, 0, 60, 400);
  ctx.fillStyle = "#1e88e5";
  ctx.fillRect(0, 0, 600, 40);
  return canvas.toDataURL("image/png");
})();
const binary = atob(dataUrl.split(",")[1]);
const pngBytes = new Uint8Array(binary.length);
for (let index = 0; index < binary.length; index += 1) pngBytes[index] = binary.charCodeAt(index);

window.__TAURI_INTERNALS__ = {
  invoke: async (command) => {
    if (command === "read_binary_range") return pngBytes.slice().buffer;
    throw new Error(`unexpected command ${command}`);
  },
};

const { TextEditor } = await import("/src/editor/text-editor.ts");
const { collectTextMatches } = await import("/src/editor/find-matches.ts");

const host = document.createElement("div");
host.style.cssText = "position:fixed;left:0;top:0;width:420px;height:320px";
document.body.appendChild(host);
const editor = new TextEditor(host, [], { onChange: () => undefined, onSelectionChange: () => undefined });

const crlf = "line one\r\nline two\r\nline three";
editor.loadText(crlf);
const docLength = editor.view.state.doc.length;
ok("CRLF 文件：getText 与编辑器 doc 同一坐标空间", editor.getText().length === docLength, `getText ${editor.getText().length} vs doc ${docLength}`);
ok("CRLF 文件：toFileText 还原 \\r\\n", editor.toFileText() === crlf, JSON.stringify(editor.toFileText()));
editor.replaceRange({ from: 0, to: 0, insert: "X" });
ok("CRLF 文件：编辑后写盘仍是 \\r\\n", editor.toFileText() === `X${crlf}`, JSON.stringify(editor.toFileText()));
const lf = "a\nb\nc";
editor.loadText(lf);
ok("LF 文件：toFileText 不注入 \\r", editor.toFileText() === lf, JSON.stringify(editor.toFileText()));

const folded = "İstanbul and istanbul and end";
const legacy = (() => {
  const haystack = folded.toLocaleLowerCase();
  const needle = "istanbul".toLocaleLowerCase();
  const found = [];
  let offset = 0;
  for (;;) {
    const index = haystack.indexOf(needle, offset);
    if (index < 0) break;
    found.push([index, index + needle.length]);
    offset = index + Math.max(needle.length, 1);
  }
  return found;
})();
const matches = collectTextMatches(folded, "istanbul", false).map((match) => [match.start, match.end]);
const slices = matches.map(([start, end]) => folded.slice(start, end));
ok("忽略大小写：每个匹配的偏移都落在原文正确区间", slices.every((slice) => /^istanbul$/i.test(slice) && slice.length === 8), JSON.stringify(slices));
ok("忽略大小写：长度变化的字符（İ）不再整体错位（对照组确有差异）", JSON.stringify(legacy) !== JSON.stringify(matches), `旧=${JSON.stringify(legacy)} 新=${JSON.stringify(matches)}`);
ok("区分大小写：只命中完全一致的写法", collectTextMatches(folded, "istanbul", true).length === 1, JSON.stringify(collectTextMatches(folded, "istanbul", true)));
ok("正则元字符按字面量处理", collectTextMatches("a.b (c) x", "(c)", false).length === 1, JSON.stringify(collectTextMatches("a.b (c) x", "(c)", false)));

const { setFindHighlights } = await import("/src/editor/find-highlight.ts");
editor.loadText("alpha beta alpha gamma ALPHA end");
const highlightSource = editor.getText();
const highlightMatches = collectTextMatches(highlightSource, "alpha", false).map((match, index) => ({
  start: match.start,
  end: match.end,
  active: index === 1,
}));
editor.view.dispatch({ effects: setFindHighlights.of(highlightMatches) });
await wait(60);
ok("查找高亮：匹配数量与装饰数量一致", host.querySelectorAll(".cm-find-match").length === highlightMatches.length, `${host.querySelectorAll(".cm-find-match").length} vs ${highlightMatches.length}`);
ok("查找高亮：当前匹配有独立样式", host.querySelectorAll(".cm-find-match-active").length === 1, String(host.querySelectorAll(".cm-find-match-active").length));
ok("查找高亮：高亮文本正确", Array.from(host.querySelectorAll(".cm-find-match")).map((node2) => node2.textContent).join("|") === "alpha|alpha|ALPHA", Array.from(host.querySelectorAll(".cm-find-match")).map((node2) => node2.textContent).join("|"));
editor.view.dispatch({ effects: setFindHighlights.of([]) });
await wait(60);
ok("查找高亮：关闭后清空装饰", host.querySelectorAll(".cm-find-match").length === 0, String(host.querySelectorAll(".cm-find-match").length));

const elements = await import("/src/ui/elements.ts");const { createImageHandler } = await import("/src/handlers/image/image-handler.ts");
const stage = elements.imageStageElement;
const image = elements.imageElement;
stage.setPointerCapture = () => undefined;
stage.releasePointerCapture = () => undefined;
stage.hasPointerCapture = () => false;

const handler = createImageHandler();
const node = {
  id: "n1", kind: "file", name: "shot.png", extension: ".png", path: "C:\\tmp\\shot.png",
  size: pngBytes.length, children: [], childrenLoaded: true, expanded: false, dirty: false,
};
await handler.open({ node, config: {}, bridge: { markDirty: () => undefined, status: () => undefined, refreshCursor: () => undefined, revealAnnotation: () => undefined } });
for (let attempt = 0; attempt < 60 && !image.naturalWidth; attempt += 1) await wait(50);
ok("图片：位图已解码", image.naturalWidth === 600 && image.naturalHeight === 400, `${image.naturalWidth}x${image.naturalHeight}`);
ok("图片：默认适应窗口", elements.imageZoomLabelElement.textContent === "适应", elements.imageZoomLabelElement.textContent);

const fitBox = image.getBoundingClientRect();
const stageBox = stage.getBoundingClientRect();
ok("图片：适应时图像不超过舞台", fitBox.width <= stageBox.width + 1 && fitBox.height <= stageBox.height + 1, `${fitBox.width.toFixed(0)}x${fitBox.height.toFixed(0)} / ${stageBox.width.toFixed(0)}x${stageBox.height.toFixed(0)}`);

const zoomAt = async (x, y, steps) => {
  for (let step = 0; step < steps; step += 1) {
    image.dispatchEvent(new WheelEvent("wheel", { clientX: x, clientY: y, deltaY: -100, bubbles: true, cancelable: true }));
    await wait(0);
  }
};

// 放大到明显超过舞台（横竖两个方向都超出），否则平移夹取会合法地吃掉锚点位移。
const stageSize = stage.getBoundingClientRect();
for (let step = 0; step < 40; step += 1) {
  const box = image.getBoundingClientRect();
  if (box.width > stageSize.width * 1.8 && box.height > stageSize.height * 1.8) break;
  await zoomAt(stageSize.left + stageSize.width / 2, stageSize.top + stageSize.height / 2, 1);
}
const zoomed = image.getBoundingClientRect();
ok("图片：滚轮放大", zoomed.width > fitBox.width + 1 && zoomed.height > stageSize.height * 1.8, `${fitBox.width.toFixed(0)}x${fitBox.height.toFixed(0)} → ${zoomed.width.toFixed(0)}x${zoomed.height.toFixed(0)} / 舞台 ${stageSize.width.toFixed(0)}x${stageSize.height.toFixed(0)}`);
// 轻度放大时平移夹取会吃掉锚点位移（图像本就比舞台大不了多少），因此在大倍率下验证锚点。
const probeX = zoomed.left + zoomed.width * 0.25;
const probeY = zoomed.top + zoomed.height * 0.3;
await zoomAt(probeX, probeY, 1);
const anchored = image.getBoundingClientRect();
const anchorX = anchored.left + anchored.width * 0.25;
const anchorY = anchored.top + anchored.height * 0.3;
ok("图片：缩放以指针为锚点", Math.abs(anchorX - probeX) < 2 && Math.abs(anchorY - probeY) < 2, `${probeX.toFixed(1)},${probeY.toFixed(1)} → ${anchorX.toFixed(1)},${anchorY.toFixed(1)}`);
ok("图片：放大后退出适应标记", elements.imageZoomLabelElement.textContent.endsWith("%"), elements.imageZoomLabelElement.textContent);

const beforePan = image.getBoundingClientRect();
stage.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, clientX: 420, clientY: 300, button: 0, bubbles: true }));
stage.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 452, clientY: 318, bubbles: true }));
const duringPan = image.getBoundingClientRect();
ok("图片：放大后拖拽平移生效", Math.abs(duringPan.left - beforePan.left - 32) < 2 && Math.abs(duringPan.top - beforePan.top - 18) < 2, `${(duringPan.left - beforePan.left).toFixed(1)},${(duringPan.top - beforePan.top).toFixed(1)} (${beforePan.width.toFixed(0)}x${beforePan.height.toFixed(0)})`);
ok("图片：拖拽时显示抓取光标", stage.classList.contains("panning"), stage.className);
stage.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: 452, clientY: 318, bubbles: true }));
ok("图片：松开后恢复默认光标", !stage.classList.contains("panning"), stage.className);

elements.imageZoomFitButton.click();
await wait(20);
const fittedBox = image.getBoundingClientRect();
stage.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 2, clientX: 420, clientY: 300, button: 0, bubbles: true }));
stage.dispatchEvent(new PointerEvent("pointermove", { pointerId: 2, clientX: 500, clientY: 360, bubbles: true }));
stage.dispatchEvent(new PointerEvent("pointerup", { pointerId: 2, clientX: 500, clientY: 360, bubbles: true }));
await wait(20);
const afterFittedPan = image.getBoundingClientRect();
ok("图片：适应状态下整图可见，拖拽不会把图像移出视野", Math.abs(afterFittedPan.left - fittedBox.left) < 2 && Math.abs(afterFittedPan.top - fittedBox.top) < 2, `${(afterFittedPan.left - fittedBox.left).toFixed(1)},${(afterFittedPan.top - fittedBox.top).toFixed(1)}`);

for (let step = 0; step < 40; step += 1) {
  image.dispatchEvent(new WheelEvent("wheel", { clientX: stageBox.left + 4, clientY: stageBox.top + 4, deltaY: -100, bubbles: true, cancelable: true }));
  await wait(0);
}
const clamped = image.getBoundingClientRect();
const stageNow = stage.getBoundingClientRect();
ok("图片：极限平移后图像仍铺满舞台", clamped.left <= stageNow.left + 1 && clamped.top <= stageNow.top + 1 && clamped.right >= stageNow.right - 1 && clamped.bottom >= stageNow.bottom - 1, `${clamped.left.toFixed(0)},${clamped.top.toFixed(0)} ${clamped.width.toFixed(0)}x${clamped.height.toFixed(0)} / 舞台 ${stageNow.left.toFixed(0)},${stageNow.top.toFixed(0)} ${stageNow.width.toFixed(0)}x${stageNow.height.toFixed(0)}`);

stage.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
ok("图片：双击回到适应", elements.imageZoomLabelElement.textContent === "适应", elements.imageZoomLabelElement.textContent);
stage.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
ok("图片：再次双击到 100%", elements.imageZoomLabelElement.textContent === "100%", elements.imageZoomLabelElement.textContent);

elements.imageRotateButton.click();
await wait(20);
ok("图片：旋转写入 transform", image.style.transform.includes("rotate(90deg)"), image.style.transform);
elements.imageZoomFitButton.click();
await wait(20);
const rotatedFit = image.getBoundingClientRect();
ok("图片：旋转 90° 后适应不溢出", rotatedFit.width <= stage.getBoundingClientRect().width + 1 && rotatedFit.height <= stage.getBoundingClientRect().height + 1, `${rotatedFit.width.toFixed(0)}x${rotatedFit.height.toFixed(0)}`);

handler.dispose();
ok("图片：dispose 解绑舞台事件", stage.onwheel === null && stage.onpointerdown === null && stage.ondblclick === null, `${String(stage.onwheel)}`);

document.title = `verify10 ${results.every((item) => item.pass) ? "PASS" : "FAIL"}`;
document.body.insertAdjacentHTML("beforeend", `<pre id="verifyOut" style="position:fixed;right:8px;top:8px;max-height:96%;overflow:auto;background:#111;color:#eee;z-index:9999;padding:10px;font-size:11px">${results.map((item) => `${item.pass ? "PASS" : "FAIL"} ${item.name} ${item.detail}`).join("\n")}</pre>`);
window.__verifyResults = results;
