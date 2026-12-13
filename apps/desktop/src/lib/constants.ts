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

export function buildInboxAgentPrompt(): string {
  return [
    '请使用 VisualBrew（`vbrew inbox --json`）轻整理收件箱里的视觉参考。',
    '逐卡只补：标题、白话记忆词、少量标签、可核实的位置（`--timestamps-file` 配 `--append-timestamps` 追加，不覆盖已有时间戳）和少量候选概念（`--concepts`，没把握的保持“候选”）。',
    '不要写风格配方，不设固定字数、镜头数量、零死帧或渲染工具要求。',
    '已有配方、原作者提示词、时间戳和我的备注原样保留。',
    '按你实际能读的媒体选择输入；`paths.preview` 只有开头最多 12 秒且静音，不能代表整段音画。',
    '逐卡计时并传 `--elapsed-ms`（15–30 秒是观察目标，不是硬性上限），媒体处理耗时另看 `media_job.steps.*.duration_ms`。',
    '用 `vbrew enrich` 带 `--expected-recipe-hash` 安全写回。',
  ].join(' ');
}

export function buildReorganizeCardPrompt(cardId: string, title: string): string {
  return `请轻整理我 VisualBrew 库里的这张参考卡（ID: \`${cardId}\`，标题：「${title}」）。先执行 \`vbrew get ${cardId} --json\` 读取最新信息和 \`recipe_hash\`。只补标题、白话记忆词、少量标签、可核实的位置（\`--timestamps-file\` 配 \`--append-timestamps\` 追加，绝不覆盖已有时间戳）和少量候选概念（\`--concepts\`）；不要写风格配方，不设固定字数、镜头数量、零死帧或渲染工具要求。已有配方、原作者提示词、时间戳和我的备注原样保留。记录这张卡的耗时并传 \`--elapsed-ms\`，最后用 \`vbrew enrich ${cardId} --expected-recipe-hash <hash> ... --json\` 写回。`;
}

export function buildBreakdownAgentPrompt(
  cardId: string,
  title: string,
  cardType: 'video' | 'web' | 'image' | 'prompt',
  range?: string | null
): string {
  const trimmedRange = range?.trim() ?? '';
  const scope = trimmedRange
    ? `范围：\`${trimmedRange}\`（本地原件时间）`
    : '范围：整条';
  const read =
    trimmedRange && cardType === 'video'
      ? `能读视频就只看 \`paths.original\` 的这一段；只能读图就执行 \`vbrew frames ${cardId} --range "${trimmedRange}" --fps 4 --json\` 看局部抽帧。`
      : '能读视频就直接看 `paths.original`；只能读图就看 `paths.storyboard`，必要时对关键处执行 `vbrew frames`。';
  const previewNote =
    cardType === 'video'
      ? '`paths.preview` 只有开头最多 12 秒且静音，不能代表整段音画。'
      : '';
  return `请对我在 VisualBrew 库里的这张参考卡（ID: \`${cardId}\`，标题：「${title}」）做一次按需专业拆解，${scope}。先执行 \`vbrew get ${cardId} --json\` 读取原件路径、我的备注、已有时间戳和 \`recipe_hash\`。${read}${previewNote}逐条输出：先用白话描述看得见的变化，再给中英文名称、判断依据、表达效果、适用与不适用场景，最后附一句可编辑的创作描述。区分画面事实、专业判断和实现建议；没有依据的地方直接说不确定，不要编造术语、插件或参数。不要覆盖 \`vibe_recipe\`、原作者提示词、我的备注和已有时间戳；拆解结果先发在对话里。`;
}

export function buildReferenceAgentPrompt(
  cardId: string,
  title: string,
  cardType?: 'video' | 'web' | 'image' | 'prompt'
): string {
  const readOriginal =
    cardType === 'video'
      ? `能读视频和音频就直接看 \`paths.original\`（片段卡看 \`clip_range\` 范围）；只能读图就看 \`paths.storyboard\`，并对要借鉴的区间执行 \`vbrew frames ${cardId} --range ... --fps 4\`。`
      : cardType === 'web'
        ? '看 `paths.original` 全页长图或 `paths.cover` 首屏，并读 `paths.webTokens` 里实测的色值与字体。'
        : '看 `paths.original`（或 `paths.cover`）。';
  const previewNote =
    cardType === 'video'
      ? '`paths.preview` 只有开头最多 12 秒且静音，不能代表整段音画。'
      : '';
  return `请参考我 VisualBrew 库里的这张参考卡（ID: \`${cardId}\`，标题：「${title}」）。先执行 \`vbrew get ${cardId} --json\`。优先直接用原件：${readOriginal}${previewNote}再读我的备注（个人取舍）和已测数据（\`dominant_colors\`、\`duration_sec\`、已有时间戳）。以当前项目自身的叙事和内容为主，只借鉴你确认看到的画面；原片自己的业务内容不是模板。读不到素材时说明缺口，不要凭空补细节。`;
}
