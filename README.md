# VisualBrew

> *Your Reference Library for the AI Era — brew visual references into AI-ready style & motion recipes.*

VisualBrew 是一个面向 Vibe Coding 与 AI 视觉创作时代的**开源、本地优先、零 API Key** 视觉参考与风格提示词库：

- **桌面端与 CLI 共用进程内核心库（`@visualbrew/core`）**：即使退出桌面软件，你的 Coding Agent 仍可直接通过 `vbrew` CLI 搜库、读卡、抽帧、轻整理写回（风格配方可选）；
- **纯文本 `card.md` 为唯一事实来源**：支持字段级并发安全更新与冲突检测（绝不静默覆盖用户备注或 Agent 配方），SQLite（基于 Node 内置 `node:sqlite`，零 C++ 编译依赖）仅作检索加速器，删除后随时 `vbrew reindex` 无损重建；
- **零 API Key，多 Agent 原生协作**：复用你已有的 Coding Agent（Antigravity / Codex / Claude Code / MiniMax / `.agents`）多模态能力，通过统一 CLI + 标准 [SKILL.md](skills/visualbrew/SKILL.md) 完成轻整理、按需专业拆解与模糊记忆召回。

---

## 核心能力（v0.1）

- **[Chrome / Edge 快速收藏](docs/browser_capture.md)**。保存当前网页、框选可见区域、右键收藏图片或选中文字保存提示词。支持记录视频播放时间，按需下载整片或从当前时间开始的切片。
- **[网页与图片的区域拆解](docs/region_breakdown.md)**。在原图上框选，核对局部样式，写下想借鉴和避免的细节。可从搜索结果或视觉词典回到选区。
- **全类型参考收录**：支持网页 URL（Electron 离屏全页截图、CSS 色值与字体候选、局部渲染字体采样）、B 站 / YouTube / X 视频（支持全片与 `--clip-range` 精彩片段模式、自动生成 `preview.webm` 与时间码分镜故事板）、本地图片/剪贴板粘贴、以及生图提示词分类（`diffusion` / `code_art` / `design_ui` / `photo_real`）。
- **[个人视觉词典](docs/visual_dictionary.md)** 支持从中英文术语和画面描述查找案例，比较不同作品的片段与选区，并将已确认案例保存到默认参考板。
- **[收藏视频片段](docs/video_segments.md)**：从播放器标记起止时间，按备注找回镜头、循环观看并复制给 Agent。同一视频上的多个标记共享一份原件。
- **动效语法与高精度抽帧**：内置 `vbrew frames <id> --range 00:12-00:15 --fps 4` 为不支持原生看视频的模型生成关键转场高频连拍图；支持在桌面端一键复制「轻整理此卡」「按需专业拆解」「给 Agent 参考」指令。
- **凭印象相关度召回**：支持中英文大白话记忆词、主色系（色块自动聚类）、标签与来源类型混合筛选，搜索时自动按权重相关度排序。
- **默认轻整理，按需才拆解**：整理一张卡只补标题、白话记忆词、少量标签、可核实的位置和少量候选概念，不写配方，也不设固定字数、镜头数或零死帧规则；`ready` 只表示「已整理 = 可查找」，不要求有配方。想深入学习时再按需发起专业拆解（整条或自选区间），复用时优先交付原件/片段、个人备注与已测数据。
- **独立浅色/深色桌面画廊**：支持全局快捷键快速收录、拖放收录、视频 HTTP Range 拖拽进度、B 站/X 内置登录与 YouTube `cookies.txt` 合并、多 Agent Skill SHA-256 版本同步与卸载。

---

## Monorepo 结构

```text
VisualBrew/
├── packages/
│   ├── core/               # @visualbrew/core — 唯一核心操作、card.md 解析/锁/字段级冲突检测、SQLite 索引、媒体管线与 Doctor
│   └── cli/                # @visualbrew/cli  — visualbrew / vbrew 薄壳 CLI（全命令支持 --json）
├── skills/
│   └── visualbrew/
│       └── SKILL.md        # 通用多 Agent 技能说明书（默认轻整理、按需专业拆解、复用优先给原件）
├── apps/
│   ├── extension/          # Chrome / Edge Manifest V3 扩展，构建后加载 dist 目录
│   └── desktop/            # @visualbrew/desktop — Electron + React + Tailwind 浅/深色桌面画廊与网页抓样注入
├── docs/
│   └── v1_architecture_mvp.md
├── scripts/
│   └── build-win-launcher.mjs  # 可选生成 Windows 静默双击启动器 VisualBrew.exe
└── tests/
    └── e2e-acceptance.mjs  # 架构级端到端验收测试（真实 CLI + 真实 Electron BrowserWindow 网页抓样）
```

---

## Windows x64 试用

将便携 ZIP 完整解压，双击 `VisualBrew.exe`。拖入图片，搜索文件名，打开卡片点「复制给 Agent 参考」。退出托盘后，Agent 仍可用包内的 `vbrew.exe` 读取原件。无需安装 Git、Node.js 或 npm。详见[首次使用、Skill 和换包指南](docs/windows-trial.md)。

开发者在 Windows x64 上执行 `npm ci`、`npm run package:win`，再运行 `npm run test:win` 验证 `release/VisualBrew-<版本>-win-x64.zip`。构建使用系统 .NET Framework 4.x 的 C# 编译器和 tar.exe。`npm run build:exe` 只生成依赖源码目录的本地启动器。

也可在 GitHub Actions 手动运行 CI，从 `VisualBrew-windows-trial` 构件中取出便携 ZIP。参见[试用验收记录与复测方法](docs/windows-trial-validation.md)。

## 从源码快速开始

> **运行环境要求**：Node.js `>= 22.5.0`（推荐 **Node.js 24**，使用内置 `node:sqlite`，无需 Python / Visual Studio C++ 编译环境）。

### 1. 安装依赖与构建

```bash
npm install
npm run build
```

### 2. 环境自检与安装便携版视频工具（`ffmpeg` / `yt-dlp`）

```bash
# 全局链接 CLI（推荐，之后可直接使用 vbrew / visualbrew）
npm link -w @visualbrew/cli

# 检查环境并自动下载便携版 ffmpeg / ffprobe / yt-dlp 到 ~/.visualbrew/bin
vbrew doctor
vbrew doctor --install
```

### 3. 一键接入并管理你的 Coding Agent 技能版本

```bash
# 查看各 Agent 已安装的 SKILL.md 版本（SHA-256 比对）
vbrew setup-agent status

# 安装到指定 Agent（antigravity / minimax / codex / claude / agents）
vbrew setup-agent antigravity
vbrew setup-agent codex
vbrew setup-agent claude

# 一键将所有已安装的 Agent 技能同步到最新版 / 或卸载指定目标
vbrew setup-agent sync
vbrew setup-agent uninstall codex
```

### 4. 启动独立桌面画廊

```bash
# 开发模式（Vite + Electron）
npm run dev:desktop

# 或直接运行已构建版本
npm run start -w @visualbrew/desktop

# Windows 可选：在根目录生成带图标的双击静默启动器 VisualBrew.exe
npm run build:exe
```

---

## 常用 CLI 命令（全部支持 `--json`）

```bash
# 极速收录（网页 / B站 / YouTube / X / 本地图片视频 / 风格提示词）
vbrew add "https://linear.app" --note "暗黑克制网格与紫光" --json
vbrew add "https://www.bilibili.com/video/BV1xxxxxx" --clip-range "00:12-00:25" --json

# 查看收件箱待轻整理卡片（含原件路径与 recipe_hash）
vbrew inbox --json

# 读取单张卡片完整内容与路径
vbrew get <id> --json

# 按中文、英文、别名或 ID 查词。省略名称可列出整份词表
vbrew terms "Dolly Out" --json
vbrew search --q "镜头后拉" --json

# 按卡片本地时间导出原尺寸单帧、范围连拍或带声片段
vbrew frames <id> --at 00:04.125 --json
vbrew frames <id> --range 00:03-00:06 --fps 4 --json
vbrew clip <id> --range 00:03-00:06 --json

# Agent 轻整理写回（并发安全，绝不覆盖 user_note / 原作者提示词 / 已有配方，同段落冲突报 CONFLICT）
vbrew enrich <id> --title "..." --tags "暗黑科技,Linear风" --plain-memory "..." --concepts "镜头后拉,变焦拉远" --timestamps-file positions.md --append-timestamps --elapsed-ms 18500 --expected-recipe-hash <hash> --json

# 风格配方是可选的：只有用户明确要「可迁移配方」时才带 --recipe-file
vbrew enrich <id> --recipe-file recipe.md --expected-recipe-hash <hash> --json

# 模糊大白话 + 色系 + 标签混合检索（有关键词时默认按相关度排序）
vbrew search --q "黑底 紫光 Linear" --color purple --json

# 续跑缺失/失败的本地媒体任务
vbrew process [id] --json

# 删除 SQLite 后从纯文本文件夹全量重建索引
vbrew reindex --json
```

片段卡从 00:00 开始计时。导入 01:00–01:20 后，上面的 00:03–00:06 对应源视频 01:03–01:06。详见[视频导出说明与样片验证](docs/video_exports.md)。

---

## 视觉术语与证据

只看到界面变小、周围卡片出现时，可以说「有后拉观感」。要判断机位是否后移，还需比较前后景。查看[画面对照、字体回退实测与纠错方法](docs/visual_terms.md)。桌面端与 CLI 共用这份词表，手动修改候选会保留到下次整理。

## 测试与验证

```bash
npm test          # 运行 @visualbrew/core 与 @visualbrew/cli 全部单元测试
npm run test:e2e  # 运行架构级端到端验收测试（CLI + 真实 Electron 网页抓样 + 并发冲突 + SQLite 重建）
npm run typecheck # 全仓 TypeScript 严格类型检查
```

---

## License

[MIT](LICENSE)
