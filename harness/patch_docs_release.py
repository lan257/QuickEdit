import io, os

path = os.path.join("docs", "QuickEdit_Undeveloped_v2.md")
with io.open(path, encoding="utf-8", newline="") as handle:
    raw = handle.read()
crlf = "\r\n" in raw
text = raw.replace("\r\n", "\n")

pairs = [
    ("版本：v1.2\n日期：2026-09-24\n状态：v2.0 / v2.1 探索版已实现到 Phase 8（详见 §11 状态总表），两轮复验待办 9 条已全部实现（§12）；Phase 9 MCP Bridge 尚未开始",
     "版本：v1.3\n日期：2026-09-24\n状态：已随 `2.2.0` 发布：v2.0 / v2.1 探索版实现到 Phase 8（详见 §11 状态总表），三轮复验待办 13 条全部实现（§12）；Phase 9 MCP Bridge 尚未开始"),
    ("## 12. 复验待办（2026-09-22 / 2026-09-24，共 13 条，已全部实现）",
     "## 12. 复验待办（2026-09-22 / 2026-09-24，共 13 条，已随 2.2.0 实现）"),
    ("| 已完成，待桌面复验 |", "| 已实现（2.2.0） |"),
]

for old, new in pairs:
    count = text.count(old)
    assert count >= 1, (count, old[:40])
    text = text.replace(old, new)
    print("replaced", count, "x", old[:34])

if crlf:
    text = text.replace("\n", "\r\n")
with io.open(path, "w", encoding="utf-8", newline="") as handle:
    handle.write(text)
