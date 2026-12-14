# VisualBrew v1 架构设计与 MVP 方案（v1.2 定稿）

> **Slogan**：*Brew visual references into AI-ready style recipes.*
> **一句话定位**：面向 Vibe Coding 与 AI 视觉创作时代的**开源、本地优先、零 API Key** 视觉参考与风格提示词库——**软件负责极速收集、多媒体预处理与画廊浏览；AI 能力直接复用你已有的 Coding Agent 会话。**

---

## 一、核心架构总览（单一核心入口 + 适配器解耦）

为了保证 **独立桌面软件**、**各大 Coding Agent (CLI)** 以及 Phase 2 的 **浏览器插件** 行为完全一致、互不打架，所有业务编排全部收口到 `packages/core` 的**同一组公开核心操作（`add` / `get` / `search` / `enrich` / `update` / `processMedia` / `syncIndex`）**中，各端仅做薄薄一层输入输出翻译：

```mermaid
flowchart LR
    subgraph Adapters["1. 交互与适配层 (薄壳，不含业务编排)"]
        UI["桌面界面 (React)"] <-->|IPC| Main["Electron 主进程\n注入 WebCaptureProvider"]
        Agent["你的 Coding Agent\n+ SKILL.md"] <--> CLI["visualbrew / vbrew CLI\n参数解析 / JSON 输出"]
        Ext["浏览器插件 (Phase 2)"] -. HTTP .-> Bridge["本地 HTTP 桥接 (Phase 2)"]
    end

    subgraph Core["2. 进程内核心库 (packages/core)"]
        Ops["统一核心操作 API\nadd / get / search / enrich /\nupdate / processMedia / syncIndex"]
        Lock["跨进程卡片锁 + 冲突合并\n先写 card.md，再更新索引"]
        WebIface["WebCaptureProvider 接口\n(依赖倒置，不直接耦合 Electron)"]
    end

    subgraph Storage["3. 本地存储与异步媒体任务"]
        Files["明文素材库\nitems/<id>/card.md + media/ + derived/"]
        SQLite["SQLite 加速索引\n可随时删除并全量重建"]
        Media["异步媒体任务管线\nyt-dlp / ffmpeg / 提色 / 网页抓样"]
    end

    Main --> Ops
    CLI --> Ops
    Bridge -.-> Ops
    Ops --> Lock
    Lock --> Files
    Lock --> SQLite
    Ops --> Media
    Media --> Files
    Main -. 注入实现 .-> WebIface
    Media --> WebIface
```

### 关键架构决策与技术选型（结合本机 Windows 环境）

| 模块 | 选型方案 | 设计说明 |
|---|---|---|
| **项目与命令名** | **`VisualBrew`** / CLI: `visualbrew`（短别名 `vbrew`） | 默认素材库路径 `Documents/VisualBrewLibrary`（首次启动及设置页可随时自选切换） |
| **核心引擎形态** | **`packages/core` 作为进程内库运行** | 不强依赖后台常驻守护进程：**即使桌面软件完全退出，Agent 仍可直接通过 `vbrew` CLI 搜库、读卡、写配方**；Phase 2 上线浏览器插件时再启用本地 HTTP 桥接复用同一组 API |
| **桌面端框架** | **Electron + React + TypeScript + Vite + Tailwind CSS** | 本机已装 Node v24，全栈 TypeScript 开箱即跑（免装 5GB+ C++ 构建工具）；内置 Chromium 负责网页截屏与样式抓取；未来浏览器插件可共用类型定义 |
| **存储与索引** | **明文文件夹 + `card.md`（唯一事实来源）+ SQLite 索引** | 你的素材和笔记永远是普通文件，不锁死；SQLite 仅作检索加速器，删除后可从文件夹无损重建 |
| **网页抓样边界** | **依赖倒置：`core` 定义 `WebCaptureProvider` 接口** | `packages/core` 不直接引入 Electron；Electron 主进程注入隐藏 `BrowserWindow` 实现。**桌面关闭时，CLI 执行 `vbrew add <网页URL>` 照常保存网页卡，返回 `web_capture: "pending_desktop"`，下次打开桌面端自动补做截图与样式抓取** |
| **视频处理** | **`ffmpeg` + `yt-dlp`（内置一键便携安装引导）** | `yt-dlp` 负责 B站 / YouTube / X 整视频或切片下载；`ffmpeg` 负责生成**给 Agent 看的转场分镜故事板 `storyboard.jpg`** 与 **轻量悬停预览 `preview.webm`**（同时完整保留原视频，并规避 Electron H.264 编码兼容问题）。缺失依赖时通过 `vbrew doctor --install` 或界面一键下载便携版到 `~/.visualbrew/bin/` |

---

## 二、核心数据模型：双面「参考卡」与状态解耦

在 VisualBrew 里，无论收藏的是**整段视频、动效切片、网页前端、图片，还是纯文字风格提示词**，本质上都是同一张**双面参考卡**：
- **正面（视觉）**：画面 / 播放的视频 / 网页截图；
- **背面（配方）**：原作者提示词 + Agent 萃取的风格配方（网页兼容 `DESIGN.md`，视频产出分镜与风格引导词）。

### 1. 两个严格分离的状态维度

> [!IMPORTANT]
> **必须把「素材整理进度」和「媒体处理进度」拆开**——一张视频卡完全可能已经写了标题和配方，但预览转码失败或尚未完成；反过来，下载已完成但还没交给 Agent 整理。

1. **整理状态 (`status`)** —— 面向人与 Agent 的内容整理：
   - `inbox`（待整理）→ `ready`（已由 Agent 或人工整理归档）→ `archived`（已归档）
2. **媒体任务状态 (`media_state` + 持久化任务参数 `media_job.json`)** —— 面向异步下载与转码：
   - 独立追踪每一步产物：`original`（原件下载/复制）、`preview`（轻量预览）、`cover`（封面+提色）、`storyboard`（分镜图）、`web_capture`（网页截图+样式），各自处于 `pending | pending_desktop | running | done | failed | skipped`。
   - 所需参数（如原链接、`video_mode`、切片起止秒数 `clip_range`）**持久化在卡片目录内**（不依赖 SQLite），每一步先写入 `.tmp` 临时文件，成功后再原子重命名为正式产物。
   - **幂等可续跑**：软件中途退出或某一步失败时，下次启动（或运行 `vbrew process`）根据保存的参数与硬盘上已有的产物**仅补做缺失步骤**，已下载好的原视频和已完成的步骤绝不重跑，删除 SQLite 重建索引也不会丢失切片范围等参数。

### 2. 硬盘上的真实目录结构

```text
VisualBrewLibrary/
├── .visualbrew/
│   ├── config.json                 # 库配置（快捷键、下载清晰度、本地端口等）
│   ├── locks/                      # 跨进程卡片写入锁目录（短生命周期，支持过期清理）
│   └── index.sqlite                # SQLite 检索与色系索引（可随时删除重建）
└── items/
    └── 20261206_opus55-motion-a1b2/
        ├── card.md                 # ⭐ 唯一事实来源：人与 Agent 共享的纯文本卡片
        ├── media_job.json          # ⭐ 媒体任务参数与各步骤进度（供断点续跑与独立重建）
        ├── media/
        │   ├── original.mp4        # 原始视频 / 原图 / 网页高清长图
        │   └── preview.webm        # 轻量悬停预览版（视频类自动生成）
        └── derived/
            ├── cover.webp          # 画廊封面缩略图
            ├── storyboard.jpg      # ⭐ 给 Agent 看的带时间戳转场分镜拼图
            └── web_tokens.json     # 网页色值、CSS 字体候选、局部渲染字体采样与 Meta 信息
```

### 3. `card.md` 的标准结构（兼顾「大白话回忆」与「AI 高精度模仿」）

```markdown
---
id: 20261206_opus55-motion-a1b2
title: "黑底微光数据叙事动效宣传片"
type: video                         # video | web | image | prompt
video_mode: full                    # full(整视频) | clip(短片段) | null
clip_range: null                    # 例如 "00:12-00:25"，仅切片模式有值
status: ready                       # inbox | ready | archived
source_url: "https://www.bilibili.com/video/BV1xxxxxx?t=12"
source_platform: bilibili           # bilibili | youtube | x | web | local
created_at: "2026-12-06T23:30:00+08:00"
updated_at: "2026-12-06T23:35:00+08:00"
revision: 3                         # 每次写盘递增，用于并发冲突检测
duration_sec: 48
dominant_colors: ["#0A0A0F", "#7C3AED", "#E2E8F0"]
color_families: ["black", "purple"] # 供顶部色盘一键筛选
tags: ["暗黑科技", "动效视频", "数据可视化", "Kinetic Typography", "Linear风"]
mood: ["克制", "高级感", "未来感"]
user_note: "开头10秒字浮出来配紫色微光特别帅，想以后让其他Agent也能做出这种质感"
plain_memory: "黑底配淡淡紫色光晕的宣传视频，白色大字弹性弹出，中间有卡片缩放和发光边框转场，整体像苹果或Linear发布会"
has_source_prompt: true
has_vibe_recipe: true
---

## 原作者提示词 (Source Prompt)
（粘贴别人分享的原始 Prompt，若没有则留空）

## AI 风格配方 (Vibe Recipe / DESIGN.md)
> 由 Agent 根据分镜故事板自动拆解，可直接投喂给任意其他 Agent 复刻

### 视觉基调与色彩体系
- 背景基色：`#0A0A0F` 深炭黑，避免纯黑 `#000000`
- 强调光效：`#7C3AED` 径向微光渐变（透明度 18%~25%）
- 文字层级：主标题 `#F8FAFC`、副文 `#94A3B8`

### 节奏与动效法则
- 00:00–00:08：大号无衬线标题逐词缓入（缓动曲线偏 spring 弹性回弹）
- 00:08–00:22：UI 卡片沿 Z 轴推进，边缘 1px 半透明高光扫过
- 避坑约束：禁止廉价彩虹渐变、禁止过多杂乱粒子、保持 40% 以上暗部留白

## 亮点时间点与笔记 (Timestamps)
- `00:04` 标题弹性入场 + 底部紫光渐显
- `00:19` 多卡片 Bento 网格展开转场
```

---

## 三、并发写入冲突与索引恢复协议

因为桌面端和 CLI（Agent）是**两个独立进程**，且用户也可能手动编辑 `card.md`，系统在开工前即约定以下硬协议，防止“Agent 写回配方把用户刚改的备注覆盖掉”或“崩溃后索引失步”：

1. **Patch 语义写回（禁止整卡盲覆盖）**
   - `enrich` **只提交它要修改的字段**（如 `title`、`tags`、`mood`、`plain_memory`、`vibe_recipe`、`status`），绝不提交 `user_note`、`source_prompt` 或用户自定义段落。
2. **跨进程文件锁 + 锁内重读合并**
   - 桌面端和 CLI 写入同一张卡片前，必须先获取该卡片的跨进程锁（原子创建 `.visualbrew/locks/<id>.lock`，含 PID 与时间戳，超时自动判陈旧回收）。
   - 拿锁后**先从磁盘重新读取最新 `card.md`**，保留最新的 `user_note`、`## 原作者提示词`、`## 亮点时间点与笔记` 以及任何用户自定义的 Markdown 段落，仅合并本次 patch 指定的字段。
3. **目标段落冲突检测（乐观锁）**
   - Agent 在 `get` / `inbox` 阶段拿到当前卡片的 `recipe_hash`（或 `revision`），调用 `enrich` 时携带 `--expected-recipe-hash`（可选强校验）。
   - 如果在 Agent 分析期间，用户恰好修改了**同一块目标内容（例如手改了 `## AI 风格配方`）**，系统拒绝静默覆盖并返回明确的 `CONFLICT` JSON 错误与最新内容，让 Agent 重读后再决定如何合并；若用户改的只是 `user_note` 等无关字段，则自动无损保留、无缝合并成功！
4. **固定落盘顺序与启动自愈**
   - **固定顺序**：`写 card.md.tmp → 原子重命名覆盖 card.md → 更新 SQLite 索引（记录文件 mtime 与内容 hash）`。
   - **启动/容灾恢复**：桌面端或 CLI 打开库时，做一次轻量级增量校验（比对 `items/*/card.md` 的 mtime/存在性与 SQLite 记录），自动补齐漏索引或已更新的卡片；删除 `index.sqlite` 后运行 `vbrew reindex` 可 100% 从明文文件夹无损重建。

---

## 四、两大核心日常工作流

```mermaid
sequenceDiagram
    actor User as 你
    participant App as VisualBrew 桌面端
    participant Core as packages/core + 明文库
    participant Agent as 你的 Coding Agent + Skill

    Note over User,Agent: 流程 A：极速收录（立刻返 ID）→ 后台异步处理 → Agent 无损补全配方
    User->>App: 拖入视频/图片、粘贴 B站/网页链接或提示词
    App->>Core: core.add(...) 持久化 card.md 与 media_job.json
    Core-->>App: 毫秒级返回 card ID（状态 inbox），异步启动媒体任务
    Note right of Core: 独立执行下载 / preview.webm / storyboard.jpg / 网页截屏
    User->>Agent: 一句话：“整理 VisualBrew 收件箱”
    Agent->>Core: vbrew inbox --json
    Core-->>Agent: 返回待整理列表 + cover/storyboard 路径 + recipe_hash
    Agent->>Agent: 多模态看图/分镜（期间用户可随时在桌面改备注）
    Agent->>Core: vbrew enrich <id> --tags ... --recipe-file ...（仅传补丁）
    Core->>Core: 加锁重读最新 card.md → 保留用户备注 → 原子写盘 → 更新索引
    Core-->>App: 桌面端监听变化，画廊实时刷新为 ready

    Note over User,Agent: 流程 B：模糊记忆召回 → 直接参考干活
    User->>Agent: “找我库里那个黑底紫光、像Linear发布会的视频，照它风格做个开场页”
    Agent->>Core: vbrew search --q "黑底 紫光 Linear" --json
    Core-->>Agent: 返回候选卡片 + 原图/分镜路径 + 风格配方
    Agent->>Agent: 读取 card.md 与分镜图，直接开始 Vibe Coding
```

---

## 五、通用 Agent 适配方案（零 API Key 的关键）

为了同时丝滑支持 **Codex、Antigravity、MiniMax Code、Claude Code、DeepSeek Harness** 以及未来任何新 Agent，统一暴露 **CLI 工具箱（`visualbrew` / 短别名 `vbrew`）+ 标准 `SKILL.md` 说明书**：

### 1. 统一的 CLI 命令集（全部支持 `--json`）

| 命令 | 对应 Core 操作与职责 | 说明 |
|---|---|---|
| `vbrew add <url\|file>` | `core.add`：持久化卡片与媒体参数，立刻返回 ID 与各媒体步骤状态（桌面关闭时网页卡返回 `web_capture: "pending_desktop"`），按需启动本地可执行的媒体任务 | 人 / Agent 随手收 |
| `vbrew inbox [--json]` | `core.search({ status: 'inbox' })`：列出待整理卡片、视觉文件路径、媒体完成态及 `recipe_hash` | Agent 批处理整理 |
| `vbrew get <id> [--json]` | `core.get`：获取单张卡片全文、媒体状态、所有媒体绝对路径及 `recipe_hash` | Agent 深度阅读参考 |
| `vbrew get <id> --segment <segment-id>` | `core.resolveSegment` 读取[收藏片段](video_segments.md)的本地区间、源时间和个人取舍 | `frames` 和 `clip` 也支持按片段 ID 取样 |
| `vbrew enrich <id> ...` | `core.enrich`：仅以补丁方式更新指定元数据与风格配方，走跨进程锁与冲突保护，状态置为 `ready` | Agent 写回分析结果 |
| `vbrew search [--q] [--type] [--color] [--tag]` | `core.search`：跨大白话、标签、提示词、颜色混合检索 | Agent 模糊召回 |
| `vbrew terms [名称或 ID]` | `resolveVisualTerm` 解析词表中的名称与别名，`compare` 单列近似概念 | 查询中英文术语、识别依据与出处 |
| `vbrew process [id]` | `core.processMedia`：手动触发或续跑缺失/失败的本地媒体任务 | 断点续跑 / 排查 |
| `vbrew reindex` | `core.syncIndex({ full: true })`：从明文文件夹全量重建 SQLite 索引 | 容灾 / 手动改文件后 |
| `vbrew doctor [--install]` | 检测 `ffmpeg` / `yt-dlp` / 素材库健康度，支持自动下载便携版到 `~/.visualbrew/bin/` | 首次配置与排障 |
| `vbrew setup-agent [target]` | 一键部署标准 `SKILL.md` 到各 Agent 目录或输出通用 `AGENTS.md` 片段 | 新用户零门槛接入 |

### 2. 多 Agent 一键适配策略
`vbrew setup-agent` 维护一份权威 `SKILL.md`（教 Agent 如何读 `inbox`、如何看 `storyboard.jpg`、如何处理 `web_capture: "pending_desktop"`、如何产出双层记忆词 + `DESIGN.md`/视频分镜配方、如何用补丁式 `enrich` 写回并在遇到 `CONFLICT` 时重读合并），支持一键部署到：
- **Antigravity**：`~/.gemini/antigravity/skills/visualbrew/SKILL.md`
- **Codex**：`~/.codex/skills/visualbrew/SKILL.md`
- **Claude Code**：`~/.claude/skills/visualbrew/SKILL.md`
- **MiniMax Code / DeepSeek Harness / 其他兼容标准**：通用 `.agents/skills/visualbrew/SKILL.md` + 一键复制 `AGENTS.md` 引用片段

---

## 六、独立桌面端 UI 蓝图（MVP 第一版界面）

视觉风格定位：**克制的暗黑创意画廊风**（参考 Cosmos / Linear / Eagle 的留白与层次，默认深色模式让色彩丰富的素材成为主角，后续支持浅色切换）。

### 主窗口 4 大区域
1. **左侧窄导航栏（220px）**
   - `全部素材` / `收件箱 Inbox`（待整理徽章 + 一键复制*“整理 VisualBrew 收件箱”*提示词）
   - 四大媒介入口：`视频`（整视频 / 片段）、`网页前端`、`图片`、`风格提示词`
   - 热门标签快选
   - 底部：素材库路径 + 媒体工具状态指示（`ffmpeg` / `yt-dlp` / 待处理任务队列）+ 设置
2. **顶部极简工具栏**
   - 实时模糊搜索框（标题、大白话、标签、提示词全文）
   - **色系快捷圆点筛选**（红 / 橙 / 黄 / 绿 / 青 / 蓝 / 紫 / 黑 / 白灰）
   - 排序切换 + **`+ 收录` 按钮**
3. **主画布（响应式瀑布流画廊）**
   - **视频卡**：封面 + 时长与「整视频/片段」角标；**鼠标悬停静音自动流畅播放 `preview.webm`**；
   - **网页卡**：高清首屏截图 + 来源域名徽章（若由 CLI 离线收录则显示“正在自动补抓截图”轻量进度条）；
   - **图片卡**：原比例展示；
   - **提示词卡**：精致排版卡片预览（若已挂效果图则秀效果图 + 右下角 `Prompt` 徽章）；
   - 卡片状态角标清晰区分**整理态（待整理小黄点）**与**媒体处理态（下载中/失败重试图标）**。
4. **双面参考卡详情视图**
   - **左栏（视觉本体）**：原图 / 视频播放器（含打亮点时间戳 + 切换查看分镜故事板）/ 网页首屏与长图 + 色值字体面板 / 提示词卡补挂效果图 + 单步媒体任务重试入口；
   - **右栏（配方与信息）**：主色板点击复制 Hex、随时编辑大白话备注与标签、**双 Tab 配方区（`原作者提示词` | `AI 风格配方 / DESIGN.md`，均支持一键复制）**、底部「复制给 Agent 参考」快捷指令。

### 全局快速收录浮窗（Quick Capture）
- 系统托盘常驻，按全局快捷键随时弹出小窗：贴网址（自动识别 B站/YouTube 整视频或切片 vs 网页）、`Ctrl+V` 贴截图/拖文件、贴大段文字自动建风格提示词卡；打一句备注回车即立刻入库并后台异步处理，不卡界面。

---

## 七、MVP 分阶段开发路线图与核心验收标准

### 第一阶段：MVP 完整闭环

- **Step 1：Monorepo 骨架与核心存储引擎（`packages/core`）**
  - 初始化 Monorepo（npm workspaces + TypeScript），实现统一公开操作 API（`add` / `get` / `search` / `enrich` / `update` / `processMedia` / `syncIndex`）；
  - 实现 `card.md` 解析/序列化、跨进程文件锁、Patch 合并与冲突检测、`card.md` 优先写盘 + SQLite 增量自愈与全量重建；
  - 定义 `WebCaptureProvider` 接口与 `media_job.json` 断点续跑状态机。
- **Step 2：媒体预处理管线与环境自检**
  - 图片主色提取 & 封面缩略图；
  - `ffmpeg` 轻量 `preview.webm` + 转场分镜故事板 `storyboard.jpg`（全部走 `.tmp` 原子落盘与幂等续跑）；
  - `yt-dlp` 集成（B站 / YouTube / X 整视频与时间段切片下载）；
  - `Doctor` 工具检测与便携版一键安装。
- **Step 3：通用 CLI 与多 Agent Skill（`packages/cli` + `skills/visualbrew`）**
  - 薄壳 CLI（`visualbrew` / `vbrew`）对接 `core` 公开操作 + `--json` 协议；
  - 编写权威 `SKILL.md` 并实现 `vbrew setup-agent` 一键安装到各主流 Agent。
- **Step 4：Electron 独立桌面画廊与网页抓样注入（`apps/desktop`）**
  - 注入 Electron 隐藏 `BrowserWindow` 版 `WebCaptureProvider`，启动自动补做离线收录的待抓网页与缺失媒体步骤；
  - 完成暗黑画廊主窗口、瀑布流卡片、双面详情页、全局快捷键快速收录浮窗、托盘常驻与文件监听刷新。

### 架构级端到端验收场景（MVP 必须一次通过）

> [!NOTE]
> 以下单一端到端场景将作为 MVP 第一阶段的核心架构验收标准，一次性验证 VisualBrew 最重要的工程承诺：
> 1. **桌面关闭状态下**，用 `vbrew add`（CLI）收录一张网页卡和一张视频切片卡（返回 ID，网页标记 `pending_desktop`，视频记下切片参数）；
> 2. **打开桌面端**，系统自动识别并补做未完成的网页抓样与缺失媒体步骤（已完成的步骤不重跑）；
> 3. **模拟 Agent 并发分析**：在 Agent 读卡分析期间，用户在桌面端手动修改 `user_note`；随后 Agent 调用 `vbrew enrich` 写回标签与风格配方 → 两者均完好保留、互不覆盖（若同时改同一块配方则正确报 `CONFLICT`）；
> 4. **手动删除 `.visualbrew/index.sqlite` 并执行重建** → 重建后仍能按大白话和颜色搜到同一张卡，备注、配方与切片参数全部完整，已完成的媒体产物无需重跑。

### 明确暂不放进 MVP 第一版的功能（留给 Phase 2 / Phase 3）
- ❌ **Chrome/Edge 浏览器插件**（放在 **Phase 2**：B站 `<video>` 无水印一键截帧、录 5~15 秒片段、推整视频链接、网页抓样、划词收提示词；届时启用本地 HTTP 桥接，复用同一套 `core.add` 契约）；
- ❌ **Vibe Board 无限画布 / 多素材混搭打包**（Phase 3）；
- ❌ **云同步 / 账号体系 / 社区广场**（保持纯本地开源）；
- ❌ **MCP Server 包装**（Phase 3 作为 CLI + Skill 的可选补充）。
