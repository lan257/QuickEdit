import json, os, io

NOW = "2026-09-24T11:40:00.000Z"

notes = {
    "README.md.qnote": ("README.md", [
        ("f1c4a8d2-3b6e-4f70-9a1d-8c25e6b70f31",
         "[Agent: qoder, 2026-09-24] 本次改动：V2 已完成清单新增「页面背景」一条（4 款渐变预设 + 自选图片、背景可见度、侧栏/正文/批注磨砂、正文卡片可关）。应用内帮助 src/QuickEdit_Config_Help.md 的「界面」段同步补了背景与正文卡片两条说明。"),
    ]),
    os.path.join("docs", "QuickEdit_Undeveloped_v2.md.qnote"): ("docs/QuickEdit_Undeveloped_v2.md", [
        ("a2d5e9c1-4f78-4b23-8e06-7c19d5a34b62",
         "[Agent: qoder, 2026-09-24] 本次改动清单：抬头日期与状态同步；§11 新增「页面背景与正文卡片」行；§12 由 9 条扩到 12 条（新增设置弹窗底部条配色、页面背景、正文卡片）；§13.2 删去已落地项，只留间距 token 化、强调色自定义、磨砂强度三项，并补一条「自选背景模糊强度是否独立可调」的待定问题。"),
        ("b3e6f0d2-5a89-4c34-9f17-8d20e6b45c73",
         "[Agent: qoder, 2026-09-24] 视觉轮根因与坑：1）设置弹窗底部按钮条写死 rgba(248,250,252,.96)，没有暗色覆盖，所以深色下整条变白——已改为 --settings-footer 变量并在暗色块覆盖。2）.app 的壁纸用 background-image 承载，而暗色块里原有 `:root[data-theme=\"dark\"] .app, .main, .notes-panel { background: var(--panel) }` 用的是 background 简写，会把 background-image 一起清掉，导致暗色下壁纸完全不显示；现已拆成 background-color，并让 .main 透明、.notes-panel 交给 color-mix。3）卡片/侧栏半透明用 color-mix(in srgb, … calc(var(--surface-alpha) * 100%), transparent) 实现，Chromium 计算值会序列化成 color(srgb r g b / a)，写断言时不要按 rgba 前缀匹配。"),
        ("c4f701e3-6b90-4d45-8a28-9e31f7c56d84",
         "[Agent: qoder, 2026-09-24] 与 §13.2 原建议相反的取舍：磨砂 backdrop-filter 也用在了正文卡片上（原建议是「正文与表格区不做」）。理由是它只在 data-wallpaper=on 时才写入，未选背景时样式与性能与之前完全一致；选背景本身就是用户主动开启的效果。需要你在桌面端确认：开启背景后长文档滚动是否掉帧，若有掉帧就把 .content 的 blur 去掉、只保留侧栏与批注面板。"),
    ]),
}

for sidecar, (source, items) in notes.items():
    with io.open(sidecar, encoding="utf-8") as handle:
        data = json.load(handle)
    for annotation_id, text in items:
        data["annotations"].append({
            "id": annotation_id,
            "scope": "general",
            "status": "open",
            "tags": [],
            "source": "agent",
            "text": text,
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
    print(sidecar, "annotations =", len(data["annotations"]), "target size", data["target"]["size"])
