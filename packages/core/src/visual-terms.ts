import type { CardFrontmatter, ConceptReview } from './types.js';

/** Curated vocabulary. IDs are persistent, even when display names change. */
export interface VisualTerm {
  id: string;
  category: 'camera' | 'transition' | 'effect' | 'style' | 'type';
  kind: 'standard' | 'descriptive';
  zh: string;
  en: string;
  aliases: readonly string[];
  explanation: string;
  cues: string;
  compare: readonly string[];
  source?: string;
}

const cssFonts = 'https://www.w3.org/TR/css-fonts-4/#generic-font-families';

export const VISUAL_TERMS: readonly VisualTerm[] = [
  {
    id: 'camera.pull-back-look', category: 'camera', kind: 'descriptive',
    zh: '后拉观感', en: 'Pull-back impression',
    aliases: ['像是镜头拉远', '镜头拉远', '界面缩小、周围卡片出现', '界面缩小、周围出现更多卡片'],
    explanation: '原本占满画面的主体变小，露出周围的内容。',
    cues: '只看到大小和可见范围变化时用这个说法。单凭这些无法判断机位、焦距或图层怎样变化。',
    compare: ['camera.dolly-out', 'camera.zoom-out', 'effect.layered-scaling'],
  },
  {
    id: 'camera.dolly-out', category: 'camera', kind: 'standard',
    zh: '镜头后拉', en: 'Dolly Out', aliases: ['机位后移', '向后移镜', 'Dolly Back', 'Dolly-out'],
    explanation: '摄影机或虚拟相机向后移动，离主体越来越远。',
    cues: '找静止的前后景参照物。近物比远物缩小得更快，透视关系改变。合成也能模拟这种线索。',
    compare: ['camera.zoom-out', 'effect.layered-scaling', 'camera.pull-back-look'],
    source: 'https://filmanalysis.yale.edu/cinematography/#trackingshot',
  },
  {
    id: 'camera.zoom-out', category: 'camera', kind: 'standard',
    zh: '变焦拉远', en: 'Zoom Out', aliases: ['变焦拉广', '缩短焦距', 'Zooming Out', 'Zoom-out'],
    explanation: '缩短焦距让视角变宽。单独做变焦时，机位保持不动。',
    cues: '前后景同比缩小，透视关系保持。平面缩放也有相同表现，确认变焦需要焦距记录等额外证据。',
    compare: ['camera.dolly-out', 'effect.layered-scaling', 'camera.pull-back-look'],
    source: 'https://filmanalysis.yale.edu/cinematography/#zoomshot',
  },
  {
    id: 'effect.layered-scaling', category: 'effect', kind: 'descriptive',
    zh: '分层缩放', en: 'Layered scaling', aliases: ['图层分别缩放', '各层独立缩放'],
    explanation: '不同元素各自变大或变小，可以模拟远近变化。',
    cues: '比较各卡片起动的时刻、中心和比例。独立变化支持这种解释，具体图层操作要查工程。',
    compare: ['camera.dolly-out', 'camera.zoom-out', 'camera.pull-back-look'],
  },
  {
    id: 'transition.graphic-match', category: 'transition', kind: 'standard',
    zh: '图形匹配剪辑', en: 'Graphic Match', aliases: ['图形匹配', '形状匹配剪辑', 'Graphic Match Cut'],
    explanation: '切到另一画面时，用相似的轮廓或构图接住观众的视线。',
    cues: '对照切点前后相邻帧，主体已经替换，形状和位置仍能对上。连续变形本身不能证明发生了剪切。',
    compare: ['transition.dissolve'],
    source: 'https://filmanalysis.yale.edu/editing/#graphicmatch',
  },
  {
    id: 'transition.dissolve', category: 'transition', kind: 'standard',
    zh: '叠化', en: 'Dissolve', aliases: ['交叉溶解', 'Cross Dissolve', '两幅画面交叠淡入淡出'],
    explanation: '前一画面逐渐消失，后一画面同时逐渐显现。',
    cues: '中间帧能同时看到两幅画面，清晰程度此消彼长。先黑屏再出现下一幕缺少这种重叠。',
    compare: ['transition.graphic-match'],
    source: 'https://filmanalysis.yale.edu/editing/#dissolve',
  },
  {
    id: 'effect.motion-blur', category: 'effect', kind: 'standard',
    zh: '运动模糊', en: 'Motion Blur', aliases: ['动态模糊', '沿运动方向拖影'],
    explanation: '物体或相机运动时，轮廓沿运动方向被拉开。',
    cues: '比较运动帧和停稳帧，检查模糊方向与位移是否一致。均匀失焦和重复残影也可能让轮廓变虚。',
    compare: ['effect.afterimages'],
    source: 'https://en.wikipedia.org/wiki/Motion_blur',
  },
  {
    id: 'effect.afterimages', category: 'effect', kind: 'descriptive',
    zh: '多重残影', en: 'Repeated silhouettes', aliases: ['多重拖影', '一串重叠的轮廓'],
    explanation: '一个运动物体身后还留着几份相似的轮廓。',
    cues: '在同一帧找能分别辨认的边缘。连续的方向性模糊往往看不出一份份完整外形。',
    compare: ['effect.motion-blur'],
  },
  {
    id: 'style.halftone', category: 'style', kind: 'standard',
    zh: '半调网点', en: 'Halftone', aliases: ['半色调', '网点表现明暗'],
    explanation: '用小点的大小或疏密表现明暗，远看像连续的色阶。',
    cues: '放大看点阵是否随明暗有规律地变化。均匀装饰圆点或压缩噪声不足以支持判断。',
    compare: ['style.dot-grid'],
    source: 'https://en.wikipedia.org/wiki/Halftone',
  },
  {
    id: 'style.dot-grid', category: 'style', kind: 'descriptive',
    zh: '点阵背景', en: 'Dot grid background', aliases: ['圆点网格', '等距点阵背景'],
    explanation: '一排排小点作为底纹，给界面提供对齐和空间参照。',
    cues: '看空白处和图形附近的点距与大小是否基本一致。检查点阵是否承担了明暗塑形。',
    compare: ['style.halftone'],
  },
  {
    id: 'type.sans-serif', category: 'type', kind: 'standard',
    zh: '无衬线体', en: 'Sans-serif', aliases: ['无衬线', 'Sans Serif', '笔画末端没有衬线'],
    explanation: '笔画末端通常没有额外伸出的小脚。',
    cues: '放大多个清晰字母的端点，例如 H 和 I。低分辨率会抹掉细节，类别无法确定具体字族。',
    compare: ['type.serif'], source: cssFonts,
  },
  {
    id: 'type.serif', category: 'type', kind: 'standard',
    zh: '衬线体', en: 'Serif', aliases: ['有衬线体', '笔画末端有小脚'],
    explanation: '主要笔画的末端常有额外短线或楔形收笔。',
    cues: '对照多个字母竖笔上下端的短横，排除描边和像素毛刺。不能凭单个字形认定字体型号。',
    compare: ['type.sans-serif'], source: cssFonts,
  },
];

function normalizeName(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
}

const byName = new Map<string, VisualTerm>();
for (const term of VISUAL_TERMS) {
  for (const name of [term.id, term.zh, term.en, ...term.aliases]) {
    byName.set(normalizeName(name), term);
  }
}

/** Only explicit names are equivalent. Never expand through comparison links. */
export function resolveVisualTerm(name: string): VisualTerm | undefined {
  return byName.get(normalizeName(name));
}

function conceptKey(label: string): string {
  return resolveVisualTerm(label)?.id ?? normalizeName(label);
}

export function parseConceptReviews(value: unknown): ConceptReview[] {
  if (!Array.isArray(value)) return [];
  return value.filter((r) =>
    r && typeof r.label === 'string' && r.label.trim() &&
    (r.id === null || typeof r.id === 'string') &&
    (r.decision === 'kept' || r.decision === 'rejected')
  );
}

/** A new model pass can replace its suggestions, never the user's decisions. */
export function applyConceptReviews(labels: string[], reviews: ConceptReview[]): string[] {
  const decisions = new Map(reviews.map(r => [r.id ?? conceptKey(r.label), r]));
  const active = new Map<string, string>();
  for (const raw of labels) {
    const label = raw.trim();
    const id = conceptKey(label);
    const review = decisions.get(id);
    if (label && review?.decision !== 'rejected' && !active.has(id)) {
      active.set(id, review?.label ?? label);
    }
  }
  for (const [id, review] of decisions) {
    if (review.decision === 'kept') active.set(id, review.label);
  }
  return [...active.values()];
}

/** Only additions, renames and removals in a user edit count as decisions. */
export function editConcepts(fm: CardFrontmatter, labels: string[]) {
  const candidates = applyConceptReviews(labels, []);
  const reviews = new Map(fm.concept_reviews.map(r => [r.id ?? conceptKey(r.label), r]));
  const record = (label: string, decision: ConceptReview['decision']) => {
    reviews.set(conceptKey(label), { id: resolveVisualTerm(label)?.id ?? null, label, decision });
  };
  const remaining = new Set(candidates.map(conceptKey));
  for (const label of fm.candidate_concepts) {
    if (!remaining.has(conceptKey(label))) record(label, 'rejected');
  }
  for (const label of candidates) {
    if (!fm.candidate_concepts.includes(label)) record(label, 'kept');
  }
  return { candidate_concepts: candidates, concept_reviews: [...reviews.values()] };
}
