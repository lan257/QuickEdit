# QuickEdit

QuickEdit 是 Windows 上的本地文档工作区。可以从一组文件里找到某段文字或一条批注，直接打开原文，编辑后对照磁盘版本检查改动。

<p align="center">
  <a href="https://github.com/lan257/QuickEdit/releases">
    <img src="https://img.shields.io/badge/QuickEdit-v3.5.0-5b6cf9" alt="QuickEdit v3.5.0" />
  </a>
  <img src="https://img.shields.io/badge/Windows-x64-0078d4" alt="Windows x64" />
  <img src="https://img.shields.io/badge/license-private-lightgrey" alt="Private project" />
</p>

## 3.5.0 脚本工具库

打开 **设置 → 常用 → MCP 脚本工具库**，点 **创建工具库**，再点 **复制配置**。将 `quickedit` 配置合并到可信客户端的 `mcpServers` 中，使用本机 Node.js 22 或更高版本通过 stdio 启动。关闭 QuickEdit 后即可独立调用 `qe_snapshot` 和 `qe_annotation`，传 `action=help` 查看各自用法。客户端可读写当前账户可访问的本机文档批注、读取快照、恢复已保存的正文。恢复前会自动保存保护快照。结束连接并从客户端移除配置即可停用。

脚本保存在当前应用数据目录的 `mcp/quickedit.mjs`。文档旁的 `.qnote` 文件以及数据目录下的 `snapshots` 快照库由两端共用。升级后首次启动自动导入本机 IndexedDB 中的旧快照并保留原库。便携版使用自身 `QuickEditData` 目录。移动便携版后请重新复制客户端配置。

表格支持右键复制，图片支持单击放大和滚轮缩放，鼠标停留时内容区保持清爽。可在 **设置 → 常用 → 应用更新** 检查版本并打开[官网](https://app.zephinity.xyz/#quickedit)。

置顶列表及高度随重启保留。拖动置顶区下边界可调高，双击恢复默认，内容过多时可独立滚动。

## 3.5.0 选择安装版

两个安装包共用程序、设置和升级路径，任选一个即可。Windows x64 需要 Microsoft Edge WebView2 Runtime。

| 下载 | 适用场景 |
| --- | --- |
| `QuickEdit-3.5.0-x64-setup.exe` | 只安装主程序。 |
| `QuickEdit-3.5.0-x64-guide-setup.exe` | 从开始菜单打开 **QuickEdit 新手教程**。在当前用户的“文档”目录下的 `QuickEdit\新手教程` 练习 TXT、HTML、JSON、CSV 和 Markdown。安装会跳过同名文件，卸载后保留练习稿。 |
| 便携版 | 解压到个人可写目录中直接运行，保留同目录的运行库。可另行解压教程包，打开整个“新手教程”文件夹，先读 `00-从这里开始.txt`。 |

**浏览工作区**　按 `Ctrl+P` 全局搜索。点工作区旁的 **＋** 新建或打开文档，用漏斗筛选已加载的文件。点 **…** 在侧栏右边连续调整文件排序和置顶区显示，左侧列表即时更新。按 `Esc`、点菜单外或再点 **…** 关闭。点标题栏左侧的按钮收起侧栏，点文件名复制完整路径。

**定位章节**　点 **大纲** 旁的图钉固定标题列表，点放大镜搜索。正文区变窄时固定列表会让出空间，按 `Ctrl+Shift+O` 仍可查找标题。拉宽窗口后，列表自动恢复。

<img src="docs/images/quickedit-331-workspace.png" alt="工作区、标签栏和固定大纲" width="100%" />

**两个窗格独立选模式**　打开两份可编辑文本，点标签栏右侧的 **双文档**。在每侧标题旁单独点 **编辑** 或 **预览**。可以并排查看网页和 Markdown 的排版，也能对照只读的 JSON 修改通知。按 `Ctrl+S` 保存当前一侧。同一份 Markdown 或 HTML 按 `Ctrl+\` 实时分屏，点 **互换** 调换源码和预览的位置。

**对照同一份文件的多个版本**　点 **版本 → 保存快照** 留下当前稿，未保存的文字也会记录。再次打开 **版本**，左侧选初稿，右侧选当前稿或另一份快照，点 **对比所选版本**。对比只读，不需要安装 Git。每个完整路径最多 20 份、共 8 MiB，单份最多 2 MiB、12 万行。达到上限需手动删除旧稿。手动保存、MCP 创建和恢复前的保护快照均写入本机共享快照库，路径和全文以明文存储。移动文件后快照仍归原路径，清除应用数据会丢失快照，重要内容请另行备份。

**终端**　默认提供系统自带的 Windows PowerShell 和 cmd。升级时保留自建、修改过、隐藏或已设为默认的启动项。需要 PowerShell 7、Python 等程序时在 **启动项** 中添加。

## 自定义终端和 Markdown 剪贴板

打开 **终端 → 启动项** 或 **设置 → 运行器 → 管理终端与运行器**。程序、终端启动参数、文件扩展名和运行参数在同一个窗口编辑。可新增、改名、隐藏、删除或设置默认终端。程序缺失时可保留配置，点 **浏览** 选择程序后再启动。检测只查找文件。

已安装 Python 启动器时，点 **新增**，名称和程序填 `py`，终端参数留空，扩展名填写 `.py`，运行参数填写 `{file}`。保存后从终端选择 `py` 打开交互环境，点击脚本的运行按钮执行磁盘上的文件。配置支持逐行输入参数，也可以在高级配置中复制整个数组迁移。请仅使用可信程序，参数按明文保存。

打开 [桥下书市演示](examples/Markdown演示/00-从这里开始.md)，试试固定大纲、粘贴电子表格或截图。预览中右击表格可复制为电子表格或 Markdown，右击已加载的图片可复制图像。用 `Ctrl+Alt+I` 引用本地图片，`Ctrl+Alt+K` 插入链接。截图保存在文档旁的同名 `.assets` 目录，分享时一起带上。

<img src="docs/images/quickedit-32-outline.png" alt="固定大纲与 Markdown 分屏预览" width="100%" />

## 批注、回复与分屏

默认使用独立批注。选中文字，按 `Ctrl+Alt+M` 留言。在右侧批注卡片点 **回复**，写完按 `Ctrl+Enter`。批注和回复自动保存到同目录的 `.qnote`，正文保持原样。工具栏、选区浮条和命令面板都会隐藏行内审阅入口。

要把审阅意见写进正文，在 **设置 → 常用 → Markdown 批注方式** 选择 **行内 · CriticMarkup**。按 `Ctrl+Alt+R` 或点 **行内审阅** 打开当前文档的批注与修订列表，无需选中文字。可直接在预览中定位、回复和处理修订。按 `Ctrl+\` 切换实时分屏。要插入新文字，将光标放在编辑区，点 **行内审阅 → 在此新增**。

<img src="docs/images/quickedit-31-split.png" alt="暖纸主题中的 Markdown 分屏、图片、表格和修订预览" width="100%" />

| 想做的事 | 操作 | 结果 |
| --- | --- | --- |
| 记录个人意见 | 默认模式下选中文字，按 `Ctrl+Alt+M` | 批注单独保存到 `.qnote`，可在批注中心检索 |
| 共享文字批注 | 行内模式下选中同一段内的普通文字，按 `Ctrl+Alt+M`，填写单行意见，可选署名 | 高亮和批注进入 Markdown 草稿，`Ctrl+S` 后随正文分享 |
| 审阅团队文稿 | **行内审阅** 中按类型、署名或文本筛选，点行号定位 | 可回复留言、编辑批注、逐条接受或拒绝单行增删和替换。接受删除才会删掉原文 |
| 清理批注和高亮 | 点 **删除批注**、**取消高亮** 或 **删除批注并取消高亮** | 保留正文。关闭窗口后可按 `Ctrl+Z` 撤销 |
| 同时修改两份文档 | 打开两个可编辑的文本标签，点 **双文档** | 两侧分别编辑和撤销，`Ctrl+S` 保存当前一侧 |
| 查找章节或调整布局 | `Ctrl+Shift+O` 打开大纲，拖动分隔线，双击复位 | Markdown 可切换同步滚动。Markdown 和 HTML 均可上下或左右实时预览 |

切换模式保留原有数据。独立模式下，已有行内标记按普通 Markdown 显示。文件级批注、其他格式的批注和独立批注中心继续使用 `.qnote`。含回复的 `.qnote` 请用 3.3.3 或更新版本保存，旧版写回可能丢失回复。

大型规则 Markdown 表格按页预览。输入页码，按 `Enter` 跳转。预览查找和复制到 Excel 只涉及当前页。复制 Markdown 可获取整表，切换到编辑可搜索全文。

## 工作区

从起始页打开文档或新增工作区。点侧栏的房子即可回到起始页，当前标签和未保存的编辑仍在本次会话里。

按 `F1` 打开帮助，直接输入关键词搜索全文。用 `Enter` 和 `Shift+Enter` 查看下一处和上一处匹配。点 **导出帮助** 可将完整帮助另存为 Markdown 文件。

**首次试用**可把便携版放在个人可写目录，配置、工作区、审阅记录和 WebView2 缓存保存在程序旁的 `QuickEditData` 中。**安装升级**请先保存并关闭旧版，安装版沿用当前用户的配置和单实例通道。两种版本都直接读写原文件和同目录的 `.qnote`，请避免同时编辑同一文件。Windows 集成设置对当前用户生效。

| 快捷键 | 功能 | 操作 |
| --- | --- | --- |
| `Ctrl+P` | 快速打开 | 用文件名或相对路径定位工作区内尚未展开的文件 |
| `Ctrl+Shift+F` | 正文搜索 | 查找普通文本和脚本，按回车直达匹配行，已编辑文本优先显示草稿 |
| `Ctrl+Shift+M` | 批注中心 | 按内容或标签筛选，回车打开原文和目标批注 |
| `Ctrl+Alt+R` | 行内批注管理 | 在 Markdown 行内模式下查找和处理当前文档的批注与修订 |
| `Ctrl+K` 或 `Ctrl+Shift+P` | 命令面板 | 按操作名称或快捷键过滤可用命令 |
| `Ctrl+Shift+D` | 文本对比 | 左侧选择磁盘文件或另一标签，右侧查看当前编辑，按 `Alt+↑` 或 `Alt+↓` 在差异间跳转 |

搜索按需在本机运行。每次最多显示 500 条，遍历 50,000 项，累计读取 128 MiB。磁盘正文支持 UTF-8 和带 BOM 的 UTF-16，单文件最高 8 MiB，批注文件最高 2 MiB。跳过链接、重解析点、依赖与构建目录。文本对比为只读，每侧最多 12 万行和 8,388,608 个 UTF-16 代码单元，复杂差异可能使用近似对齐。

## 界面预览

<p align="center">
  <img src="docs/images/quickedit-31-critic.png" alt="单条修订与评论检索" width="48%" />
  <img src="docs/images/quickedit-31-table.png" alt="Markdown 表格编辑" width="48%" />
</p>

<p align="center">
  <img src="docs/images/quickedit-3-home.png" alt="QuickEdit 3 起始页" width="48%" />
  <img src="docs/images/quickedit-3-compare.png" alt="QuickEdit 3 文本对比" width="48%" />
</p>

> 界面使用示例文件展示。

## 试一次保存前检查

1. 用“新增工作区”打开一个示例目录，按 `Ctrl+P` 输入文件名，打开一个普通文本文件。
2. 输入一行容易辨认的文字，按 `Ctrl+Shift+F` 搜索这段文字，回车后应选中草稿中的匹配内容。
3. 按 `Ctrl+Shift+D`，选择“与磁盘版本对比”。右侧显示新增行。按 `Esc` 返回编辑器，确认后按 `Ctrl+S` 保存。

## 产品定位

QuickEdit 可以概括为：

> **一个面向 Windows 的本地资料工作台，用于快速查看、定位、批注、编辑和保存文件。**

它更适合以下场景：

- 管理包含文档、脚本、笔记、表格和资料的本地 Workspace；
- 快速浏览和筛选文件，而不是启动完整办公套件；
- 对文本和 Markdown 进行高频小规模编辑；
- 快速查看或修改 XLSX 表格；
- 阅读 PDF 和 DOCX，并在文件旁保存批注；
- 在同一个窗口内完成文件管理、查找替换、阅读、编辑和终端调用。

QuickEdit 更像是“本地文件工作台”，而不是传统意义上的办公软件、写作软件或开发 IDE。它关注的是：**让本地文件更快被打开、更快被理解，也更快被处理。**

## 核心设计原则

### 本地优先

文件直接在本机处理，不依赖云端同步、在线账号或网络服务。文件系统读写统一经过 Rust command 层，尽量保证操作路径清晰、稳定、可控。

### 轻量快速

性能重点不是盲目追求复杂解析的极限速度，而是避免不必要的工作：

- 启动时不解析文档正文；
- 打开工作区时优先读取文件元数据；
- 选中文件后才加载对应内容；
- Excel、PDF、DOCX 等解析能力按需启用；
- 大目录采用异步枚举和懒加载思路。

核心原则是：

> **宁可多次短等待，也不允许一次长时间冻结。**

### 简单、可靠、低侵入

默认批注保存在同目录的 `.qnote` 文件中，原文保持不变。行内批注和接受或拒绝修订会修改 Markdown 草稿，保存前可与磁盘版本对比。

## 主要能力

### Workspace / 文件管理

- 打开本地工作目录或单个文档；
- 只读取文件元数据构建工作区，选中文件后再加载正文；
- 搜索、过滤和排序文件列表；
- 从列表移除文件但不删除磁盘文件；
- 使用 `F2` 重命名文件或文件夹；
- 复制完整文件路径；
- 查看文件夹位置、时间和文件数量。

### 文本与 Markdown

- 支持 UTF-8、UTF-8 BOM、UTF-16；
- 文本编辑、保存和外部修改检测；
- Markdown 编辑、分屏与预览三种视图。仅查看预览不会修改原文。
- **图片** 插入本机引用，同盘优先使用相对路径。支持 PNG、JPEG、GIF、WebP、BMP、AVIF，本地单图上限 32 MiB。可用 `![图名|360](图.png)` 或 `![[图.png|360]]` 指定宽度。点击图片放大，带链接图片用 `Alt+单击`。远程图片按域名提示手动加载。
- **表格** 或 `Ctrl+Alt+T` 在光标处新建或编辑表格。选中制表符分隔的文字可按首行表头转换。支持多格粘贴、增删行列、对齐。单元格限单行，最多 100 个数据行、24 列。应用后会规范表格边线与空格，可整次撤销。
- `Ctrl+F` 查找、`Ctrl+H` 替换；
- 支持上一个/下一个、大小写匹配、单次替换和全部替换。

### Excel / XLSX

- Sheet 切换；
- 基础单元格编辑；
- 保存回写；
- 显示当前 Sheet 与单元格位置。

### PDF / DOCX

- 本地只读阅读；
- PDF 连续阅读和当前页状态；
- DOCX 内容渲染；
- 复杂编辑场景可交给系统程序处理。

### 批注

- 独立批注支持标签、处理状态和回复。可单独删除本机身份写的回复，清除应用数据会重置本机身份。
- Markdown 行内支持 `{++新增++}`、`{--删除--}`、`{~~旧~>新~~}`、`{==高亮==}` 与 `{>>批注<<}`。带署名的选区批注如 `{==预算==}{>>Ada|NOTE: 请确认金额<<}`。
- 行内批注和高亮可跨同一段内的普通换行。跨段、强制换行、代码、链接和复杂格式请使用独立批注。留言本身限单行。
- 行内回复沿用[团队示例](https://github.com/idea-zone/Typora-V2-CriticMarkup-Setup/blob/main/examples/Review-demo.md)的消息编号和回复关系。可继续回复已有回复。删除父留言前请先处理其回复。修订列表跳过代码、嵌套和已划去的标记。
- 支持全文、文本选区、PDF 页面、Excel 单元格和 Markdown 预览选区；
- 文件改名时同步更新批注关联路径。

### 内置终端

- 启动项支持自定义程序。可编辑或删除全部预设，无默认项时用系统 PowerShell 打开新终端。
- 在 cmd 等会话里用 `Ctrl+V`、`Ctrl+Shift+V`、`Shift+Insert` 或右键粘贴。含换行或控制字符的文本先预览确认。
- 根据 Workspace、当前文件或默认目录确定 cwd；
- 支持多个终端会话、切换、重启和关闭；
- 使用 Ctrl+反引号键快速打开或关闭终端面板；
- `1.1.0` 修复 xterm 辅助输入控件在 WebView2 中误显示为底部黑色长条的问题。

### Windows 集成

- 单实例运行和命令行参数转发；
- 资源管理器右键菜单 / Open With；
- 本地文件操作统一通过 Rust command 层完成。

## V1 与 V2 版本沿革

### V1：稳定基础版本

V1 定位为 QuickEdit 的稳定基础版本，重点是维护和完善已有能力：

- 稳定性优化；
- 性能改进；
- 打开和保存体验优化；
- 交互细节调整；
- 兼容性改进；
- Bug 修复；
- 安装包和 Windows 集成的持续维护。

除非出现非常明确且必要的需求，V1 不再轻易引入新的复杂功能，尽量保持：

> **简单、轻量、稳定，并长期作为可靠的基础版本持续维护。**

### V2：改进版与实验版本

V2 承载新的文件能力与尚未充分验证的工作流。当前实现状态：

已完成：

- 工程化分层：前端 `core / features / handlers / ui`，Rust `error / models / services / commands / windows`；格式经 `HandlerRegistry` 注册，重型依赖（SheetJS、pdf.js、mammoth、papaparse、DOMPurify）按需动态加载；
- 统一对象信息页：文件夹、不支持格式、可执行文件、过大文件、加载失败共用一套视图，未支持格式可直接“以文本方式打开”，可运行文件在信息页直接“在终端运行”；
- 图片只读 Viewer：适应窗口、以指针为锚点的滚轮缩放、拖拽平移、双击切换适应/100%、旋转、系统打开，切换文档时释放 Blob；
- 左侧文件栏宽度可拖拽调整并记忆，双击边缘恢复默认；
- `F5` 重新加载当前文档或工作区，`Alt+↑` / `Alt+↓` 在上一个/下一个可见文档间切换；
- 查找匹配在正文中高亮（当前匹配单独配色），忽略大小写按位置精确匹配；编辑保存保留文件原有 CRLF/LF 换行风格；
- HTML 静态安全预览：保留原页面样式，脚本不执行、远程资源不抓取，同时可切回文本编辑；
- CSV 表格查看与编辑：引号/逗号/BOM/CRLF 往返一致，虚拟滚动 + 粘顶表头 + 单元格查找；
- 脚本运行：`.bat/.cmd/.ps1` 可直接编辑，点击运行总是新建终端并切到脚本所在目录，自定义 Runner 支持占位符与空格/中文路径；不绕过 PowerShell 执行策略；
- PPTX 逐页正文 + 翻页；`.doc/.ppt` 尽力抽取正文文字；
- 大文件分批只读加载（文本按行安全切块、二进制走 IPC 分段、PDF 页窗口释放远处画布、XLSX 按 200 行分段浏览）；
- 浅色 / 深色 / 跟随系统主题，选择持久化并实时跟随系统；终端面板固定深底并自带 16 色 ANSI 调色板；
- 侧栏文件类型徽标按常用格式显示主题适配色，其他格式使用中性色；
- Agent Change Review：记录基线 → 采集差异 → 行级 Diff → 整轮确认或回滚，审计与回滚数据分离，回滚原因写回记录供 Agent 读取。

已明确的降级边界：

- `.doc` / `.ppt` 只能取出正文文字，不保留版式、图片与表格结构；无法抽取时进入信息页并用系统程序打开；
- PPTX 是文字抽取视图，不还原母版、动画与图片；
- 大文本与大 CSV 为只读，搜索只在已加载部分生效。

V2 backlog（单一入口为 `docs/QuickEdit_Undeveloped_v2.md`，其 §11 状态总表、§12 复验待办、§13 探索方向）：

- MCP Bridge（`quickedit-mcp` stdio + 本地 IPC），让 Agent 直接调用 review.begin / track / capture / get / history；审批动作仍只在界面完成；
- SheetJS 解析移入 Web Worker；超大 CSV 分段只读加载；
- MCP sidecar 随安装包分发；
- 崩溃恢复与自动保存草稿、外部修改冲突检测与简单合并。
- 2026-09-22/09-24 三轮复验待办共 13 条已全部实现，随 `2.2.0` 发布（清单见 `docs/QuickEdit_Undeveloped_v2.md` §12）。

QuickEdit 不默认演进为：

- IDE；
- 完整 Office 套件；
- Git GUI；
- Build / Debug / Test 系统；
- Agent 自主执行平台；
- 云同步或多人协作平台；
- 超大文件分析器。

长期边界是：

> **QuickEdit 负责查看、定位、批注、审阅和确认；复杂分析、Agent Planning 和 Shell Execution 交给专业工具。**

## 技术栈

- Tauri v2
- Vite
- TypeScript
- HTML / CSS
- Rust
- `@xterm/xterm` + `@xterm/addon-fit`
- `markdown-it`、`xlsx`、`pdfjs-dist`、`mammoth`

前端负责界面和交互，Rust 负责本地文件系统访问、编码处理、命令封装、原子写入、终端进程和 Windows 集成。

## 快速开始

### 环境要求

- Node.js 24、pnpm 10
- Rust MSVC 工具链、Visual Studio C++ 生成工具和 Windows SDK
- Microsoft Edge WebView2 运行时

### 安装与开发运行

```powershell
pnpm install
pnpm tauri dev
```

### 前端构建

```powershell
pnpm build
```

### Rust 测试

```powershell
node scripts/build-mcp.mjs
cargo test --manifest-path src-tauri/Cargo.toml
```

### 打包发布

```powershell
.\scripts\build-installers.ps1
pnpm tauri build --no-bundle --features portable
```

第一条命令将两个 x64 安装包写入 `src-tauri/target/release/installers`。第二条命令生成便携版 `src-tauri/target/release/quickedit.exe`，再次构建其他版本之前请先复制出来。单独分发教程时，将 `examples/Markdown演示` 整个目录复制到 `examples/新手教程` 的发行副本内，保留素材和旁注。

## 项目结构

```text
QuickEdit/
├── index.html              # 主界面
├── src/
│   ├── main.ts             # 控制器：状态、视图切换、快捷键
│   ├── core/               # 类型、HandlerRegistry、路径/格式化工具
│   ├── editor/             # CodeMirror 编辑器封装
│   ├── annotations/        # 批注服务、锚点、各视图渲染器、面板 UI
│   ├── features/           # 工作区搜索、文本对比、终端、Runner、HTML 预览、审阅
│   ├── handlers/           # 各格式 Handler（按需动态加载）
│   ├── ui/                 # DOM 元素、视图切换、菜单、提示
│   ├── styles.css          # 样式与主题 token
│   └── QuickEdit_Config_Help.md
├── src-tauri/
│   ├── src/                # lib.rs 装配；commands / services / models / windows 分层
│   ├── tauri.conf.json     # Tauri 配置
│   ├── capabilities/       # 权限配置
│   └── windows/             # 安装/卸载钩子
├── docs/                    # 开发与版本计划文档
│   └── images/              # README 展示图片
├── 设计文档/                # 需求与设计文档
└── README.md
```

## 文档索引

| 文档 | 说明 |
|---|---|
| `docs/QuickEdit_Development_v1.md` | V1 架构、命令清单、实现和验证流程 |
| `docs/QuickEdit_V1_Stable_V2_Plan_v1.md` | V1 稳定版范围与 V2 规划原则 |
| `docs/QuickEdit_Undeveloped_v1.md` | V1 待开发项 |
| `docs/QuickEdit_Undeveloped_v2.md` | v2.0+ 待开发项的单一入口 |
| `docs/QuickEdit_Execution_Roadmap_v1.md` | P0–P5 执行路线图 |
| `设计文档/QuickEdit_Requirements_Specification.md` | 需求规格 |
| `设计文档/QuickEdit_Design_Document.md` | 总体设计与架构文档 |
| `设计文档/QuickEdit_v2_Plus_Requirements_Design_Roadmap.md` | v2.0+ 需求设计与演进路线 |
| `设计文档/QuickEdit_Annotation_V2_Requirements_Design.md` | Annotation V2 设计 |
| `设计文档/QuickEdit_Annotation_V2_1_Content_First_Requirements_Design.md` | Annotation V2.1 内容优先批注设计（已实现） |
| `设计文档/QuickEdit_V2_Exploration_Overnight_Implementation_Design.md` | v2 探索版需求与实施设计（Phase 0–9，本轮已实现部分的直接依据） |
| `设计文档/QuickEdit_Agent_Change_Review_MCP_Requirements_Design.md` | Agent Change Review 与 MCP Bridge 设计 |
| `设计文档/需求零碎记录.md` | 需求原始记录（逐条状态见待开发文档） |

## 版本与验证

`package.json`、`src-tauri/tauri.conf.json`、`src-tauri/Cargo.toml` 和 `src-tauri/Cargo.lock` 中的应用版本均为 `3.5.0`。

推荐在提交前执行：

```powershell
pnpm test
pnpm build
cargo test --manifest-path src-tauri/Cargo.toml
```

## 一句话总结

**QuickEdit 是一个面向 Windows 的本地文件工作台：用更低的启动成本，快速打开、查看、编辑、批注和保存 Excel、DOCX、PDF、Markdown 以及其他常用文件。**
