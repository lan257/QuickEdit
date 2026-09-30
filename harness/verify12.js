const results = [];
const ok = (name, pass, detail = "") => results.push({ name, pass: Boolean(pass), detail: String(detail) });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const root = document.documentElement;
const cssVar = (name) => getComputedStyle(root).getPropertyValue(name).trim();
const firstNumber = (value) => Number((value.match(/[\d.]+/) || [NaN])[0]);
const alphaOf = (color) => {
  const slash = color.match(/\/\s*([\d.]+)\s*\)?$/);
  return slash ? Number(slash[1]) : 1;
};

const html = await (await fetch("/index.html")).text();
document.body.innerHTML = html.match(/<body[^>]*>([\s\S]*)<\/body>/)[1];
await import("/src/main.ts");
await wait(300);

// 造一段正文，让卡片质感与壁纸在截图里可比。
const preview = document.getElementById("markdownPreview");
preview.innerHTML = "<h1>QuickEdit 正文卡片</h1><p>这是一段用于核对配色与质感的示例正文。CodeMirror 内部按 LF 存储正文，写盘时再还原文件原本的换行风格。</p><blockquote>批注保存在同目录的 .qnote 文件里，不修改源文件。</blockquote><pre><code>fn main() { println!(\"ok\"); }</code></pre><p>正文卡片需要在浅色与深色、有无壁纸四种组合下都保持可读。</p>";
document.getElementById("emptyView").classList.add("hidden");
document.getElementById("markdownPreviewPane").classList.remove("hidden");

const surfaceOf = () => getComputedStyle(document.querySelector(".content")).backgroundColor;
const appImage = () => getComputedStyle(document.querySelector(".app")).backgroundImage;

ok("默认：无壁纸时表面完全不透明", cssVar("--surface-alpha") === "1" && cssVar("--bg-image") === "none", `${cssVar("--surface-alpha")} / ${cssVar("--bg-image")}`);
ok("默认：正文卡片样式生效", getComputedStyle(document.querySelector(".content")).borderTopWidth !== "0px", getComputedStyle(document.querySelector(".content")).borderTopWidth);

// 打开设置弹窗
document.getElementById("logoButton").click();
await wait(60);
const settingsItem = Array.from(document.querySelectorAll("#menu button, #menu .menu-item, #menu div")).find((item) => item.textContent.trim() === "设置");
ok("菜单：存在设置入口", Boolean(settingsItem), settingsItem ? settingsItem.tagName : "未找到");
settingsItem.click();
await wait(120);

const footer = document.querySelector(".settings-actions");
const footerBg = getComputedStyle(footer).backgroundColor;
const bodyBg = getComputedStyle(document.querySelector(".settings-body")).backgroundColor;
const lightFooter = Math.abs(firstNumber(footerBg) - firstNumber(bodyBg)) <= 6;
ok("设置：底部按钮条跟随弹窗底色（浅色）", lightFooter, `footer=${footerBg} body=${bodyBg}`);

const saveButton = document.getElementById("settingsSave");
const modal = document.querySelector(".settings-modal");
const body = document.querySelector(".settings-body");
const visibleInModal = () => {
  const saveRect = saveButton.getBoundingClientRect();
  const modalRect = modal.getBoundingClientRect();
  return saveRect.bottom <= modalRect.bottom + 1 && saveRect.top >= 0 && saveRect.bottom <= window.innerHeight;
};
body.scrollTop = 0;
await wait(60);
ok("设置：内容超高时保存按钮吸底可见", body.scrollHeight > body.clientHeight && visibleInModal(), `scroll=${body.scrollHeight}/${body.clientHeight} 弹窗底=${Math.round(modal.getBoundingClientRect().bottom)} 视口=${window.innerHeight}`);
body.scrollTop = body.scrollHeight;
await wait(60);
ok("设置：滚到底部保存按钮仍在可视区", visibleInModal(), `按钮 ${Math.round(saveButton.getBoundingClientRect().top)}..${Math.round(saveButton.getBoundingClientRect().bottom)} 视口 ${window.innerHeight}`);
ok("设置：弹窗不被裁切到视口外", modal.getBoundingClientRect().bottom <= window.innerHeight - 19, `${Math.round(modal.getBoundingClientRect().bottom)} / ${window.innerHeight}`);

const swatches = Array.from(document.querySelectorAll(".bg-swatch"));
ok("设置：背景预设可选（无 + 4 款）", swatches.length === 5, `${swatches.length} 个：${swatches.map((s) => s.textContent).join("/")}`);
const range = document.getElementById("backgroundOpacityInput");
ok("设置：可见度滑杆默认禁用（无背景）", range.disabled, String(range.disabled));

const mist = swatches.find((item) => item.textContent.includes("晨雾"));
mist.click();
await wait(120);
ok("设置：选预设后写入 --bg-image", cssVar("--bg-image").startsWith("radial-gradient"), cssVar("--bg-image").slice(0, 46));
ok("设置：选预设后滑杆可用", !range.disabled, String(range.disabled));
ok("设置：表面按默认可见度变透", Number(cssVar("--surface-alpha")) < 1, cssVar("--surface-alpha"));ok("设置：壁纸画在窗口底层", appImage().startsWith("radial-gradient"), appImage().slice(0, 40));

range.value = "80";
range.dispatchEvent(new Event("input", { bubbles: true }));
await wait(60);
ok("设置：滑杆调低表面不透明度", cssVar("--surface-alpha") === "0.56", `${cssVar("--surface-alpha")} / 标签 ${document.getElementById("backgroundOpacityValue").textContent}`);
ok("设置：可见度标签同步", document.getElementById("backgroundOpacityValue").textContent === "80%", document.getElementById("backgroundOpacityValue").textContent);
const translucent = surfaceOf();
ok("设置：正文卡片保持实心纸面，不被壁纸染色", alphaOf(translucent) === 1, translucent);

const cardToggle = document.getElementById("contentCardInput");
cardToggle.checked = false;
cardToggle.dispatchEvent(new Event("change", { bubbles: true }));
await wait(60);
const cardOff = getComputedStyle(document.querySelector(".content"));
ok("设置：关闭正文卡片后回到贴边布局", cardOff.borderTopWidth === "0px" && cardOff.borderRadius === "0px", `${cardOff.borderTopWidth} ${cardOff.borderRadius} ${cardOff.marginTop}`);
cardToggle.checked = true;
cardToggle.dispatchEvent(new Event("change", { bubbles: true }));
await wait(60);
ok("设置：重新开启卡片恢复描边", getComputedStyle(document.querySelector(".content")).borderTopWidth !== "0px", getComputedStyle(document.querySelector(".content")).borderTopWidth);

if (new URLSearchParams(location.search).get("step") !== "light") {
  document.getElementById("themeDarkButton").click();
  await wait(150);
  ok("深色：预设切换到深色变体", cssVar("--bg-image").includes("#2c3a60"), cssVar("--bg-image").slice(0, 60));
  ok("深色：壁纸仍画在窗口底层", appImage().includes("rgb(44, 58, 96"), appImage().slice(0, 46));
  const darkSidebar = getComputedStyle(document.querySelector(".sidebar")).backgroundColor;
  ok("深色：侧栏表面跟随可见度变透", Math.abs(alphaOf(darkSidebar) - 0.56) < 0.02, darkSidebar);
  const darkStatus = getComputedStyle(document.querySelector(".statusbar")).backgroundColor;
  ok("深色：状态栏不再自持不透明底色", darkStatus === "rgba(0, 0, 0, 0)" || alphaOf(darkStatus) < 1, darkStatus);
  const darkFooter = getComputedStyle(document.querySelector(".settings-actions")).backgroundColor;
  const darkBody = getComputedStyle(document.querySelector(".settings-body")).backgroundColor;
  ok("深色：底部按钮条不再是浅色", firstNumber(darkFooter) < 90 && Math.abs(firstNumber(darkFooter) - firstNumber(darkBody)) <= 6, `footer=${darkFooter} body=${darkBody}`);
  const darkBrand = getComputedStyle(document.querySelector(".brand-copy strong")).color;
  ok("深色：品牌文字为浅色", firstNumber(darkBrand) > 180, darkBrand);
  document.title = "verify12-dark";
}

// 直接收起弹窗（不走「取消」），保留预览状态以便截图核对正文区。
document.getElementById("settingsOverlay").classList.add("hidden");
await wait(80);

const finalResults = results;
document.body.insertAdjacentHTML("beforeend", `<pre id="verifyOut" style="position:fixed;right:8px;top:8px;max-height:96%;overflow:auto;background:#111;color:#eee;z-index:9999;padding:10px;font-size:11px">${finalResults.map((item) => `${item.pass ? "PASS" : "FAIL"} ${item.name} ${item.detail}`).join("\n")}</pre>`);
window.__verifyResults = finalResults;
