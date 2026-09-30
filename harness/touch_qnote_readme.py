import json, os, io, datetime

path = "README.md.qnote"
with io.open(path, encoding="utf-8") as handle:
    data = json.load(handle)

now = "2026-09-24T09:20:00.000Z"
text = ("[Agent: qoder, 2026-09-24] 本次改动：V2 已完成清单补图片新交互（指针锚点缩放、拖拽平移、双击切换）、侧栏可拖拽记忆、"
        "F5 重新加载、Alt+↑/↓ 文档切换、查找匹配高亮与换行风格保留；运行入口那句「右上角小型 Run 图标」已按实际位置改写为信息页按钮；"
        "V2 backlog 里 2026-09-22 的 6 条待办改为本轮 9 条已实现并指向 §12。应用内帮助 src/QuickEdit_Config_Help.md 同步补了快捷键与界面两段说明。")

data["annotations"].append({
    "id": "e6f0a3b1-7c24-4d8e-9a5b-1f3c6d8e0a27",
    "scope": "general",
    "status": "open",
    "tags": [],
    "source": "agent",
    "text": text,
    "createdAt": now,
    "updatedAt": now,
})
data["updatedAt"] = now

size = os.path.getsize("README.md")
mtime = int(os.path.getmtime("README.md") * 1000)
data["target"] = {"name": "README.md", "size": size, "modifiedTime": mtime}

with io.open(path, "w", encoding="utf-8") as handle:
    json.dump(data, handle, ensure_ascii=False, indent=2)
    handle.write("\n")
print("ok", size, mtime, len(data["annotations"]))
