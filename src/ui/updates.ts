import { invoke } from "@tauri-apps/api/core";

const homepage = "https://app.zephinity.xyz/#quickedit";

function stableVersion(version: string): number[] | undefined {
  if (!/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/.test(version)) return;
  return version.split(".").map(Number);
}

function compare(a: number[], b: number[]): number {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

export function updateMessage(current: string, releases: string[]): string {
  const installed = stableVersion(current);
  let latest: number[] | undefined;
  for (const release of releases) {
    const version = stableVersion(release);
    if (version && (!latest || compare(version, latest) > 0)) latest = version;
  }
  if (!latest || !installed) return "无法确认正式版本，请访问官网查看。";
  const difference = compare(latest, installed);
  const status = difference > 0 ? "发现新版本，可前往官网下载。"
    : difference === 0 ? "已是最新版本。" : "当前版本高于官网版本，无需更新。";
  return `官网最新版 ${latest.join(".")} · ${status}`;
}

export function setupUpdates(dialog: HTMLElement, current: string): void {
  dialog.querySelector("#quickEditVersion")!.textContent = `QuickEdit · 当前版本 ${current}`;
  dialog.querySelector("#quickEditSite")!.textContent = homepage;
  const check = dialog.querySelector<HTMLButtonElement>("#checkUpdate")!;
  const status = dialog.querySelector("#updateStatus")!;
  check.addEventListener("click", async () => {
    check.disabled = true;
    status.textContent = "正在检查更新…";
    try {
      const releases = await invoke<string[]>("check_quickedit_update");
      status.textContent = updateMessage(current, releases);
    } catch {
      status.textContent = "无法检查更新，请检查网络或访问官网查看。";
    } finally {
      check.disabled = false;
    }
  });
  dialog.querySelector("#openQuickEditSite")!.addEventListener("click", async () => {
    try {
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(homepage);
    } catch {
      status.textContent = "无法打开浏览器，请手动访问上方官网地址。";
    }
  });
}
