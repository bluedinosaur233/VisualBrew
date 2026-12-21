# VisualBrew Windows x64 便携版

## 第一次交给 Agent

1. 记录开始时间。将 ZIP 全部解压到固定目录，保留 runtime 文件夹。双击 VisualBrew.exe。试用版未签名，请先核对来源。无需安装 Git、Node.js 或 npm，也无需管理员权限。
2. 首次启动自动创建 %USERPROFILE%\Documents\VisualBrewLibrary。点左下角路径打开当前库，或点齿轮 → 切换目录，选择一个空文件夹建库。请把库放在程序目录之外。
3. 将一张名为「蓝色海岸.png」的图片拖进画廊，搜索「海岸」，打开卡片，点「复制给 Agent 参考」。首次引用无需安装 Skill 或视频工具。
4. 右键系统托盘图标，选「退出 VisualBrew」。点窗口的 × 只会隐藏画廊。将指令发给同一台电脑、同一用户下能运行 PowerShell 和读取本地文件的 Coding Agent，让它读取 paths.original，描述一处画面细节。记录首次正确引用的时间。指令包含本机路径和卡片信息，发送前请确认内容。
5. 如需手动验证，在解压目录打开 PowerShell，执行以下命令。将 ID 替换成复制指令中的实际卡片编号。

```powershell
.\vbrew.exe search --q "海岸" --json
.\vbrew.exe get ID --json
```

程序不会修改系统 PATH。在其他目录运行时，可直接使用复制指令中的完整路径，例如 `& 'D:\VisualBrew\vbrew.exe' get ID --json`。返回的 paths.original 应指向库内可打开的图片。Agent 需要有权读取该目录，远程会话不能直接访问本地路径。

## Skill 与视频工具

- 在齿轮设置中找到「多 Coding Agent Skill 版本管理」，在对应 Agent 旁点「一键安装」。已有版本可点「立即更新」或同步已安装项。新开 Agent 会话加载。也可在解压目录运行 `.\vbrew.exe setup-agent codex --json`。
- 缺少 ffmpeg / ffprobe 会影响视频信息、预览、分镜、抽帧和剪辑。缺少 yt-dlp 无法下载在线视频。图片收藏、搜索和引用可以正常使用。
- 在「视频处理工具自检」点「一键安装便携版工具」。若下载失败，将可信来源的 ffmpeg.exe、ffprobe.exe、yt-dlp.exe 放入设置显示的便携工具目录（默认 %USERPROFILE%\.visualbrew\bin），重启后检查状态，再打开视频卡点「补做缺失媒体」。部分视频网站另需登录或 JavaScript 运行时。

## 换包与试用记录

退出托盘程序，备份素材库，将新包解压到另一个目录。用同一 Windows 用户启动，确认左下角仍是原库，搜索旧卡并核对原件。自选库路径保存在 %USERPROFILE%\.visualbrew\global-config.json。若路径有变，点「切换目录」选择原库根目录（含 items）。移动程序后请更新 Skill，重新复制引用指令，确认可用后再清理旧程序。

请记录 Windows 版本、包版本、解压到首次引用耗时、失败步骤及提示、处理结果、换包后旧卡和原件是否仍可访问。反馈前隐去私人路径和素材。
