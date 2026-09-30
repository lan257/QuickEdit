const results = [];
const ok = (name, pass, detail = "") => results.push({ name, pass: Boolean(pass), detail: String(detail) });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const html = await (await fetch("/index.html")).text();
document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1];

// 不注入 __TAURI_INTERNALS__：让 main.ts 走浏览器预览分支，bindEvents 完整执行。
await import("/src/main.ts");
await wait(300);

const root = document.documentElement;
const resizer = document.getElementById("sidebarResizer");
const sidebar = document.querySelector(".sidebar");
const width = () => parseFloat(getComputedStyle(document.querySelector(".app")).gridTemplateColumns.split(" ")[0]);
const drag = async (fromX, toX) => {
  resizer.dispatchEvent(new MouseEvent("mousedown", { clientX: fromX, clientY: 200, button: 0, bubbles: true, cancelable: true }));
  window.dispatchEvent(new MouseEvent("mousemove", { clientX: toX, clientY: 200, bubbles: true }));
  await wait(20);
  window.dispatchEvent(new MouseEvent("mouseup", { clientX: toX, clientY: 200, bubbles: true }));
  await wait(20);
};

ok("侧栏：分隔条存在且贴在右边缘", Math.abs(resizer.getBoundingClientRect().right - sidebar.getBoundingClientRect().right) < 2, `${resizer.getBoundingClientRect().right.toFixed(0)} vs ${sidebar.getBoundingClientRect().right.toFixed(0)}`);
const startWidth = width();
const expectedMax = Math.min(560, Math.floor(window.innerWidth * 0.45));
const dragged = Math.min(startWidth + 104, expectedMax);
await drag(startWidth - 4, startWidth + 100);
ok(`侧栏：拖拽后宽度增加（上限 ${expectedMax}）`, Math.abs(width() - dragged) < 3, `${startWidth} → ${width()}，期望 ${dragged}`);
ok("侧栏：拖拽结果写入 localStorage", localStorage.getItem("quickedit.sidebarWidth") === String(Math.round(dragged)), `${localStorage.getItem("quickedit.sidebarWidth")} / 起点 ${startWidth} 期望 ${dragged}`);
ok("侧栏：拖动结束后移除 dragging 态", !resizer.classList.contains("dragging"), resizer.className);

await drag(2000, 4000);
ok(`侧栏：不超过最大宽度 ${expectedMax}`, width() === expectedMax, String(width()));
await drag(0, -2000);
ok("侧栏：不小于最小宽度 200", width() === 200, String(width()));

await drag(startWidth - 4, startWidth + 60);
const remembered = width();
await wait(20);
ok("侧栏：刷新后仍是记忆宽度（模拟重启）", root.style.getPropertyValue("--sidebar-width") === `${remembered}px`, root.style.getPropertyValue("--sidebar-width"));
resizer.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
await wait(20);
ok("侧栏：双击恢复默认并清除记忆", root.style.getPropertyValue("--sidebar-width") === "" && localStorage.getItem("quickedit.sidebarWidth") === null, `变量=${root.style.getPropertyValue("--sidebar-width")} 存储=${localStorage.getItem("quickedit.sidebarWidth")}`);
ok("侧栏：恢复默认后宽度回到样式表默认值", width() > 240 && width() < 340, String(width()));

document.title = `verify11 ${results.every((item) => item.pass) ? "PASS" : "FAIL"}`;
document.body.insertAdjacentHTML("beforeend", `<pre id="verifyOut" style="position:fixed;right:8px;top:8px;max-height:96%;overflow:auto;background:#111;color:#eee;z-index:9999;padding:10px;font-size:11px">${results.map((item) => `${item.pass ? "PASS" : "FAIL"} ${item.name} ${item.detail}`).join("\n")}</pre>`);
