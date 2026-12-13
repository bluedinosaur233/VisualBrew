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

const termGuidance = '先查 `vbrew terms --json`，区分通行术语和描述性说法，尊重 `concept_reviews` 中的修正与驳回。仅见界面缩小、周围卡片出现且没有透视变化证据时，只描述后拉观感。';
const fontGuidance = '截图只按字形讨论类别，候选字体要有依据。CSS 声明只给候选顺序，实际渲染须有对应元素的 `rendered_fonts` 等证据。';
const evidenceGuidance = termGuidance + fontGuidance +
  '逐条标明位置、实际看过的素材和缺失证据。用白话写画面事实，再写专业判断、线索与其他可能。有依据才列术语 ID、中英文名及出处。另列可选实现建议，不要编造术语、插件、参数或字体型号。';

export function buildInboxAgentPrompt(): string {
  return '请使用 VisualBrew（`vbrew inbox --json`）帮我整理收件箱里的视觉参考。' + evidenceGuidance +
    '将有依据的候选概念通过 `--concepts` 写回，用 `vbrew enrich` 带 `--expected-recipe-hash` 安全更新。';
}

export function buildReorganizeCardPrompt(
  cardId: string,
  title: string,
  cardType: 'video' | 'web' | 'image' | 'prompt'
): string {
  if (cardType === 'video') {
    return `请重新整理我 VisualBrew 库里的这张视频参考卡（ID: \`${cardId}\`，标题：「${title}」）。先执行 \`vbrew get ${cardId} --json\` 读取最新信息和 \`recipe_hash\`。${evidenceGuidance}高效原则：若视频 ≤ 45 秒可直接单次观看 \`paths.original\`；若为长视频，请看 \`paths.storyboard\` + \`paths.preview\`（必要时只对 1–2 个高光转场跑 \`vbrew frames\`），严禁把整段长视频切成很多段耗时精读。请输出 900–1500 字高信噪比的可迁移「风格与动效语法配方」（明确区分：必须迁移的视觉/缓动/防死帧规范 vs 仅供启发的原片桥段示例，附 5–10 条核心 timestamps），最后用 \`vbrew enrich ${cardId} --expected-recipe-hash <hash> --recipe-file ... --json\` 无损写回。`;
  }
  return `请重新整理我 VisualBrew 库里的这张参考卡（ID: \`${cardId}\`，标题：「${title}」）。先执行 \`vbrew get ${cardId} --json\` 读取原图/网页 Tokens/备注与 \`recipe_hash\`，${evidenceGuidance}精炼输出标题、大白话记忆词、生成方式分类（\`--visual-source\`）、标签与高信噪比 AI 风格配方（DESIGN.md / 生图结构化配方），最后用 \`vbrew enrich ${cardId} --expected-recipe-hash <hash> --recipe-file ... --json\` 无损写回。`;
}

export function buildReferenceAgentPrompt(
  cardId: string,
  title: string,
  cardType?: 'video' | 'web' | 'image' | 'prompt'
): string {
  if (cardType === 'video') {
    return `请参考我 VisualBrew 库里的这张视频参考卡（ID: \`${cardId}\`，标题：「${title}」）。先执行 \`vbrew get ${cardId} --json\` 读取风格与动效语法配方、精确色值与视觉路径。片段卡已经裁好，无需再加偏移。用 \`vbrew clip ${cardId} --range ... --json\` 回看局部音画，用 \`vbrew frames ${cardId} --range ... --fps 4 --json\` 看连拍，用 \`vbrew frames ${cardId} --at ... --json\` 查看原尺寸细节。${termGuidance}重要原则：1) **以当前目标主题自身的叙事逻辑与核心内容为主**，只迁移参考片的视觉配色、光影材质、缓动物理与转场手法，**严禁把仅属于原片业务的特定桥段或无关组件生搬硬套**；2) 保持零死帧、真实微交互与声画卡点；3) 首版渲染后复核动效节奏并精修一轮。`;
  }
  return `请参考我 VisualBrew 库里的这张视觉卡片（ID: \`${cardId}\`，标题：「${title}」）。先执行 \`vbrew get ${cardId} --json\` 读取完整风格配方、色值、用户备注并查看原图/Tokens。${fontGuidance}以当前需求自身的逻辑为主，精准还原它的视觉气质与细节。`;
}
