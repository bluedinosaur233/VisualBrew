import { normalizeColorFamily } from './colors.js';
import type { RegionMatch } from './regions.js';
import type {
  CardSummary,
  ColorFamily,
  ConceptReview,
  SearchMatchReason,
  SearchOptions,
  SegmentMatch,
} from './types.js';
import {
  type VisualTerm,
  extractVisualTermsFromText,
  getKeptConceptIds,
  getRejectedConceptIds,
  resolveSegmentConcepts,
  resolveVisualTerm,
} from './visual-terms.js';

export interface SearchableCardRow {
  id: string;
  title: string;
  type: string;
  status: string;
  updated_at: string;
  source_url: string | null;
  color_families: ColorFamily[];
  tags: string[];
  mood: string[];
  candidate_concepts: string[];
  concept_reviews: ConceptReview[];
  user_note: string;
  plain_memory: string;
  source_prompt: string;
  vibe_recipe: string;
  timestamps_text: string;
  extra_body: string;
  positions: (SegmentMatch | RegionMatch)[];
}

export interface RankedSearchHit<T extends SearchableCardRow = SearchableCardRow> {
  row: T;
  score: number;
  conceptMatch?: CardSummary['concept_match'];
  matchReasons: SearchMatchReason[];
  segmentMatches: SegmentMatch[];
  regionMatches?: RegionMatch[];
}

const zhSegmenter = new Intl.Segmenter('zh-CN', { granularity: 'word' });

/**
 * Common 2-4 char visual/UI/motion/color Chinese compounds kept intact before ICU
 * segmentation so phrases like "拉远", "紫光", "黑底", "毛玻璃", "打勾" are not split
 * into isolated single characters.
 */
const DOMAIN_COMPOUNDS: readonly string[] = [
  '无衬线体', '有衬线体', '半调网点', '点阵背景', '圆点网格', '镜头后拉', '变焦拉远',
  '后拉观感', '分层缩放', '运动模糊', '多重残影', '图形匹配', '淡入淡出', '淡出淡入',
  '玻璃拟态', '磨砂玻璃', '半透明', '毛玻璃', '孔版印刷', '粗野主义', '瑞士网格',
  '产品发布', '数据看板', '命令面板', '技术文档', '滚动叙事', '设计系统', '工业设计',
  '弥散渐变', '液体金属', '液态金属', '打字机', '荧光绿', '鼠尾草', '三脚架', '无人机',
  '显示器', '小窗口', '对比表', '折线图', '微交互', '组件库', '预览框', '落地页',
  '发布片', '宣传片', '仪表盘', '架构图', '主视觉', '工作台', '动效字', '拉远',
  '拉近', '缩小', '缩成', '变小', '放大', '淡入', '淡出', '收拢', '聚拢', '聚合',
  '合拢', '展开', '弹出', '跳出', '回弹', '吸附', '磁吸', '拖拽', '拖动', '悬停',
  '划过', '滑过', '移过', '扫过', '滚动', '滚屏', '视差', '旋转', '翻转', '跳切',
  '硬切', '打勾', '勾选', '黑底', '白底', '灰底', '暗黑', '暗灰', '深蓝', '暗蓝',
  '浅色', '深色', '米白', '白灰', '浅灰', '紫光', '紫青', '青紫', '蓝紫', '紫橙',
  '红黑', '红黄', '蓝白', '黑白', '暖橙', '金黄', '金色', '翠绿', '酸绿', '银灰',
  '银色', '紫色', '青色', '绿色', '蓝色', '红色', '橙色', '黄色', '霓虹', '光晕',
  '微光', '辉光', '流光', '光斑', '高光', '焦散', '反光', '渐变', '极光', '流体',
  '粒子', '颗粒', '噪点', '胶片', '网点', '点阵', '圆点', '网格', '格子', '方格',
  '卡片', '窗口', '面板', '抽屉', '边框', '描边', '细线', '高亮', '留白', '极简',
  '粗野', '复古', '千禧', '赛博', '包装', '树影', '自然光', '棚拍', '实拍', '航拍',
  '焦距', '透视', '前景', '背景', '轮廓', '重影', '残影', '拖影', '模糊', '急停',
  '横移', '横向', '大字', '标题', '刊头', '字体', '排版', '杂志', '社论', '画册',
  '海报', '封面', '官网', '首页', '首屏', '短片', '看板', '后台', '折线', '图表',
  '数据', '价格', '定价', '文档', '目录', '正文', '大纲', '组件', '按钮', '搜索',
  '命令', '菜单', '导航', '架构', '管线', '等距', '三维', '立体', '线框', '终端',
  '交互', '动效', '动画', '转场', '过渡', '收尾', '结尾', '最后', '开头', '错峰',
  '错开', '独立', '缩放', '海岸', '建筑', '街头', '摄影', '渲染', '插画', '提示词',
  '颜色', '配色', '圆形', '环形', '图标', '图案', '图形', '形状', '轨道', '向心',
  '周围', '四周', '周边', '两侧', '中间', '中心', '中央', '接上', '接住', '衔接',
  '后退', '后移', '移镜', '交叠', '重叠', '逐行', '打出来', '老式', '快捷',
  '快捷键', '弹簧', '弹性', '优雅', '哑光', '护肤', '护肤品', '街拍', '大会', '科技',
  '开发者', '工具', '产品', '网站', '网页', '衬线', '印刷', '线条', '玻璃', '金属',
].sort((a, b) => b.length - a.length);

/**
 * Natural-language compound color words mapped to one or more canonical ColorFamily values.
 */
const COMPOUND_COLOR_MAP: Readonly<Record<string, readonly ColorFamily[]>> = {
  黑底: ['black'],
  暗黑: ['black'],
  暗灰: ['black'],
  深色: ['black'],
  纯黑: ['black'],
  白底: ['white_gray'],
  米白: ['white_gray'],
  白灰: ['white_gray'],
  浅灰: ['white_gray'],
  浅色: ['white_gray'],
  银灰: ['white_gray'],
  银色: ['white_gray'],
  黑白: ['black', 'white_gray'],
  紫光: ['purple'],
  紫色: ['purple'],
  粉紫: ['purple'],
  紫青: ['purple', 'cyan'],
  青紫: ['cyan', 'purple'],
  蓝紫: ['blue', 'purple'],
  紫橙: ['purple', 'orange'],
  紫橙蓝: ['purple', 'orange', 'blue'],
  深蓝: ['blue'],
  暗蓝: ['blue'],
  蓝白: ['blue', 'white_gray'],
  青色: ['cyan'],
  冰青: ['cyan'],
  青绿: ['cyan', 'green'],
  暖橙: ['orange'],
  橙色: ['orange'],
  琥珀: ['orange'],
  暖橙金: ['orange', 'yellow'],
  金黄: ['yellow'],
  金色: ['yellow'],
  明黄: ['yellow'],
  亮黄: ['yellow'],
  红黄: ['red', 'yellow'],
  红黄黑: ['red', 'yellow', 'black'],
  红黑: ['red', 'black'],
  翠绿: ['green'],
  荧光绿: ['green'],
  酸绿: ['green'],
  森林绿: ['green'],
  哑光绿: ['green'],
  绿色: ['green'],
};

const STOPWORDS = new Set([
  '的', '了', '着', '在', '是', '有', '把', '被', '给', '让', '和', '与', '跟', '或',
  '也', '都', '就', '很', '挺', '特别', '非常', '有点', '一些', '一堆', '很多', '好多',
  '几个', '几张', '一种', '一个', '一下', '下一个', '下一', '那', '那个', '那种', '这个',
  '这种', '看到', '看见', '出现', '冒出', '露出', '变成', '成为', '适合', '用来', '可以',
  '时候', '里面', '上面', '下面', '一起', '慢慢', '一直', '全', '整片', '一块', '小块',
  '出来', '起来', '带', '配', '做', '用', '去', '来', '往', '向', '从', '到', '上', '下',
  '中', '里', '自动', '直接', '随着', '随', '变化', '效果', '风格', '画面', '感觉', '像是',
  '好像',
  'a', 'an', 'the', 'with', 'of', 'for', 'to', 'in', 'on', 'at', 'by', 'from',
  'like', 'that', 'this', 'and', 'or', 'is', 'are', 'be', 'as',
]);

/**
 * Bidirectional visual-design synonym groups (CN <-> EN <-> colloquial).
 * Strictly NEVER bridges any pair linked by `VISUAL_TERMS[].compare`
 * (e.g. dolly-out vs zoom-out, halftone vs dot-grid, motion-blur vs afterimages,
 * serif vs sans-serif, graphic-match vs dissolve).
 */
const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ['最后', '结尾', '尾声', '收尾', '片尾', 'ending', 'outro', 'finale'],
  ['开头', '开场', '片头', 'intro', 'opening'],
  ['中间', '中心', '中央', '居中', 'center', 'middle'],
  ['动画', '动效', 'motion', 'animation'],
  ['图形', '图案', '形状', '轮廓', 'shape', 'contour'],
  ['接上', '接住', '衔接', '对上', 'match'],
  ['卡片', '小窗口', '窗口', '面板', '模块', '格子', 'card', 'cards', 'window', 'windows', 'panel', 'tile', 'tiles', 'bento'],
  ['缩小', '变小', '缩成', 'shrink', 'scale down'],
  ['周围', '四周', '周边', '两侧', '左右', 'surrounding', 'around'],
  ['收拢', '聚拢', '汇聚', '合拢', '聚合', '向心', 'converge', 'gather', 'orbit'],
  ['展开', '散开', '发散', '扩散', 'expand', 'spread'],
  ['弹出', '跳出', '弹跳', '弹簧', '弹性', '回弹', 'spring', 'bounce', 'pop', 'snap'],
  ['拖拽', '拖动', 'drag'],
  ['吸附', '磁吸', '对齐', 'magnetic', 'align'],
  ['悬停', '划过', '滑过', '移过', 'hover'],
  ['光晕', '微光', '发光', '辉光', '霓虹', '光斑', '高光', 'glow', 'glowing', 'neon', 'halo', 'aura', 'highlight'],
  ['毛玻璃', '磨砂', '磨砂玻璃', '半透明', '玻璃拟态', '玻璃', 'glassmorphism', 'frosted', 'glass', 'acrylic', 'translucent'],
  ['弥散', '渐变', '极光', '流体', 'mesh', 'gradient', 'aurora', 'fluid'],
  ['颗粒', '噪点', '粗颗粒', '胶片', 'film', 'grain', 'noise', 'analog'],
  ['网格', '格子', '栅格', '方格', 'grid', 'bento', 'swiss'],
  ['点阵', '圆点', 'dot', 'dots', 'dotted'],
  ['留白', '极简', '克制', '干净', '简洁', '清爽', 'minimal', 'minimalist', 'clean', 'whitespace'],
  ['暗黑', '深色', '黑底', '暗色', '暗灰', 'dark', 'obsidian', 'charcoal'],
  ['浅色', '白底', '米白', '白灰', '浅灰', 'light', 'white', 'off-white', 'paper'],
  ['深蓝', '暗蓝', '深海蓝', 'navy', 'indigo'],
  ['暖橙', '橙色', '琥珀', 'amber', 'orange'],
  ['金色', '金黄', '金', 'gold', 'golden'],
  ['翠绿', '荧光绿', '酸绿', '森林绿', '哑光绿', '绿色', 'green', 'emerald', 'sage', 'lime'],
  ['紫光', '紫色', '紫', 'purple', 'violet', 'magenta'],
  ['青色', '冰青', '青', 'cyan', 'teal', 'aqua'],
  ['银色', '银灰', '铬银', 'chrome', 'silver'],
  ['等距', 'isometric'],
  ['三维', '3d', '立体', 'spatial'],
  ['云架构', '架构', '架构图', 'cloud', 'architecture', 'infrastructure', 'server'],
  ['管线', '管道', '电路', '线条', 'pipes', 'pipe', 'pathways', 'pathway', 'circuits', 'circuit', 'lines'],
  ['官网', '首页', '首屏', '落地页', '着陆页', '产品页', 'landing', 'homepage', 'hero', 'saas'],
  ['网站', '站点', '网页', 'site', 'web', 'page'],
  ['发布片', '宣传片', '产品片', '短片', '演示', '视频', 'launch', 'promo', 'reel', 'teaser', 'demo', 'video'],
  ['仪表盘', '看板', '后台', 'dashboard', 'analytics'],
  ['图表', '折线', '折线图', '数据', 'chart', 'charts', 'data'],
  ['定价', '价格', '对比表', 'pricing', 'comparison'],
  ['杂志', '社论', '画册', '编辑', 'editorial', 'magazine', 'book'],
  ['海报', '封面', '主视觉', '传单', 'poster', 'cover', 'flyer'],
  ['文档', '目录', '正文', '大纲', 'docs', 'documentation', 'toc'],
  ['组件', '组件库', '按钮', '开关', '控件', 'component', 'widget', 'button', 'cta', 'toggle'],
  ['微交互', '交互', '反馈', 'micro-interaction', 'interaction', 'feedback'],
  ['打勾', '勾选', '完成', 'check', 'checkmark', 'done'],
  ['快捷键', '命令', '搜索框', '命令框', 'cmd', 'command', 'palette', 'search'],
  ['终端', '命令行', '显示器', 'crt', 'terminal'],
  ['老式', '复古', '怀旧', '千禧', 'retro', 'vintage', 'y2k'],
  ['打字', '打字机', '逐行', '打印', '输出', '打出来', 'typing', 'typewriter'],
  ['重影', '残影', '重叠轮廓', 'silhouette', 'silhouettes', 'afterimage', 'afterimages'],
  ['硬切', '切到', '转场', '衔接', '过渡', 'cut', 'transition'],
  ['交叠', '叠在一起', '重叠', '淡入淡出', '淡出淡入', 'overlap', 'crossfade'],
  ['无人机', '航拍', 'aerial', 'drone'],
  ['往后飞', '后退', '后移', '向后移动', '移镜', '向后移镜'],
  ['圆形', '环形', '圆环', 'circle', 'circular', 'ring'],
  ['图标', 'icon', 'icons'],
  ['大字', '标题', '刊头', '字体', '排版', 'headline', 'title', 'typography', 'type'],
  ['边框', '描边', '细线', '高亮边', 'border', 'stroke', 'outline', 'hairline'],
  ['滚动', '滚屏', '视差', 'scroll', 'parallax'],
  ['硬件', '机身', '旋钮', 'hardware', 'device'],
  ['透视', '视差', '景深', 'perspective', 'depth'],
  ['实拍', '摄影', '街拍', 'photo', 'photography', 'real'],
  ['渲染', 'render'],
  ['包装', '瓶身', '纸盒', 'packaging', 'bottle'],
  ['树影', '光斑', '自然光', 'leaf', 'shadow', 'shadows', 'sunlight'],
  ['错峰', '错开', '独立', '各自', '分别', 'stagger', 'staggered', 'independent'],
  ['横向', '横移', '甩出', '甩出来', 'lateral', 'horizontal', 'swipe'],
  ['印刷', '孔版印刷', '套印', 'print', 'risograph', 'riso'],
  ['液态', '液体', '金属', 'metallic', 'liquid', 'molten'],
  ['预览', '预览框', '展示', 'preview', 'showcase'],
  ['开发者', '代码', 'developer', 'devtools', 'code'],
];

const SYNONYM_MAP = new Map<string, string[]>();
for (const group of SYNONYM_GROUPS) {
  for (const raw of group) {
    const key = raw.toLowerCase();
    const existing = SYNONYM_MAP.get(key) ?? [];
    for (const peer of group) {
      const peerL = peer.toLowerCase();
      if (peerL !== key && !existing.includes(peerL)) {
        existing.push(peerL);
      }
    }
    SYNONYM_MAP.set(key, existing);
  }
}

interface CompiledMatcher {
  token: string;
  regex: RegExp | null;
}

interface CompiledTermMatchers {
  entries: Array<{ raw: string; regex: RegExp }>;
}

interface QueryUnit {
  kind: 'concept' | 'token' | 'color';
  text: string;
  clauseIndex: number;
  weight: number;
  term?: VisualTerm;
  termMatchers?: CompiledTermMatchers;
  colors?: ColorFamily[];
  matcher: CompiledMatcher;
  synonyms: CompiledMatcher[];
}

interface ParsedQuery {
  raw: string;
  exactTerm?: VisualTerm;
  clauseCount: number;
  units: QueryUnit[];
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function stemEnglish(word: string): string {
  if (word.length > 4 && word.endsWith('ies')) return word.slice(0, -3) + 'y';
  if (word.length > 4 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 3 && word.endsWith('es') && !word.endsWith('ses')) return word.slice(0, -1);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

function compileTokenMatcher(tokenLower: string): CompiledMatcher {
  if (/^[a-z0-9._+-]+$/i.test(tokenLower)) {
    const escaped = escapeRegExp(tokenLower);
    return {
      token: tokenLower,
      regex: new RegExp(`(?<![a-z0-9_-])${escaped}(?:s|es|ed|ing)?(?![a-z0-9_-])`, 'i'),
    };
  }
  if (tokenLower === '衬线' || tokenLower === '衬线体') {
    return {
      token: tokenLower,
      regex: new RegExp(`(?<!无)${escapeRegExp(tokenLower)}`),
    };
  }
  return { token: tokenLower, regex: null };
}

function testMatcher(haystackLower: string, matcher: CompiledMatcher): boolean {
  if (!haystackLower || !matcher.token) return false;
  if (matcher.regex) return matcher.regex.test(haystackLower);
  return haystackLower.includes(matcher.token);
}

const TERM_MATCHERS_CACHE = new Map<string, CompiledTermMatchers>();

function getTermMatchers(term: VisualTerm): CompiledTermMatchers {
  const cached = TERM_MATCHERS_CACHE.get(term.id);
  if (cached) return cached;
  const entries: Array<{ raw: string; regex: RegExp }> = [];
  for (const raw of [term.id, term.zh, term.en, ...term.aliases]) {
    const norm = raw.normalize('NFKC').trim().toLowerCase();
    if (!norm) continue;
    if (/^[\x20-\x7e]+$/.test(norm)) {
      const body = escapeRegExp(norm).replace(/\\ /g, '[\\s-]+');
      entries.push({
        raw,
        regex: new RegExp(`(?<![a-z0-9_-])${body}(?![a-z0-9_-])`, 'i'),
      });
    } else {
      const body = escapeRegExp(norm).replace(/[、，,]+/g, '[\\s、，,]*');
      entries.push({
        raw,
        regex:
          term.id === 'type.serif'
            ? new RegExp(`(?<!无)${body}`, 'i')
            : new RegExp(body, 'i'),
      });
    }
  }
  const compiled = { entries };
  TERM_MATCHERS_CACHE.set(term.id, compiled);
  return compiled;
}

function matchCompiledTerm(haystackLower: string, compiled: CompiledTermMatchers): string | null {
  if (!haystackLower) return null;
  for (const entry of compiled.entries) {
    if (entry.regex.test(haystackLower)) return entry.raw;
  }
  return null;
}

function splitCjkWithCompounds(text: string): string[] {
  const tokens: string[] = [];
  const pieces: Array<{ text: string; compound: boolean }> = [];

  let pos = 0;
  let plainStart = 0;
  while (pos < text.length) {
    let matched: string | null = null;
    for (const comp of DOMAIN_COMPOUNDS) {
      if (text.startsWith(comp, pos)) {
        matched = comp;
        break;
      }
    }
    if (matched) {
      if (pos > plainStart) {
        pieces.push({ text: text.slice(plainStart, pos), compound: false });
      }
      pieces.push({ text: matched, compound: true });
      pos += matched.length;
      plainStart = pos;
    } else {
      pos++;
    }
  }
  if (plainStart < text.length) {
    pieces.push({ text: text.slice(plainStart), compound: false });
  }

  for (const piece of pieces) {
    if (piece.compound) {
      tokens.push(piece.text);
      continue;
    }
    for (const seg of zhSegmenter.segment(piece.text)) {
      if (seg.isWordLike && seg.segment.trim()) {
        tokens.push(seg.segment.trim());
      }
    }
  }
  return tokens;
}

function getColorsForToken(token: string): ColorFamily[] {
  const compound = COMPOUND_COLOR_MAP[token];
  if (compound) return [...compound];
  const single = normalizeColorFamily(token);
  return single ? [single] : [];
}

function buildSynonyms(token: string): CompiledMatcher[] {
  const lower = token.toLowerCase();
  const out = new Set<string>(SYNONYM_MAP.get(lower) ?? []);
  const stemmed = /^[a-z]+$/.test(lower) ? stemEnglish(lower) : lower;
  if (stemmed !== lower) {
    out.add(stemmed);
    for (const peer of SYNONYM_MAP.get(stemmed) ?? []) {
      out.add(peer);
    }
  }
  out.delete(lower);
  return [...out].map(compileTokenMatcher);
}

export function parseSearchQuery(rawQuery: string): ParsedQuery {
  const raw = rawQuery.normalize('NFKC').trim();
  if (!raw) {
    return { raw: '', clauseCount: 0, units: [] };
  }

  // 1. Check whether the entire query is a curated visual term ID / zh / en / alias.
  const exactTerm = resolveVisualTerm(raw);
  if (exactTerm) {
    return {
      raw,
      exactTerm,
      clauseCount: 1,
      units: [
        {
          kind: 'concept',
          text: raw.toLowerCase(),
          clauseIndex: 0,
          weight: 1.8,
          term: exactTerm,
          termMatchers: getTermMatchers(exactTerm),
          matcher: compileTokenMatcher(raw.toLowerCase()),
          synonyms: [],
        },
      ],
    };
  }

  const units: QueryUnit[] = [];
  const seenKey = new Set<string>();
  let nextClauseIndex = 0;

  // 2. Extract embedded curated visual terms (longest-first, boundary-safe).
  const embedded = extractVisualTermsFromText(raw);
  let masked = raw;
  if (embedded.length > 0) {
    let buf = '';
    let cursor = 0;
    for (const hit of embedded) {
      buf += raw.slice(cursor, hit.start) + ' ';
      cursor = hit.end;
      const key = `concept:${hit.term.id}`;
      if (!seenKey.has(key)) {
        seenKey.add(key);
        units.push({
          kind: 'concept',
          text: hit.matchedText.toLowerCase(),
          clauseIndex: nextClauseIndex++,
          weight: 1.6,
          term: hit.term,
          termMatchers: getTermMatchers(hit.term),
          matcher: compileTokenMatcher(hit.matchedText.toLowerCase()),
          synonyms: [],
        });
      }
    }
    buf += raw.slice(cursor);
    masked = buf;
  }

  // 3. Tokenize remaining text clause-by-clause (preserving timecodes like 00:02–00:06).
  const timecodeRe = /\b\d{1,3}:[0-5]\d(?::[0-5]\d)?(?:\.\d{1,3})?(?:\s*[-~–—～至到]\s*\d{1,3}:[0-5]\d(?::[0-5]\d)?(?:\.\d{1,3})?)?\b/g;
  const rawTokenEntries: Array<{ tok: string; clauseIndex: number }> = [];
  const maskedNoTimecodes = masked.replace(timecodeRe, (m) => {
    rawTokenEntries.push({ tok: m.toLowerCase(), clauseIndex: nextClauseIndex++ });
    return ' ';
  });

  const parts = maskedNoTimecodes
    .toLowerCase()
    .split(/[\s,，、。；;：:！？!?()（）[\]【】"'“”‘’/\\|]+/)
    .filter(Boolean);

  for (const part of parts) {
    const clauseIdx = nextClauseIndex++;
    const runs = part.match(/[\u4e00-\u9fff]+|[a-z0-9._+-]+/gi) ?? [];
    for (const run of runs) {
      if (/[\u4e00-\u9fff]/.test(run)) {
        for (const t of splitCjkWithCompounds(run)) {
          rawTokenEntries.push({ tok: t, clauseIndex: clauseIdx });
        }
      } else if (run.length > 0) {
        rawTokenEntries.push({ tok: run, clauseIndex: clauseIdx });
      }
    }
  }

  // 4. Filter stopwords (keep originals if everything would be filtered out).
  const filteredEntries = rawTokenEntries.filter((e) => !STOPWORDS.has(e.tok));
  const effectiveEntries =
    filteredEntries.length > 0 || units.length > 0 ? filteredEntries : rawTokenEntries;

  // 5. Build query units.
  for (const { tok, clauseIndex } of effectiveEntries) {
    const colors = getColorsForToken(tok);
    const isSingleWeakCjk = tok.length === 1 && /[\u4e00-\u9fff]/.test(tok) && colors.length === 0;
    if (isSingleWeakCjk && (units.length >= 2 || effectiveEntries.length >= 3)) {
      continue;
    }
    const key = `token:${tok}`;
    if (seenKey.has(key)) continue;
    seenKey.add(key);
    units.push({
      kind: colors.length > 0 && (tok.length === 1 || normalizeColorFamily(tok) !== null) ? 'color' : 'token',
      text: tok,
      clauseIndex,
      weight: isSingleWeakCjk ? 0.6 : 1.0,
      ...(colors.length > 0 ? { colors } : {}),
      matcher: compileTokenMatcher(tok),
      synonyms: buildSynonyms(tok),
    });
  }

  const distinctClauses = new Set(units.map((u) => u.clauseIndex));
  return { raw, clauseCount: distinctClauses.size, units };
}

function clipSnippet(text: string, maxLen = 48): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, maxLen - 1) + '…';
}

function buildRowContext(row: SearchableCardRow) {
  const rejected = getRejectedConceptIds(row.concept_reviews);
  const kept = getKeptConceptIds(row.concept_reviews);
  const activeCandidates = row.candidate_concepts.filter((label) => {
    const id = resolveVisualTerm(label)?.id;
    return !id || !rejected.has(id);
  });

  return {
    row,
    rejected,
    kept,
    activeCandidates,
    titleL: row.title.normalize('NFKC').toLowerCase(),
    plainL: row.plain_memory.normalize('NFKC').toLowerCase(),
    noteL: row.user_note.normalize('NFKC').toLowerCase(),
    tagsL: row.tags.map((t) => t.normalize('NFKC').toLowerCase()),
    moodL: row.mood.map((m) => m.normalize('NFKC').toLowerCase()),
    recipeL: row.vibe_recipe.normalize('NFKC').toLowerCase(),
    promptL: row.source_prompt.normalize('NFKC').toLowerCase(),
    tsL: row.timestamps_text.normalize('NFKC').toLowerCase(),
    extraL: row.extra_body.normalize('NFKC').toLowerCase(),
    urlL: (row.source_url ?? '').toLowerCase(),
    idL: row.id.toLowerCase(),
    positions: row.positions.map((segment) => ({
      segment,
      conceptsCache: null as ReturnType<typeof resolveSegmentConcepts> | null,
      noteL: segment.note.normalize('NFKC').toLowerCase(),
      borrowL: segment.borrow.normalize('NFKC').toLowerCase(),
      avoidL: segment.avoid.normalize('NFKC').toLowerCase(),
      tagsL: 'rect' in segment ? [] : segment.tags.map((t) => t.normalize('NFKC').toLowerCase()),
      metaL: 'rect' in segment ? segment.id :
        `${segment.id ?? ('code' in segment ? segment.code ?? '' : '')} ${segment.range}`.toLowerCase(),
    })),
  };
}

type PreparedRow = ReturnType<typeof buildRowContext>;
type PreparedPos = PreparedRow['positions'][number];

function getPosConcepts(ctx: PreparedRow, pos: PreparedPos) {
  if ('rect' in pos.segment) return [];
  if (!pos.conceptsCache) {
    pos.conceptsCache = resolveSegmentConcepts(pos.segment, {
      conceptReviews: ctx.row.concept_reviews,
    });
  }
  return pos.conceptsCache;
}

interface UnitCardMatch {
  score: number;
  strength: 'exact' | 'concept' | 'color' | 'synonym' | 'char' | 'none';
  conceptLabel?: string;
  reason?: SearchMatchReason;
}

function matchUnitOnCard(
  ctx: PreparedRow,
  unit: QueryUnit,
  isExactTermMode: boolean
): UnitCardMatch {
  const { row } = ctx;

  // 1. Concept unit (exact full-query term or embedded curated term)
  if (unit.kind === 'concept' && unit.term && unit.termMatchers) {
    const term = unit.term;
    const isRejected = ctx.rejected.has(term.id);

    const conceptLabel = !isRejected
      ? ctx.activeCandidates.find((label) => resolveVisualTerm(label)?.id === term.id)
      : undefined;

    if (conceptLabel) {
      const isStandard = term.kind === 'standard';
      return {
        score: 20,
        strength: 'concept',
        conceptLabel,
        reason: {
          field: 'concept',
          kind: isStandard ? 'exact_term' : 'descriptive_term',
          label: isStandard
            ? `候选概念（通行术语）· ${conceptLabel} (${term.id})`
            : `候选概念（近似观感）· ${conceptLabel} (${term.id})`,
          term_id: term.id,
        },
      };
    }

    // Non-concept text fields (e.g. literal user_note "无法确认 Dolly Out", title, plain_memory, tags)
    let textScore = 0;
    let bestReason: SearchMatchReason | undefined;

    const checkField = (
      field: SearchMatchReason['field'],
      haystack: string,
      weight: number,
      fieldLabel: string,
      rawSnippet?: string
    ) => {
      const hit = matchCompiledTerm(haystack, unit.termMatchers!);
      if (hit) {
        textScore += weight;
        if (!bestReason) {
          bestReason = {
            field,
            kind: 'text',
            label: `${fieldLabel} · ${hit}`,
            snippet: rawSnippet ? clipSnippet(rawSnippet) : undefined,
          };
        }
      }
    };

    checkField('title', ctx.titleL, 12, '标题命中', row.title);
    checkField('tag', ctx.tagsL.join('\n'), 10, '标签命中');
    checkField('plain_memory', ctx.plainL, 10, '白话记忆', row.plain_memory);
    checkField('user_note', ctx.noteL, 9, '用户备注', row.user_note);
    checkField('source_prompt', ctx.promptL, 6, '提示词', row.source_prompt);
    checkField('vibe_recipe', ctx.recipeL, 6, '风格配方');
    checkField('timestamps', ctx.tsL, 5, '时间笔记');

    if (textScore === 0 && term.kind === 'descriptive') {
      const syntheticSeg = {
        note: `${row.plain_memory}\n${row.user_note}`,
        borrow: '',
        avoid: '',
        tags: row.tags,
      };
      const cueMatches = resolveSegmentConcepts(syntheticSeg, {
        conceptReviews: row.concept_reviews,
      });
      const matchedCue = cueMatches.find((c) => c.id === term.id);
      if (matchedCue) {
        return {
          score: 11,
          strength: 'synonym',
          reason: {
            field: row.plain_memory ? 'plain_memory' : 'user_note',
            kind: 'descriptive_term',
            label: `观感描述匹配 · ${term.zh}`,
            snippet: clipSnippet(row.plain_memory || row.user_note),
            term_id: term.id,
          },
        };
      }
    }

    if (textScore > 0) {
      return { score: textScore, strength: 'exact', reason: bestReason };
    }

    if (!isExactTermMode && term.id === 'camera.pull-back-look') {
      if (
        (ctx.plainL.includes('拉远') || ctx.noteL.includes('拉远')) &&
        !ctx.activeCandidates.some((c) => resolveVisualTerm(c)?.id === 'camera.zoom-out')
      ) {
        return {
          score: 7,
          strength: 'synonym',
          reason: {
            field: 'plain_memory',
            kind: 'descriptive_term',
            label: '白话描述匹配 · 拉远',
            snippet: clipSnippet(row.plain_memory || row.user_note),
          },
        };
      }
    }

    return { score: 0, strength: 'none' };
  }

  // 2. General token or color unit
  const token = unit.text;
  const matcher = unit.matcher;
  let score = 0;
  let strength: UnitCardMatch['strength'] = 'none';
  let bestReason: SearchMatchReason | undefined;

  const setStrength = (next: UnitCardMatch['strength']) => {
    const order = { none: 0, char: 1, synonym: 2, color: 3, exact: 4, concept: 5 };
    if (order[next] > order[strength]) strength = next;
  };

  if (testMatcher(ctx.titleL, matcher)) {
    score += 14;
    setStrength('exact');
    bestReason ??= { field: 'title', kind: 'text', label: `标题 · ${token}`, snippet: clipSnippet(row.title) };
  }
  const exactTagIdx = ctx.tagsL.findIndex((t) => testMatcher(t, matcher));
  if (exactTagIdx >= 0) {
    score += 11;
    setStrength('exact');
    bestReason ??= { field: 'tag', kind: 'tag', label: `标签 · #${row.tags[exactTagIdx]}` };
  }
  if (testMatcher(ctx.plainL, matcher)) {
    score += 10;
    setStrength('exact');
    bestReason ??= {
      field: 'plain_memory',
      kind: 'text',
      label: `白话记忆 · ${token}`,
      snippet: clipSnippet(row.plain_memory),
    };
  }
  if (testMatcher(ctx.noteL, matcher)) {
    score += 9;
    setStrength('exact');
    bestReason ??= {
      field: 'user_note',
      kind: 'text',
      label: `用户备注 · ${token}`,
      snippet: clipSnippet(row.user_note),
    };
  }
  if (ctx.moodL.some((m) => testMatcher(m, matcher))) {
    score += 7;
    setStrength('exact');
    bestReason ??= { field: 'mood', kind: 'text', label: `氛围 · ${token}` };
  }
  const candHit = ctx.activeCandidates.find((c) =>
    testMatcher(c.normalize('NFKC').toLowerCase(), matcher)
  );
  if (candHit) {
    score += 7;
    setStrength('exact');
    bestReason ??= { field: 'concept', kind: 'text', label: `候选概念 · ${candHit}` };
  }
  if (testMatcher(ctx.recipeL, matcher)) {
    score += 5;
    setStrength('exact');
    bestReason ??= { field: 'vibe_recipe', kind: 'text', label: `风格配方 · ${token}` };
  }
  if (testMatcher(ctx.promptL, matcher)) {
    score += 6;
    setStrength('exact');
    bestReason ??= {
      field: 'source_prompt',
      kind: 'text',
      label: `提示词 · ${token}`,
      snippet: clipSnippet(row.source_prompt),
    };
  }
  if (testMatcher(ctx.tsL, matcher)) {
    score += 4;
    setStrength('exact');
    bestReason ??= { field: 'timestamps', kind: 'text', label: `时间笔记 · ${token}` };
  }
  if (testMatcher(ctx.extraL, matcher)) {
    score += 3;
    setStrength('exact');
    bestReason ??= { field: 'extra', kind: 'text', label: `正文补充 · ${token}` };
  }
  if (ctx.urlL.includes(token) || ctx.idL.includes(token)) {
    score += 2;
    setStrength('exact');
  }

  // Color family match
  if (unit.colors && unit.colors.length > 0) {
    const matchedColors = unit.colors.filter((c) => row.color_families.includes(c));
    if (matchedColors.length > 0) {
      score += 6 * (matchedColors.length / unit.colors.length);
      setStrength('color');
      bestReason ??= {
        field: 'color',
        kind: 'color',
        label: `色系 · ${matchedColors.join('/')}`,
      };
    }
  }

  // Synonym match (only if exact match didn't already hit)
  if (score === 0 && unit.synonyms.length > 0) {
    let bestSynScore = 0;
    let bestSynPeer = '';
    let bestSynField: SearchMatchReason['field'] = 'plain_memory';
    let bestSynSnippet: string | undefined;

    for (const peerMatcher of unit.synonyms) {
      let s = 0;
      let field: SearchMatchReason['field'] = 'plain_memory';
      let snippet: string | undefined;
      if (testMatcher(ctx.titleL, peerMatcher)) {
        s = 8.5;
        field = 'title';
        snippet = row.title;
      } else if (ctx.tagsL.some((t) => testMatcher(t, peerMatcher))) {
        s = 7;
        field = 'tag';
      } else if (testMatcher(ctx.plainL, peerMatcher)) {
        s = 6.5;
        field = 'plain_memory';
        snippet = row.plain_memory;
      } else if (testMatcher(ctx.noteL, peerMatcher)) {
        s = 6;
        field = 'user_note';
        snippet = row.user_note;
      } else if (testMatcher(ctx.promptL, peerMatcher)) {
        s = 4.5;
        field = 'source_prompt';
        snippet = row.source_prompt;
      } else if (testMatcher(ctx.recipeL, peerMatcher)) {
        s = 4;
        field = 'vibe_recipe';
      } else if (ctx.moodL.some((m) => testMatcher(m, peerMatcher))) {
        s = 4.5;
        field = 'mood';
      }
      if (s > bestSynScore) {
        bestSynScore = s;
        bestSynPeer = peerMatcher.token;
        bestSynField = field;
        bestSynSnippet = snippet;
      }
    }

    if (bestSynScore > 0) {
      score += bestSynScore;
      setStrength('synonym');
      bestReason = {
        field: bestSynField,
        kind: 'synonym',
        label: `近义命中 · ${token} → ${bestSynPeer}`,
        snippet: bestSynSnippet ? clipSnippet(bestSynSnippet) : undefined,
      };
    }
  }

  // Last-resort CJK compound character containment (2-3 char compounds only)
  if (score === 0 && token.length >= 2 && token.length <= 3 && /^[\u4e00-\u9fff]+$/.test(token)) {
    const chars = Array.from(token);
    const combined = `${ctx.titleL}\n${ctx.plainL}\n${ctx.noteL}\n${ctx.tagsL.join(' ')}\n${ctx.tsL}`;
    if (chars.every((ch) => combined.includes(ch))) {
      score += 2.5;
      setStrength('char');
      bestReason = {
        field: 'plain_memory',
        kind: 'text',
        label: `近似字面 · ${token}`,
      };
    }
  }

  return { score, strength, reason: bestReason };
}

interface UnitSegmentMatch {
  score: number;
  strength: 'exact' | 'concept' | 'synonym' | 'none';
}

function matchUnitOnSegment(
  ctx: PreparedRow,
  pos: PreparedPos,
  unit: QueryUnit,
  isExactTermMode: boolean
): UnitSegmentMatch {
  if (unit.kind === 'concept' && unit.term && unit.termMatchers) {
    const term = unit.term;
    if ('rect' in pos.segment) {
      if (ctx.rejected.has(term.id)) return { score: 0, strength: 'none' };
      if (term.id === pos.segment.term_id) return { score: 18, strength: 'concept' };
      // Rationale and negative examples can mention unrelated or rejected terms.
      return { score: 0, strength: 'none' };
    }
    const concepts = getPosConcepts(ctx, pos);
    const segConcept = concepts.find((c) => c.id === term.id);
    if (segConcept) {
      return {
        score: segConcept.match_basis === 'plain_cue' ? 12 : 18,
        strength: 'concept',
      };
    }
    if (
      matchCompiledTerm(pos.noteL, unit.termMatchers) ||
      matchCompiledTerm(pos.borrowL, unit.termMatchers) ||
      pos.tagsL.some((t) => Boolean(matchCompiledTerm(t, unit.termMatchers!)))
    ) {
      return {
        score: ctx.rejected.has(term.id) ? 4 : 14,
        strength: 'exact',
      };
    }
    if (!isExactTermMode && term.id === 'camera.pull-back-look') {
      const hasPullBackCue =
        pos.noteL.includes('拉远') ||
        pos.noteL.includes('缩小') ||
        pos.noteL.includes('变小');
      const isExplicitZoomOrDolly = concepts.some(
        (c) => c.id === 'camera.zoom-out' || c.id === 'camera.dolly-out'
      );
      if (hasPullBackCue && !isExplicitZoomOrDolly) {
        return { score: 8, strength: 'synonym' };
      }
    }
    return { score: 0, strength: 'none' };
  }

  const token = unit.text;
  const matcher = unit.matcher;
  let score = 0;
  let strength: UnitSegmentMatch['strength'] = 'none';

  if (pos.tagsL.some((t) => testMatcher(t, matcher))) {
    score += 12;
    strength = 'exact';
  }
  if (testMatcher(pos.noteL, matcher)) {
    score += 13;
    strength = 'exact';
  }
  if (testMatcher(pos.borrowL, matcher)) {
    score += 10;
    strength = 'exact';
  }
  if (testMatcher(pos.avoidL, matcher)) {
    score += 5;
    strength = 'exact';
  }
  if (pos.metaL.includes(token)) {
    score += 4;
    strength = 'exact';
  }

  if (score === 0 && unit.synonyms.length > 0) {
    for (const peerMatcher of unit.synonyms) {
      let s = 0;
      if (pos.tagsL.some((t) => testMatcher(t, peerMatcher))) s = 7;
      else if (testMatcher(pos.noteL, peerMatcher)) s = 8;
      else if (testMatcher(pos.borrowL, peerMatcher)) s = 6;
      if (s > score) {
        score = s;
        strength = 'synonym';
      }
    }
  }

  return { score, strength };
}

export function rankSearchCandidates<T extends SearchableCardRow>(
  rows: T[],
  options: { q?: string; tag?: string; sort?: SearchOptions['sort'] }
): RankedSearchHit<T>[] {
  const parsed = parseSearchQuery(options.q ?? '');
  const tagFilter = options.tag?.trim().toLowerCase() || undefined;

  if (parsed.units.length === 0 && !tagFilter) {
    return rows.map((row) => ({
      row,
      score: 1,
      matchReasons: [],
      segmentMatches: [],
    }));
  }

  const prepared = rows.map((row) => buildRowContext(row));
  const isExactTermMode = Boolean(parsed.exactTerm);
  const totalUnitWeight = parsed.units.reduce((sum, u) => sum + u.weight, 0) || 1;
  const numUnits = parsed.units.length;

  // Single-pass match evaluation + DF accumulation (avoids running regexes twice)
  const cardMatchesMatrix: UnitCardMatch[][] = [];
  const segMatchesMatrix: UnitSegmentMatch[][][] = [];
  const dfCounts = new Array<number>(numUnits).fill(0);

  for (let r = 0; r < prepared.length; r++) {
    const ctx = prepared[r];
    const cardRowMatches: UnitCardMatch[] = new Array(numUnits);
    const segRowMatches: UnitSegmentMatch[][] = ctx.positions.map(() => new Array(numUnits));

    for (let u = 0; u < numUnits; u++) {
      const unit = parsed.units[u];
      const cm = matchUnitOnCard(ctx, unit, isExactTermMode);
      cardRowMatches[u] = cm;
      let anyHit = cm.score > 0;
      for (let p = 0; p < ctx.positions.length; p++) {
        const sm = matchUnitOnSegment(ctx, ctx.positions[p], unit, isExactTermMode);
        segRowMatches[p][u] = sm;
        if (sm.score > 0) anyHit = true;
      }
      if (anyHit) dfCounts[u]++;
    }

    cardMatchesMatrix.push(cardRowMatches);
    segMatchesMatrix.push(segRowMatches);
  }

  const idfWeights = dfCounts.map((df) => {
    if (prepared.length <= 5 || isExactTermMode) return 1;
    const rawIdf = Math.log(1 + (prepared.length - df + 0.5) / (df + 0.5));
    return Math.min(2.2, Math.max(0.7, rawIdf));
  });

  // Explicit 2-clause whitespace queries like "向心节奏 透视变化" require BOTH clauses
  // to be satisfied (either on the card or all remaining clauses on ONE single segment).
  const isStrictTwoClause =
    parsed.clauseCount === 2 && numUnits <= 4 && parsed.raw.length <= 16;
  const distinctClauseIds = [...new Set(parsed.units.map((u) => u.clauseIndex))];
  const allUnitsAreColor = parsed.units.every((u) => u.kind === 'color');

  const hits: RankedSearchHit<T>[] = [];

  for (let r = 0; r < prepared.length; r++) {
    const ctx = prepared[r];
    const row = ctx.row as T;
    const cardTagged = tagFilter
      ? ctx.tagsL.some((t) => t === tagFilter)
      : false;

    if (numUnits === 0 && tagFilter) {
      const segMatches = ctx.positions
        .filter((p) => p.tagsL.some((t) => t === tagFilter))
        .flatMap((p) => {
          if ('rect' in p.segment) return [];
          const concepts = getPosConcepts(ctx, p);
          return concepts.length > 0 ? { ...p.segment, concepts } : p.segment;
        });
      if (cardTagged || segMatches.length > 0) {
        hits.push({
          row,
          score: 10 + (segMatches.length > 0 ? 5 : 0),
          matchReasons: [{ field: 'tag', kind: 'tag', label: `标签 · #${options.tag}` }],
          segmentMatches: segMatches,
        });
      }
      continue;
    }

    const cardUnitResults = cardMatchesMatrix[r];
    let cardScore = 0;
    let cardMatchedWeight = 0;
    let cardMatchedCount = 0;
    let cardStrongCount = 0;
    let cardNonColorMatched = 0;
    const unmatchedIndices: number[] = [];
    const cardMatchedClauses = new Set<number>();
    let conceptMatch: CardSummary['concept_match'] | undefined;
    const reasons: SearchMatchReason[] = [];

    for (let u = 0; u < numUnits; u++) {
      const unit = parsed.units[u];
      const res = cardUnitResults[u];
      const idf = idfWeights[u];

      if (res.score > 0) {
        cardScore += res.score * idf;
        cardMatchedWeight += unit.weight;
        cardMatchedCount++;
        cardMatchedClauses.add(unit.clauseIndex);
        if (res.strength !== 'char') cardStrongCount++;
        if (unit.kind !== 'color') cardNonColorMatched++;
        if (res.conceptLabel && unit.term && !conceptMatch) {
          conceptMatch = {
            id: unit.term.id,
            label: res.conceptLabel,
            status: 'candidate',
          };
        }
        if (res.reason) reasons.push(res.reason);
      } else {
        unmatchedIndices.push(u);
      }
    }

    const scoredSegments: Array<{
      pos: PreparedPos;
      segScore: number;
      matchedUnits: number;
      combinedWeight: number;
      combinedCount: number;
      combinedStrong: number;
      combinedNonColor: number;
      coversUnmatched: boolean;
      coversAllClauses: boolean;
    }> = [];

    for (let p = 0; p < ctx.positions.length; p++) {
      const pos = ctx.positions[p];
      const segTagged = tagFilter ? pos.tagsL.some((t) => t === tagFilter) : false;
      if (tagFilter && !cardTagged && !segTagged) continue;

      let segScore = 0;
      let segMatchedUnits = 0;
      let combinedWeight = cardMatchedWeight;
      let combinedCount = cardMatchedCount;
      let combinedStrong = cardStrongCount;
      let combinedNonColor = cardNonColorMatched;
      let coversAllUnmatched = true;
      const combinedClauses = new Set<number>(cardMatchedClauses);

      for (let u = 0; u < numUnits; u++) {
        const unit = parsed.units[u];
        const segRes = segMatchesMatrix[r][p][u];
        const idf = idfWeights[u];
        if (segRes.score > 0) {
          const isSaved = pos.segment.id !== null;
          segScore += segRes.score * idf * (isSaved ? 1.15 : 0.95);
          segMatchedUnits++;
          combinedClauses.add(unit.clauseIndex);
          if (cardUnitResults[u].score === 0) {
            combinedWeight += unit.weight;
            combinedCount++;
            combinedStrong++;
            if (unit.kind !== 'color') combinedNonColor++;
          }
        } else if (cardUnitResults[u].score === 0) {
          coversAllUnmatched = false;
        }
      }

      // A title or other card field can satisfy the query while only this
      // position satisfies the tag filter. Apply the same coverage checks below.
      if (segMatchedUnits > 0 || segTagged) {
        scoredSegments.push({
          pos,
          segScore,
          matchedUnits: segMatchedUnits,
          combinedWeight,
          combinedCount,
          combinedStrong,
          combinedNonColor,
          coversUnmatched: coversAllUnmatched,
          coversAllClauses: distinctClauseIds.every((c) => combinedClauses.has(c)),
        });
      }
    }

    let passed = false;
    let qualifyingSegments: typeof scoredSegments = [];

    if (numUnits <= 2) {
      const cardOnlyOk = unmatchedIndices.length === 0 && (!tagFilter || cardTagged);
      qualifyingSegments = scoredSegments.filter((s) => s.coversUnmatched);
      passed = cardOnlyOk || qualifyingSegments.length > 0;
    } else if (isStrictTwoClause) {
      const cardAllClauses = distinctClauseIds.every((c) => cardMatchedClauses.has(c));
      const cardOnlyOk = cardAllClauses && (!tagFilter || cardTagged);
      qualifyingSegments = scoredSegments.filter((s) => s.coversAllClauses);
      passed = cardOnlyOk || qualifyingSegments.length > 0;
    } else {
      const minCount = Math.max(2, Math.ceil(numUnits * 0.45));
      const minCoverage = 0.48;

      const cardCoverage = cardMatchedWeight / totalUnitWeight;
      const cardOnlyOk =
        (!tagFilter || cardTagged) &&
        cardMatchedCount >= minCount &&
        cardCoverage >= minCoverage &&
        cardStrongCount >= 2 &&
        (allUnitsAreColor || cardNonColorMatched >= 1);

      qualifyingSegments = scoredSegments.filter((s) => {
        const cov = s.combinedWeight / totalUnitWeight;
        return (
          s.combinedCount >= minCount &&
          cov >= minCoverage &&
          s.combinedStrong >= 2 &&
          (allUnitsAreColor || s.combinedNonColor >= 1)
        );
      });

      passed = cardOnlyOk || qualifyingSegments.length > 0;
    }

    if (!passed) continue;

    qualifyingSegments.sort((a, b) => {
      if (Math.abs(b.segScore - a.segScore) > 0.01) return b.segScore - a.segScore;
      if (b.matchedUnits !== a.matchedUnits) return b.matchedUnits - a.matchedUnits;
      const aSaved = a.pos.segment.id !== null ? 1 : 0;
      const bSaved = b.pos.segment.id !== null ? 1 : 0;
      if (bSaved !== aSaved) return bSaved - aSaved;
      const order = (p: PreparedPos) => 'rect' in p.segment ? p.segment.rect.y : p.segment.start_ms;
      return order(a.pos) - order(b.pos);
    });

    if (qualifyingSegments.length > 1) {
      const topSeg = qualifyingSegments[0];
      qualifyingSegments = qualifyingSegments.filter(
        (s, idx) => idx === 0 || s.segScore >= topSeg.segScore * 0.45
      );
    }

    const regionMatches: RegionMatch[] = [];
    const enrichedSegmentMatches = qualifyingSegments.flatMap((s) => {
      if ('rect' in s.pos.segment) {
        regionMatches.push(s.pos.segment);
        return [];
      }
      const concepts = getPosConcepts(ctx, s.pos);
      return concepts.length > 0 ? { ...s.pos.segment, concepts } : s.pos.segment;
    });

    const bestSeg = qualifyingSegments[0];
    const effectiveCoverage = bestSeg
      ? Math.max(cardMatchedWeight, bestSeg.combinedWeight) / totalUnitWeight
      : cardMatchedWeight / totalUnitWeight;

    const coverageBonus = effectiveCoverage * 16;
    const segmentBonus = bestSeg
      ? bestSeg.segScore * 0.85 + (bestSeg.matchedUnits >= 2 ? 12 : 4)
      : 0;
    const conceptBonus = conceptMatch ? 10 : 0;

    const finalReasons: SearchMatchReason[] = [];
    const seenReasonKeys = new Set<string>();
    const pushReason = (reason: SearchMatchReason) => {
      const key = `${reason.field}:${reason.term_id ?? ''}:${reason.segment_id ?? ''}:${reason.label}`;
      if (seenReasonKeys.has(key) || finalReasons.length >= 4) return;
      seenReasonKeys.add(key);
      finalReasons.push(reason);
    };

    for (const reason of reasons.filter((x) => x.field === 'concept')) pushReason(reason);
    if (bestSeg && 'rect' in bestSeg.pos.segment) {
      const region = bestSeg.pos.segment;
      pushReason({ field: 'region', kind: 'text', label: '区域 · ' + region.name,
        region_id: region.id, snippet: clipSnippet(region.note) });
    } else if (bestSeg && 'range' in bestSeg.pos.segment) {
      const segText =
        bestSeg.pos.segment.note ||
        bestSeg.pos.segment.borrow ||
        bestSeg.pos.segment.tags.join(' ');
      pushReason({
        field: 'segment',
        kind: 'text',
        label: `片段 ${bestSeg.pos.segment.range}`,
        snippet: segText ? clipSnippet(segText) : undefined,
        segment_id: bestSeg.pos.segment.id,
      });
    }
    for (const reason of reasons.filter((x) => x.field !== 'concept')) pushReason(reason);

    hits.push({
      row,
      score: Number((cardScore + coverageBonus + segmentBonus + conceptBonus).toFixed(4)),
      conceptMatch,
      matchReasons: finalReasons,
      segmentMatches: enrichedSegmentMatches,
      regionMatches,
    });
  }

  if (numUnits > 0 && (!options.sort || options.sort === 'relevance')) {
    hits.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      const updatedCmp = b.row.updated_at.localeCompare(a.row.updated_at);
      if (updatedCmp !== 0) return updatedCmp;
      return a.row.id.localeCompare(b.row.id);
    });
  }

  return hits;
}
