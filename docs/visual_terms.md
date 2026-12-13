# 从画面判断视觉术语

先说清楚在哪儿看到了什么，再判断能用哪个词。写实现建议时，把「可以这样做」和原作中能核实的操作分开。只有分镜时，标明实际看到的帧和缺失的原片、音轨或中间过程。完全看不到画面时，只能转述已有记录并注明来源。

## 同样缩小一半，能确定镜头往后移了吗？

![上排展示界面缩小后出现四张卡片。下排三组变化中橙色块都缩小一半，青色块的变化各不相同。](visual-terms.svg)

这组[示意帧](visual-terms.svg)可独立复查。A1 和 A2 模拟只看到起止分镜的情况。B1、B2、B3 都从 B0 出发，假设橙色块在近处，青色块在远处。表中宽度用 SVG 坐标表示。

| 位置与证据范围 | 可核对的画面事实 | 判断、依据与限制 | 可选实现建议 |
| --- | --- | --- | --- |
| A1 → A2，仅两帧 | 中间界面宽度从 360 变为 180，左右各出现两张卡片 | **后拉观感**（Pull-back impression，描述性说法）。缺少能连续追踪的前后景，无法确定透视变化、焦距或卡片的出现顺序 | 让主界面缩小，给两侧内容留出位置 |
| B0 → B1，静止参照物 | 橙块从 120 缩到 60，青块从 60 缩到 40。宽度比从 2 变为 1.5 | 符合**镜头后拉**（Dolly Out）的透视线索。近物缩小得更快，独立缩放两个图层也能模拟 | 在透视相机中固定焦距，近远物距按 1 和 2 布置，相机后移 1 个单位 |
| B0 → B2，只看画面 | 两块都缩小一半，宽度比仍为 2 | 只能说有后拉观感。**变焦拉远**（Zoom Out）与整体平面缩放都能解释。若另有机位固定、焦距减半的记录，才有变焦依据 | 可整体缩小画布，或在固定机位下缩短焦距 |
| B0 → B3，可查 SVG 变换 | 青块不动。橙块缩小一半，中心向右移 30 | **分层缩放**（Layered scaling，描述性说法）。可在 B3 的 `#near` 和 `#far` 引用中核对各自的变换。只看成片无法确认图层结构 | 保留背景，单独调整前景大小和位置 |

**反例**　B1 的近远变化符合后拉的投影规律，但查看 SVG 会发现它也由两个缩放变换画成。不能把这种观感当成摄影机、插件或参数的使用记录。A 组也不能标上三个候选来代替判断。可对照耶鲁的[移动镜头](https://filmanalysis.yale.edu/cinematography/#trackingshot)与[变焦镜头](https://filmanalysis.yale.edu/cinematography/#zoomshot)。

## 字体要分几步看？

![测试页的标题 Brew Visual References 和正文](font-evidence.png)

截图来自[本地测试页](../tests/e2e-acceptance.mjs)，抓样时间为 2026-12-13 23:06:14（新加坡时间）。先遮住下面的记录，观察标题中字母 B、V、R 的笔画端点。

| 位置与证据范围 | 可核对的事实 | 判断、依据与限制 | 可选实现建议 |
| --- | --- | --- | --- |
| 标题，仅截图 | 多个主笔画末端没有明显突出的短横 | 支持**无衬线体**（Sans-serif）这一类别。没有区分具体字族的证据，候选型号留空 | 选无衬线体比较字宽和字重 |
| 首个 `h1`，再看 CSS | `font-family` 的顺序为 `"Space Grotesk", Inter, sans-serif` | 前两个字族是声明中的候选。声明顺序、下载成功或外观相似都不能证明实际使用 | 在目标设备检查缺字和回退 |
| 首个 `p`，CSS 与浏览器字形记录 | 首选声明为虚构的测试名 `VB Missing Fixture 20`。本次 Chromium 报告段落及标题实际使用的字族均为 `Noto Sans SC` | 可确认本机本次采样发生回退。其他系统、字符和元素可能不同 | 为目标语言保留合适的回退字族 |
| 首个 `code`，空元素 | 计算样式为 `monospace`，没有已用字形记录 | 实际渲染字体未知。不能据此写成「系统默认字体」 | 放入示例字符后再查 |

新网页抓样在 `web_tokens.json` 中记录首个 `h1`、`p`、`code` 的 `font_samples`。每条的 `font_family` 是计算样式中的候选顺序，`rendered_fonts` 只收录 [Chromium 报告](https://chromedevtools.github.io/devtools-protocol/tot/CSS/#method-getPlatformFontsForNode)使用过字形的字族。没有结果时为 `null` 或缺少采样。旧字段 `fonts` 只汇总部分 CSS 首选项。详见 [CSS Fonts 字体匹配规则](https://www.w3.org/TR/css-fonts-4/#font-matching-algorithm)。

## 查词、检索和纠错

```sh
vbrew terms --json
vbrew terms "Dolly Out" --json
vbrew terms "界面缩小、周围卡片出现" --json
vbrew search --q "camera.dolly-out" --json
```

[共享词表](../packages/core/src/visual-terms.ts)用稳定 ID 关联中英文名和别名。`standard` 为通行术语，附定义出处。`descriptive` 为描述性说法。`compare` 只供比较。查询完整名称、别名或 ID 时，卡片的 `concept_match` 给出匹配的候选及 ID。笔记、标题等普通文本仍可独立命中。新造词只在本地作为自由文本候选，进入公共词表需要单独审校。

桌面端编辑「候选概念」即可纠错。CLI 先读卡，再提交**完整的剩余候选列表**。例如，卡上只有误标的「镜头后拉」时，可以执行以下操作。

```sh
vbrew get <id> --json
vbrew update <id> --concepts "后拉观感" --expected-revision <revision> --json
```

手动新增的表述记为 `kept`，删除的记为 `rejected`，重新添加可撤销驳回。两者都只作用于当前卡片，保留候选不代表已证实制作手法。`card.md` 的 `concept_reviews` 保存原话与已知 ID。再次 `enrich` 和 `reindex` 会应用这些决定。收到 `CONFLICT` 时重读卡片，合并其他编辑再提交。

运行 `npm test` 可复查词表、检索和纠错。运行 `npm run build` 后执行 `npm run test:e2e` 可复查真实截图、CSS 候选顺序、字体回退和空元素。测试按浏览器实际返回值检查，允许机器之间的字族不同。
