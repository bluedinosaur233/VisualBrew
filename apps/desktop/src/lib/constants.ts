import type {
  ColorFamily,
  MediaStepName,
  MediaStepStatus,
  VisualSource,
} from '../types/electron';

export const VISUAL_SOURCE_OPTIONS: Array<{
  id: Exclude<VisualSource, null>;
  label: string;
  shortLabel: string;
  description: string;
  badgeClass: string;
}> = [
  {
    id: 'diffusion',
    label: '扩散模型生图',
    shortLabel: '扩散生图',
    description: 'Midjourney / Flux / SD / Nano Banana 等生图参考',
    badgeClass:
      'bg-fuchsia-500/12 text-fuchsia-700 dark:text-fuchsia-300 border-fuchsia-500/25',
  },
  {
    id: 'code_art',
    label: '代码绘制 / 图表',
    shortLabel: '代码绘制',
    description: 'SVG / Canvas / D3 / Manim / Mermaid / Shader 代码出图',
    badgeClass:
      'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/25',
  },
  {
    id: 'design_ui',
    label: 'UI / 平面设计',
    shortLabel: 'UI 设计',
    description: 'Figma 界面、海报版式、动效设计稿',
    badgeClass:
      'bg-violet-500/12 text-violet-700 dark:text-violet-300 border-violet-500/25',
  },
  {
    id: 'photo_real',
    label: '实拍 / 影视参考',
    shortLabel: '实拍参考',
    description: '摄影构图、布光、色彩分镜截图',
    badgeClass:
      'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  },
];

export function getVisualSourceMeta(source: VisualSource | undefined) {
  if (!source) return null;
  return VISUAL_SOURCE_OPTIONS.find((item) => item.id === source) ?? null;
}

export const COLOR_PALETTE_DOTS: Array<{
  id: ColorFamily;
  label: string;
  swatch: string;
  ring: string;
}> = [
  { id: 'red', label: '红', swatch: '#EF4444', ring: 'ring-red-400' },
  { id: 'orange', label: '橙', swatch: '#F97316', ring: 'ring-orange-400' },
  { id: 'yellow', label: '黄', swatch: '#EAB308', ring: 'ring-yellow-400' },
  { id: 'green', label: '绿', swatch: '#22C55E', ring: 'ring-green-400' },
  { id: 'cyan', label: '青', swatch: '#06B6D4', ring: 'ring-cyan-400' },
  { id: 'blue', label: '蓝', swatch: '#3B82F6', ring: 'ring-blue-400' },
  { id: 'purple', label: '紫', swatch: '#8B5CF6', ring: 'ring-violet-400' },
  { id: 'black', label: '黑', swatch: '#18181B', ring: 'ring-zinc-400' },
  { id: 'white_gray', label: '白灰', swatch: '#D4D4D8', ring: 'ring-zinc-200' },
];

export const MEDIA_STEP_LABELS: Record<MediaStepName, string> = {
  original: '原件',
  web_capture: '网页抓样',
  cover: '封面提色',
  preview: '悬停预览',
  storyboard: '分镜拼图',
};

export const MEDIA_STATUS_STYLES: Record<MediaStepStatus, { label: string; className: string }> = {
  done: { label: '完成', className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' },
  pending: { label: '排队中', className: 'bg-sky-500/12 text-sky-700 dark:text-sky-300 border-sky-500/30' },
  pending_desktop: { label: '待补抓', className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/30' },
  running: { label: '处理中', className: 'bg-violet-500/15 text-violet-700 dark:text-violet-200 border-violet-500/35' },
  failed: { label: '失败', className: 'bg-rose-500/12 text-rose-700 dark:text-rose-300 border-rose-500/30' },
  skipped: { label: '跳过', className: 'bg-zinc-200/70 dark:bg-zinc-800/70 text-zinc-500 border-zinc-300 dark:border-zinc-700/40' },
};

// Use local playback time for exports. Rounding to seconds can collapse short ranges.
export function formatPlaybackTime(seconds: number): string {
  // Compensate for floating point error at exact milliseconds (e.g. 1.001).
  const ms = Math.floor(seconds * 1000 * (1 + Number.EPSILON));
  const minutes = String(Math.floor(ms / 60000)).padStart(2, '0');
  const whole = String(Math.floor(ms / 1000) % 60).padStart(2, '0');
  const fraction = ms % 1000 ? '.' + String(ms % 1000).padStart(3, '0') : '';
  return `${minutes}:${whole}${fraction}`;
}

export function parseRangeSeconds(raw: string): number | null {
  const match = raw.trim().match(/^(\d{1,5}):([0-5]\d(?:\.\d{1,3})?)$/);
  if (!match) return null;
  return (Number(match[1]) * 60000 + Math.round(Number(match[2]) * 1000)) / 1000;
}

export function formatDuration(sec: number | null | undefined): string {
  if (!sec || !Number.isFinite(sec)) return '';
  const total = Math.max(0, Math.round(sec));
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function extractDomain(url: string | null | undefined): string {
  if (!url) return '';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const termGuidance = '先查 `vbrew terms --json`，区分通行术语和描述性说法，尊重 `concept_reviews` 中的修正与驳回。仅见界面缩小、周围卡片出现且没有透视变化证据时，只描述后拉观感。';
const fontGuidance = '截图只按字形讨论类别，候选字体要有依据。CSS 声明只给候选顺序，实际渲染须有对应元素的 `rendered_fonts` 等证据。';

export function buildInboxAgentPrompt(): string {
  return [
    '请使用 VisualBrew（`vbrew inbox --json`）轻整理收件箱里的视觉参考。',
    termGuidance,
    '逐卡只补：标题、白话记忆词、少量标签、可核实的位置（`--timestamps-file` 配 `--append-timestamps` 追加，不覆盖已有时间戳）和少量候选概念（`--concepts`，没把握的保持“候选”）。',
    '不要写风格配方，不设固定字数、镜头数量、零死帧或渲染工具要求。',
    '已有配方、原作者提示词、时间戳和我的备注原样保留。',
    '按你实际能读的媒体选择输入；`paths.preview` 只有开头最多 12 秒且静音，不能代表整段音画。',
    '逐卡计时并传 `--elapsed-ms`（15–30 秒是观察目标，不是硬性上限），媒体处理耗时另看 `media_job.steps.*.duration_ms`。',
    '用 `vbrew enrich` 带 `--expected-recipe-hash` 安全写回。',
  ].join(' ');
}

export function buildReorganizeCardPrompt(cardId: string, title: string): string {
  return `请轻整理我 VisualBrew 库里的这张参考卡（ID: \`${cardId}\`，标题：「${title}」）。先执行 \`vbrew get ${cardId} --json\` 读取最新信息和 \`recipe_hash\`。${termGuidance}只补标题、白话记忆词、少量标签、可核实的位置（\`--timestamps-file\` 配 \`--append-timestamps\` 追加，绝不覆盖已有时间戳）和少量候选概念（\`--concepts\`）；不要写风格配方，不设固定字数、镜头数量、零死帧或渲染工具要求。已有配方、原作者提示词、时间戳和我的备注原样保留。记录这张卡的耗时并传 \`--elapsed-ms\`，最后用 \`vbrew enrich ${cardId} --expected-recipe-hash <hash> ... --json\` 写回。`;
}

export function regionPrompt(id: string, title: string, type: string, rect?: import('@visualbrew/core').RegionRect) {
  const cmd = 'vbrew regions ' + id;
  return [
    '请按区域拆解 VisualBrew《' + title + '》。先执行 vbrew get ' + id + ' --json 和 ' + cmd + ' --json。',
    '查看 paths.original，尊重 user_note 和已有 review。缺原件就停止，保留 card.md、原提示词和配方。',
    rect ? '只讲这个区域，沿用 rect ' + JSON.stringify(rect) : '选择能解释设计意图的具体区域。',
    type === 'web'
      ? '对照 paths.viewport 首屏、原件长图和 paths.webTokens。区分全局统计和 style_samples 局部计算样式，注明元素、抓样范围和截断。讲层级、留白、栅格与配色，核对字号、圆角、四边和阴影。静态图无法验证交互。'
      : '结合构图、材质观感、光影线索和用途，区分可见事实与模型推测。source_prompt 只作原作者记录，不反推原词。',
    fontGuidance + '无证据写未知。' + termGuidance,
    '写 UTF-8 JSON 数组，每项含 name 和 rect（x、y、width、height 均为原件左上起算的整数万分比，右下不越 10000）。',
    'term_id 用 vbrew terms 中的 ID，未收录用 null 和 technique.zh。分别填 observation 事实、evidence 取样、basis 判断依据、uncertainty 局限、effect 效果、suitable 和 unsuitable 场景、description 可编辑的创作指令、可选 suggestion 实现建议。',
    '用读取时的 original_hash 执行 ' + cmd + ' --original-hash <hash> --file <文件路径> --json，核对返回的 entries。',
  ].join('\n');
}

export function buildBreakdownAgentPrompt(
  cardId: string,
  title: string,
  cardType: 'video' | 'web' | 'image' | 'prompt',
  range?: string | null,
  segmentId?: string
): string {
  if (cardType === 'web' || cardType === 'image') return regionPrompt(cardId, title, cardType);
  const trimmedRange = range?.trim() ?? '';
  const scope = trimmedRange
    ? `范围：\`${trimmedRange}\`（本地原件时间）`
    : '范围：整条';
  const read = cardType !== 'video'
    ? '查看原图或截图，有网页抓样时读取 `paths.webTokens`。' + fontGuidance
    : trimmedRange
      ? `能读视频就执行 \`vbrew clip ${cardId} --range "${trimmedRange}" --json\`，查看返回的 \`outputPath\` 和 \`hasAudio\`。只能读图就执行 \`vbrew frames ${cardId} --range "${trimmedRange}" --fps 4 --json\` 看局部抽帧。片段卡直接使用本地时间。`
      : '能读视频就直接看 `paths.original`；只能读图就看 `paths.storyboard`，必要时对关键处执行 `vbrew frames`。';
  const previewNote =
    cardType === 'video'
      ? '`paths.preview` 只有开头最多 12 秒且静音，不能代表整段音画。'
      : '';
  const selection = segmentId ? ' --segment ' + segmentId : trimmedRange ? ' --range "' + trimmedRange + '"' : '';
  const command = 'vbrew breakdown ' + cardId;
  const start = cardType === 'video'
    ? `执行 \`${command} --start${selection} --json\`，核对 latest.range 和所选范围，若标记已变或缺素材请告知并停止。尊重已有 entries[].review 纠错。\n`
    : '';
  const submit = cardType === 'video' ? [
    '将讲解保存成 UTF-8 JSON 数组，区间用本地原件的绝对毫秒，切勿从选区起点重新计时。每项字段如下。',
    'start_ms、end_ms、observation（白话变化）、term_id（词表 ID 或 null）、evidence（实际取样和音轨限制）、basis（判断依据）、uncertainty（不确定之处）、effect（效果）、suitable（适用）、unsuitable（不适用）、description（创作描述），可选 suggestion（实现建议）。',
    `用 latest.id 替换 <run>，执行 \`${command} --run <run> --file <文件路径> --json\` 写回并核对 ready。无法分析时执行 \`${command} --run <run> --error "原因" --json\`。不要改 card.md。`,
  ].join('\n') : '拆解结果先发在对话里。';
  return `请对我在 VisualBrew 库里的这张参考卡（ID: \`${cardId}\`，标题：「${title}」）做一次按需专业拆解，${scope}。先执行 \`vbrew get ${cardId} --json\` 读取原件路径、我的备注、已有时间戳和 \`recipe_hash\`。\n${start}${read}${previewNote}${termGuidance}逐条标明位置、实际看过的素材和缺失证据。用白话写画面事实，再写专业判断、线索与其他可能。有依据才列术语 ID、中英文名及出处。说明表达效果、适用与不适用场景，另列可选实现建议，附一句可编辑的创作描述。不要编造术语、插件、参数或字体型号。保留 \`vibe_recipe\`、原作者提示词、我的备注和已有时间戳。\n${submit}`;
}

export function buildReferenceAgentPrompt(
  cardId: string,
  title: string,
  cardType?: 'video' | 'web' | 'image' | 'prompt'
): string {
  const readOriginal =
    cardType === 'video'
      ? `能读视频和音频就直接看 \`paths.original\`，片段卡已经裁好，无需再加偏移。只能读图就看 \`paths.storyboard\`，用 \`vbrew frames ${cardId} --range ... --fps 4 --json\` 回看局部动作，用 \`vbrew frames ${cardId} --at ... --json\` 查看原尺寸细节。`
      : cardType === 'web'
        ? '看 `paths.original` 长图、`paths.viewport` 首屏和 `paths.webTokens` 的局部样式，静态图不能确认交互。按需整理为项目 DESIGN.md。' + fontGuidance
        : '看 `paths.original`（或 `paths.cover`）。';
  const previewNote =
    cardType === 'video'
      ? '`paths.preview` 只有开头最多 12 秒且静音，不能代表整段音画。'
      : '';
  return `请参考我 VisualBrew 库里的这张参考卡（ID: \`${cardId}\`，标题：「${title}」）。先执行 \`vbrew get ${cardId} --json\`。优先直接用原件：${readOriginal}${previewNote}再读我的备注（个人取舍）和已测数据（\`dominant_colors\`、\`duration_sec\`、已有时间戳）。以当前项目自身的叙事和内容为主，只借鉴你确认看到的画面；原片自己的业务内容不是模板。读不到素材时说明缺口，不要凭空补细节。`;
}
