import json, os, io

targets = {
    "README.md.qnote": "README.md",
    os.path.join("docs", "QuickEdit_Undeveloped_v2.md.qnote"): os.path.join("docs", "QuickEdit_Undeveloped_v2.md"),
}

for sidecar, source in targets.items():
    with io.open(sidecar, encoding="utf-8") as handle:
        data = json.load(handle)
    data["target"] = {
        "name": data.get("target", {}).get("name") or os.path.basename(source),
        "size": os.path.getsize(source),
        "modifiedTime": int(os.path.getmtime(source) * 1000),
    }
    with io.open(sidecar, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    print(sidecar, "->", data["target"])
