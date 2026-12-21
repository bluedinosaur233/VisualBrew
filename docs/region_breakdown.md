# 网页与图片的区域拆解

在网页长图或图片原件上点「框选区域」。拖出矩形后，可以直接复制选区拆解指令发给 Agent，也可以手动选择术语并保存到[视觉词典](visual_dictionary.md)。整图拆解入口在「视觉拆解」页签内。只想找回素材时，无需拆解。

Agent 写回后，点击讲解标题会在左侧原图高亮对应区域。右侧分别显示画面事实、取样范围、模型判断、局限和建议表达。用自己的话改写「我的创作描述」，填写想借鉴、避免和纠错，保存后可「引用区域与取舍」。网页可选复制生成项目 `DESIGN.md` 的指令，图片可单独复制已记录的原作者提示词。

## 如何复查

[案例数据](../benchmarks/regions/lessons.mjs)提供四条完整讲解。网页是两张本地测试页，抓样使用 Electron、1440 × 900 视口和 1 倍设备缩放。截图、样式数据和生成图均可离线查看。

| 案例 | 取样与判断 | 在新项目里怎么说 |
| --- | --- | --- |
| [Folio 07](../benchmarks/regions/folio.html) · [首屏](../benchmarks/regions/folio/viewport.png) · [长图](../benchmarks/regions/folio/original.png) · [11 个样本](../benchmarks/regions/folio/web_tokens.json) | 左栏 108px 标题和 20px 正文对齐，760px 与 400px 两栏相隔 40px。浅底上砖红按钮只用 16px 字号，32px 圆角，无可见边框和阴影。短正文旁的留白让入口突出。 | 用短导语承接两行大题，让唯一的暖色入口靠左对齐。 |
| [Field Stations](../benchmarks/regions/grid.html) · [首屏](../benchmarks/regions/grid/viewport.png) · [长图](../benchmarks/regions/grid/original.png) · [40 个样本](../benchmarks/regions/grid/web_tokens.json) | 第七张卡左上角为 (96, 1008)，首屏不可见。三列等宽，间距 24px。局部内边距 32px，圆角 16px，四边 1px 实线，黑影下移 8px、模糊 24px、透明度 0.2。亮色 52px 数值比灰色 16px 说明更醒目，绿色趋势图重复出现。 | 数值保持同一基线，辅助图形用一种强调色，以便横向比较。 |
| [生成图](../benchmarks/regions/mountains-3.png) · [CompVis 发布的草图、命令和输出](https://github.com/CompVis/stable-diffusion#image-modification-with-stable-diffusion) | 中部蓝色河道收窄，近岸有斑驳亮暗，远山对比减弱，支持空气透视判断。粗糙地表是视觉推测，无法确认贴图。作者给出的提示词为 `A fantasy landscape, trending on artstation`，同时使用了草图。 | 让冷色水带向远处收窄，保留近岸颗粒，让远山融入蓝紫雾气。 |
| [代码绘图及源文件](../benchmarks/regions/orbit.svg) | 右侧暖球有硬高光、柔和暗面和分离的软影，左侧深色留白。可核实径向渐变与椭圆，釉面和左上受光属于观感。原作者提示词未知。 | 让暖色主体悬浮在右侧，左侧留给文案。 |

### 样式与字体的证据边界

- `paths.viewport` 是独立首屏，`paths.original` 是长图或浏览器采集的裁片。旧卡只有封面时仍可查看。长图上限 4800 CSS px，检查 `capture.truncated` 和 `document_height`，截图回退时可能只得到首屏。静态截图无法确认悬停、点击、滚动或动画效果。
- `paths.webTokens` 的颜色和字体汇总只覆盖抓样脚本选择的前 450 个匹配节点，不能当成某个组件的样式。局部 `style_samples` 记录元素矩形和计算样式，详情页列出中心点落在选区内的样本。父容器和子元素可重叠。需结合选择器和截图核实可见性。窗口缩放可能让边框宽度出现小数。
- 仅看标题字形可以判断衬线类别。Folio 首个 h1 的 CSS 候选是 Georgia、serif，浏览器本次记录到 Georgia。气象页首个 p 的首选声明是虚构的 Missing Station Font，本次实际使用 Noto Sans SC。只对相应节点和设备成立。没有 `rendered_fonts` 时实际字族未知，详见[字体证据](visual_terms.md)。

## 读写与回跳

```sh
vbrew get <id> --json
vbrew regions <id> --json
vbrew regions <id> --original-hash <original_hash> --file lessons.json --json
vbrew search --q "Visual Hierarchy" --json
```

以原件左上为原点，将 x、y、宽、高分别除以对应方向的全图尺寸，再乘 10000 取整。比如第七张气象卡的 `rect` 为 `{"x":667,"y":6702,"width":2778,"height":2660}`。样式样本用 CSS 像素，换算时使用 `capture.width` 与 `capture.height`。

提交 UTF-8 数组。字段见[案例数据](../benchmarks/regions/lessons.mjs)与 [Skill](../skills/visualbrew/SKILL.md)。词表外手法使用 `term_id: null` 和描述性名称 `technique.zh`。讲解追加到卡片目录的 `regions.json`，原始卡片、配方和提示词保持不变。换图后旧笔记可读，旧哈希不能用于写回新图。重新提交会追加讲解，请先核对已有条目。

搜索的 `region_matches` 给出条目 ID 与矩形，可按 ID 读取完整讲解。词典按卡片、区域和术语去重，模型讲解先列为待核实。搜索「视觉层级」「大标题小正文」或 `Visual Hierarchy` 均可回到两张网页的不同区域。可在词典确认、更正或驳回关联。

在仓库根目录执行 `npm run build` 和 `npm run test:regions`。测试使用本地 HTTP 服务，输出临时库路径。这个库保留原件、独立首屏、样式、四个案例和桌面截图，不改动日常使用的素材库。

## 同一任务的两份示例

任务是以 [Orbit](../benchmarks/regions/orbit.svg) 为参考，给月相日历制作 960 × 640 无字封面。两张 SVG 都由本次会话的 GPT-6 编写。B 追加的示例意图是「保留右侧球体，左侧 40% 要纯色排字。改用冷蓝月面，不要装饰轨道」。这段意图由助手拟定。两稿共享上下文，只演示如何检查差异，不能据此估算用户节省的时间。

| A · [原件与任务](../benchmarks/regions/direct.svg) | B · [原件、任务与示例意图](../benchmarks/regions/intent.svg) |
| --- | --- |
| ![暖色月牙和星点背景](../benchmarks/regions/direct.svg) | ![纯色左栏和冷蓝月面](../benchmarks/regions/intent.svg) |
| 主体在右侧。左栏有星点、月面偏暖、有装饰轨道，偏差 3 项。 | 主体在右侧。左栏纯色、冷蓝月面、无装饰轨道，偏差 0 项。 |

两稿均为首稿，未请求修改。用 Sharp 缩放到 480 × 320，左侧 192 列中与左上角底色不同的像素分别为 91 和 0。其余三项按源文件的圆心位置、配色和轨道图形检查。

**真人对照尚未执行。** 复测时每个模型版本单独开一组，两臂使用独立会话、相同原件、任务、工具、尺寸和生成设置。预先锁定四项验收标准，A 只给原件与任务，B 加入用户自己的意图。记录组织说明与补充反馈的人工秒数，排除模型等待时间。盲评首稿和终稿偏差，每次提出调整并取得新版本计一次修改。每个模型单独报告以下字段，缺测留空。

| 模型及版本 | 任务 | 条件 | 人工解释秒数 | 首稿偏差及明细 | 修改次数 | 终稿偏差 | 成品路径 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| | 月相封面 | A | | | | | |
| | 月相封面 | B | | | | | |
