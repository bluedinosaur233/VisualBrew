# 收藏和找回视频片段

在视频详情中，把播放器移到想收藏的画面，点「从当前标记起点」。播放或拖动到结束位置，点「当前作终点」。时间框也可以直接填 `00:16.125`。点「预览」检查区间，按需填写备注、想借鉴什么、避免什么和标签，再点「保存片段」。

每段可单独播放、循环、编辑、删除或复制给 Agent。点「退出循环」会从当前位置继续播放。标记立即保存，整卡备注仍用顶部按钮保存。收藏无需分析，也不生成视频副本。

## 按备注检索

例如同一张卡保存了「轨道收拢」和「空间拉远」。在桌面搜索框输入「拉远」，点击卡片里的命中区间即可播放第二段。CLI 也支持备注、借鉴、避免和标签。

```sh
vbrew search --q "拉远" --json
vbrew get <card-id> --segment <segment-id> --json
vbrew frames <card-id> --segment <segment-id> --fps 4 --json
vbrew clip <card-id> --segment <segment-id> --json
```

搜索仍按父卡分页。`items[].id` 是卡片 ID，`items[].segment_matches` 列出命中的时间和说明。旧时间笔记保留原文，命中时 `id` 为 `null`，单点的 `end_ms` 也为 `null`。旧笔记可用 `frames --at` 或 `frames --range` 取样。

## 稳定引用和时间基准

- 用户标记保存在 `card.md` 的独立「收藏片段」区块里。`card.segments` 和 Agent 轻整理追加的 `timestamps` 分开保存。`vbrew reindex` 可从 Markdown 重建索引。
- 其他案例保存 `card_id` 和片段 `id`。播放或取样前调用 `core.resolveSegment(cardId, segmentId)` 或上面的 `get` 命令，读取当前 `original` 和 `segment`。同一 ID 跟随备注和时间修改。原件缺失时 `original` 为 `null`。标记已删除时返回 `SEGMENT_NOT_FOUND`，调用方应保留案例并提示引用失效。
- `[start_ms, end_ms)` 使用本地原件的毫秒时间。导入视频源的 `01:00–01:20` 后，标记本地 `00:03–00:06`，`range` 为 `00:03-00:06`，`source_range` 为 `01:03-01:06`。播放、循环和导出都用本地时间。
- `core.changeSegment` 在卡片锁内只修改一条标记。编辑和删除传入打开编辑器时的 `expected` 原标记。并发更改同一标记会返回 `CONFLICT`，其他标记和整卡字段可独立修改。
