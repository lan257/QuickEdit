import json, os, io

NOW = "2026-09-24T13:10:00.000Z"
sidecar = os.path.join("docs", "QuickEdit_Undeveloped_v2.md.qnote")
source = os.path.join("docs", "QuickEdit_Undeveloped_v2.md")

with io.open(sidecar, encoding="utf-8") as handle:
    data = json.load(handle)

replaced = 0
for annotation in data["annotations"]:
    if annotation["id"] == "c4f701e3-6b90-4d45-8a28-9e31f7c56d84":
        annotation["text"] = ("[Agent: qoder, 2026-09-24] 磨砂与透明度范围已按用户复验纠正：最初把半透明和 backdrop-filter 也用在了正文卡片上，"
                              "实测自选壁纸会把卡片染成一片米黄、卡片与背景失去区分；现已改回实心纸面（--paper 不透明），"
                              "磨砂只保留在侧栏与批注面板。「背景可见度」因此只作用于侧栏、批注面板和窗口边缘，正文可读性不随滑杆变化。")
        annotation["updatedAt"] = NOW
        replaced += 1
assert replaced == 1, replaced

data["annotations"].append({
    "id": "d8a1b4e6-2c95-4f7a-8b39-1e6d0c8f4a55",
    "scope": "general",
    "status": "open",
    "tags": ["根因"],
    "source": "agent",
    "text": ("[Agent: qoder, 2026-09-24] 设置弹窗滚不到底（用户读作「保存被删了」）的根因：.settings-modal 有 max-height、.modal 是 overflow:hidden，"
             "而 .settings-body 自己又写了 max-height: calc(100vh - 140px)；两套高度约束不联动，标题栏 min-height 108px 加上正文的 max-height 超出弹窗高度，"
             "正文的滚动视口被弹窗裁掉，吸底的「保存设置」落在裁切区之外，滚到底也看不见。已改为弹窗 flex 列、正文 flex:1 + min-height:0 自行滚动，"
             "并把弹窗 max-height 与遮罩 padding 对齐成 calc(100vh - 40px)。教训：往既有弹窗加内容必须同时验证最小窗口下原有控件仍然可达。"),
    "createdAt": NOW,
    "updatedAt": NOW,
})
data["updatedAt"] = NOW
data["target"] = {
    "name": os.path.basename(source),
    "size": os.path.getsize(source),
    "modifiedTime": int(os.path.getmtime(source) * 1000),
}
with io.open(sidecar, "w", encoding="utf-8", newline="\n") as handle:
    json.dump(data, handle, ensure_ascii=False, indent=2)
    handle.write("\n")
print("v2 qnote annotations =", len(data["annotations"]), "target", data["target"])
