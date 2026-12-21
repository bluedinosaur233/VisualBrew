# Windows 便携包试用记录

## 本地自动验收

2026-12-21 在 Windows x64（系统构建 26300）验证了 `VisualBrew-0.1.0-win-x64.zip`，大小 130,137,302 字节。此记录对应本地工作区当次构建，SHA-256 为 `AAE1D599F81E8546BD3293094B0700F797D9CB768DC22B540ED462C3194441F1`。重新打包后请按实际产物核对。

在 Windows x64 上执行 `npm ci`、`npm run package:win`、`npm run test:win` 可复测。测试驱动用 Node.js 启动，应用和 CLI 的子进程使用临时用户目录，PATH 仅保留 System32 和 Windows PowerShell。测试先用 where.exe 确认找不到 Git、Node.js、npm、全局 vbrew、ffmpeg、ffprobe 和 yt-dlp，再解压到仓库外含中文、空格和单引号的路径。

| 从开始检查环境起的累计时间 | 已验证操作 |
| --- | --- |
| 1.63 秒 | 解压完整 ZIP |
| 5.13 秒 | 启动画廊，确认自动建库，切换到空目录，检查视频工具提示，安装 Codex Skill，拖入 PNG，先搜无结果的词，再搜「海岸」，打开命中卡片，复制给 Agent，退出桌面进程 |
| 6.25 秒 | 在其他工作目录用 Windows PowerShell 执行复制内容中的 `vbrew.exe get <id> --json`，核对 ID，逐字节比对返回的原件与输入图片 |
| 13.44 秒 | 将同一个 ZIP 解压到新位置，确认 CLI 和画廊仍能访问原库，识别旧 Skill 路径，更新后核对新路径与版本状态 |

测试只在临时解压副本中加载界面驱动，用预选目录替代系统选择框，截获写入剪贴板的内容，等待桌面进程退出后再调用 CLI。计时不包括下载、人工操作或模型响应。

## 升级兼容与失败记录

- 用提交 `b644378` 的 core 和 CLI 在隔离目录创建自选库，导入带备注的图片。新包的桌面端以 smoke 模式打开同一配置，退出后用包内 CLI 搜索并读取旧卡，确认 ID、标题、备注一致，原图和 card.md 的 SHA-256 均未变化。
- 最初沿用 electron.exe 文件名，Electron 将程序识别为开发环境，桌面端找不到随包 Skill。运行时改名后从应用目录定位 Skill，桌面安装和 CLI 状态检查均通过。
- 旧版 CLI 不支持 `init`。复测使用独立 USERPROFILE 和 VISUALBREW_HOME，执行 `config --set-library` 后核对路径，导入时另传 `--library`。

## 外部试用待验证

宿主机装有开发工具。仍需在未安装 Git、Node.js 和 npm 的 Windows 实机或虚拟机上按[试用指南](windows-trial.md)人工验证，使用真实托盘菜单退出、系统剪贴板和本机 Agent 读取图片。记录系统和包版本、解压开始时间、Agent 首次正确描述原图的时间、失败步骤和恢复办法，以及换包后原库和旧卡的访问结果。视频工具的联网下载另行按需验证。
