import io

path = "src/styles.css"
replacements = [
    (".folder-info-pane { min-width: 0; min-height: 0; flex: 1 1 auto; overflow: auto; padding: 34px; background: #fbfcfe;",
     ".folder-info-pane { min-width: 0; min-height: 0; flex: 1 1 auto; overflow: auto; padding: 34px; background: transparent;"),
    ("padding: 0 16px; border-bottom: 1px solid var(--line); color: var(--muted); background: #fbfcfe; font-size: 10px; }",
     "padding: 0 16px; border-bottom: 1px solid var(--line); color: var(--muted); background: transparent; font-size: 10px; }"),
    (".markdown-preview-pane { min-width: 0; min-height: 0; flex: 1 1 auto; overflow: auto; background: #fff;",
     ".markdown-preview-pane { min-width: 0; min-height: 0; flex: 1 1 auto; overflow: auto; background: transparent;"),
    (".docx-content { min-height: 0; flex: 1 1 auto; overflow: auto; padding: 34px 42px; color: #303947; background: #fff;",
     ".docx-content { min-height: 0; flex: 1 1 auto; overflow: auto; padding: 34px 42px; color: #303947; background: transparent;"),
    (".text-editor-host { position: relative; width: 100%; min-height: 0; flex: 1 1 auto; overflow: hidden; background: #fff; }",
     ".text-editor-host { position: relative; width: 100%; min-height: 0; flex: 1 1 auto; overflow: hidden; background: transparent; }"),
    (".office-body { min-height: 0; flex: 1 1 auto; overflow: auto; padding: 18px 24px 32px; background: #fff;",
     ".office-body { min-height: 0; flex: 1 1 auto; overflow: auto; padding: 18px 24px 32px; background: transparent;"),
    ("padding: 0 14px; border-top: 1px solid var(--line); color: var(--muted); background: #fbfcfe; font-size: 10px; }",
     "padding: 0 14px; border-top: 1px solid var(--line); color: var(--muted); background: transparent; font-size: 10px; }"),
    # 暗色：卡片内的阅读面跟随卡片表面，只有帮助弹窗仍自持底色。
    (""":root[data-theme="dark"] .text-editor-host,
:root[data-theme="dark"] .text-editor-host .cm-editor,
:root[data-theme="dark"] .text-editor-host .cm-scroller,
:root[data-theme="dark"] .markdown-preview-pane,
:root[data-theme="dark"] .docx-content,
:root[data-theme="dark"] .help-content { color: #e8ebf2; background: #20242d; }""",
     """:root[data-theme="dark"] .text-editor-host,
:root[data-theme="dark"] .text-editor-host .cm-editor,
:root[data-theme="dark"] .text-editor-host .cm-scroller,
:root[data-theme="dark"] .markdown-preview-pane,
:root[data-theme="dark"] .docx-content { color: #e8ebf2; background: transparent; }
:root[data-theme="dark"] .help-content { color: #e8ebf2; background: #20242d; }"""),
]

with io.open(path, encoding="utf-8", newline="") as handle:
    raw = handle.read()

# 工作副本是 CRLF（core.autocrlf=true），按 LF 匹配后再还原。
crlf = "\r\n" in raw
css = raw.replace("\r\n", "\n")

for old, new in replacements:
    count = css.count(old)
    assert count == 1, (count, old[:60])
    css = css.replace(old, new)

if crlf:
    css = css.replace("\n", "\r\n")

with io.open(path, "w", encoding="utf-8", newline="") as handle:
    handle.write(css)
print("patched", len(replacements), "rules; crlf =", crlf)
