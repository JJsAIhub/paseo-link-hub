# Changelog

## 1.2.0 · 2026-11-28

- Replaced runtime `/usr/bin/swiftc` compilation in `server/share.ts` with built-in macOS `/usr/bin/osascript` (AppKit JXA) so AirDrop and Share work without Xcode Command Line Tools or writing compiled binaries to disk.
- Added public-API fallback host resolution (`createFallbackHost` + pure `parseRouteContext` / `resolveLocalFileTarget`) so core chat right-click menus and local file actions keep working if Paseo changes internal frontend exports; removed the `<0.19.0` version upper bound (`requirements.paseo: ">=0.15.2"`).
- Added `link-hub.host` platform detection so Windows and Linux daemon hosts hide macOS-only menu items (Copy file, AirDrop, Share, HTML system browser button, Open in Preview) and use neutral folder labels.
- Localized HTML toolbar, attachment gallery, settings screen title, and server error messages, and updated manifest metadata and bilingual `OVERVIEW.md` / `OVERVIEW.zh-CN.md` for marketplace readiness.

## 2026-11-15 文件预览“打开方式”菜单（候选，未安装）

- 文件预览工具栏原“在新窗口中打开”按钮改为“打开方式”菜单：默认应用程序、其他打开方式、复制文件/复制文件路径、在 Finder 中显示，最后为“在新窗口中打开”（HTML 文件与有未保存改动时不提供该项）。复用现有菜单底座、文件 RPC 与兼容程序查询，未新增 RPC。
- 需宿主同次构建的窄接口：宿主按钮派发可取消的 `paseo:file-open-menu`（detail 含 serverId/workspaceId/path/canOpenNewWindow/openWindow/isCurrent），插件未接管时回落原独立窗口行为。
- 新增 8 项回归（菜单顺序与底部动作、RPC 参数、兼容程序子菜单、双 pane 不串文件、目标过期拦截、跨主机不接管、无 RPC 不接管、Escape/焦点返回）；177 项全套、typecheck、lint 通过。本轮未安装、未热加载，实机渲染与点击未验收。
- Markdown 预览正文里的本地文件链接与图片右键复用同一菜单（无独立窗口项）：相对路径按包含文档的目录解析，行列后缀交给宿主解析；网页链接、锚点、源码区、普通文字不接管；提交前复核 pane、文档路径、主机与链接。普通左键行为不变。
- 宿主按钮的回落同样遵守可用性：HTML 或未保存改动时不再新开窗口；`isCurrent` 在 StrictMode 的 setup-cleanup-setup 后仍然有效，并覆盖 pane 与主机变化。
- 新增 13 项回归（工具栏 8 项、文档预览 5 项，含改前失败对照）；182 项全套、typecheck、lint 通过。宿主隔离 worktree（HEAD + 本补丁）`expo export --platform web` 通过。本轮未安装、未热加载，实机渲染与点击未验收。

## 2026-11-15 本地行号修复

- 修复增强正文文件链接的.md:14行号被当作文件名导致ENOENT；169项回归、typecheck、lint通过，已热加载，实机点击待验。

## 2026-11-14 本地左键修复

- Better Paseo 消息中的本地文件链接普通左键走现有宿主右侧导航；保留官方链接及原有修饰键行为。
- 168项回归、typecheck、lint通过，已热加载；生产点击因Computer Use noWindowsAvailable未验收。

## 1.1.6 · 2026-11-14

- 增强正文的明确相对文件路径也进入文件菜单，由宿主按消息所属工作区解析；保留来源及执行前校验。
- 166项回归、类型检查和lint通过；真实DOM确认截图中五个链接均为相对路径。实际菜单和粘贴因桌面工具noWindowsAvailable未验收。

## 1.1.5 · 2026-11-13

- 兼容增强正文的文件链接文本元素，使用宿主插件消息行确认归属，再从无障碍标签读取完整本地路径。
- 保留主机、工作区、活动标签及执行前校验；路径按真实文件名编码，保留中文、百分号和类似行号的文件名。
- “Paseo内打开”对文本链接直接调用宿主文件页导航，避免触发增强正文自带的 Finder 定位动作。
- 补充11项回归：完整菜单、文件复制、上下文变化、非文件标签和消息归属。

## 1.1.4 · 2026-11-12

- 用户消息图片附件的原生预览增加同一消息内的左右切换、方向键、循环浏览和张数。保留原生缩放与关闭，关闭后恢复缩略图焦点。
- 增加“用预览打开”，将当前原图的临时副本交给 macOS Preview；仅在消息所属本机 daemon 上显示，不传到其他主机。
- 152 项测试、类型检查、lint 通过。

## 1.1.3 · 2026-11-09

- 文件信息读取失败时保留 Paseo 内打开、默认应用、其他打开方式、复制文件、复制路径和 Finder 六项；依赖真实文件的动作置灰，路径仍可复制，Paseo 内打开仍交给原链接。HTML 保留浏览器命名。
- 移除失败菜单中偷偷改用父目录的 Finder 动作，避免对原始路径和操作目标的误解；错误提示中的长路径完整换行。
- 150 项测试、类型检查与 lint 通过。

## 1.1.2 · 2026-11-09

- 文件解析失败时保留菜单结构：显示“文件不存在”后仍列出“其他打开方式”“默认应用程序”（禁用）、“复制路径”和“在 Finder 中显示”（定位到所在文件夹），不再只剩一行错误和一个复制项。

## 1.1.1 · 2026-11-09

- 兼容筛选收紧：文件夹目标只保留预设程序；文件目标要求应用声明该扩展名或具体类型，只声明 public.item/public.data 等宽泛类型的应用不再出现在“其他打开方式”。
- 原生应用打开后按 bundleId 激活窗口，避免应用停在 Paseo 后面看起来没反应；激活失败不影响已经打开的窗口。
- 文件缺失时显示“文件不存在：<路径>”，不再把 ENOENT 原文当菜单内容。
- HTML 工具栏的浏览器按钮改为地球图标，与原生“在新窗口中打开”区分。

## 1.1.0 · 2026-11-09

- 统一Paseo内打开/系统默认浏览器文案，主菜单与二级菜单收窄到188px；悬停惰性读取目标兼容程序。
- 修复分组容器导致悬停不展开、已聚焦行提前返回、菜单内部再次右键漏给系统及异步结果抢回键盘焦点。
- macOS应用库存仅收录有文档处理声明的应用，具体目标以NSWorkspace为准，启动前再次验证；原生项不自动持久化程序路径。
- 设置保留未保存编辑和删除，正确处理干净/脏草稿的外部revision与冲突。
- 按用户最后要求移除自有顶部程序按钮及菜单，保留聊天右键和设置。清除顶部贡献模块和对应旧测试，新增入口级无顶部注册回归。

## 1.0.2 · 2026-11-09

- 按用户指定分组：本地HTML显示“Paseo 浏览器、系统浏览器、其他打开方式”，移除多余的默认应用动作；普通文件增加“Paseo 打开”，保留“默认应用程序、其他打开方式”。
- 复制文件与路径放在打开组之后，Finder定位移至末尾；其他打开方式下方和Finder上方分别增加分隔线。去除菜单中的主机/剪贴板括号文案。
- 原生Paseo文件打开复用原链接的宿主行为；分隔线不参与键盘菜单导航。新增两项精确顺序和原生动作回归。

## 1.0.1 · 2026-11-09

- 菜单按解析目标命名：文件、文件夹、网页和图片使用对应复制文案；缺失或尚未确认的本地目标使用中性“复制路径”。
- 本地文件只保留规范路径复制，移除与之重复的原始链接复制；图片和外层链接指向同一地址时合并成一组。
- 区分图片内容、图片文件与图片路径；网页使用“复制网页链接”。顶部 Documents 和程序打开按钮未改动。
- 新增4项目标命名回归，调整既有断言以匹配新的复制语义。

## 1.0.0 · 2026-11-09

- 新建独立 `link-hub`，合并工作区打开工具、应用设置、网页点击偏好、HTML 工具栏与单一右键菜单；不依赖旧安装。
- 保留 `apps` 和 `link-behavior` 设置定义及默认值，统一设置入口与四个 `link-hub.*` 自定义 RPC。
- 菜单绑定源 host/workspace/pane/agent/tab，执行前检查来源和原始链接。多主机分别登记，未知主机不接管。
- 使用宿主分类与工作区基准，保留可信 linkify 文件目标。远程 URL、特殊协议及非本机 file URL 不交给文件 RPC。
- 保留编码文件名，daemon 只展开 home 前缀；文件缺失时仍返回绝对复制路径。stat 决定目录类型。
- 区分文件、图片内容及地址复制；图片套链接保留两组操作。明确系统文件动作与剪贴板发生在 daemon 主机。
- 保留键盘/焦点恢复、视口定位、明暗色和热卸载清理。正文颜色用于菜单，避免继承链接 active/visited 色，并保留对比度修正。
- 保留原 MIT 作者版权与许可原文。增加独立 lock 和回归。运行状态、恢复快照及真实系统验收由父任务负责。

验证：`npm run typecheck`、`npm test`（121/121）、`npm run lint`（0 warning/error）、`npm run probe` 通过；probe 使用当前安装的 0.15.2 renderer。`npm pack --dry-run --ignore-scripts` 验证 29 个发布文件且无旧源码或 node_modules。真实系统操作不在本轮单测验收范围。
