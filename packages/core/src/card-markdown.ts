import YAML from 'yaml';
import { isVideoSegment } from './segments.js';
import { applyConceptReviews, parseConceptReviews } from './visual-terms.js';
import {
  ALL_COLOR_FAMILIES,
  type CardDocument,
  type CardFrontmatter,
  type CardStatus,
  type CardType,
  type ColorFamily,
  type CustomMarkdownSection,
  type SourcePlatform,
  type VideoMode,
  type VisualSource,
} from './types.js';
import { deriveColorFamilies, normalizeDominantColors } from './colors.js';
import { formatIsoLocalNow, sha256Hex } from './fs-utils.js';

export const HEADING_SOURCE_PROMPT = '原作者提示词 (Source Prompt)';
export const HEADING_VIBE_RECIPE = 'AI 风格配方 (Vibe Recipe / DESIGN.md)';
export const HEADING_TIMESTAMPS = '亮点时间点与笔记 (Timestamps)';
const HEADING_SEGMENT = '收藏片段 (Video Segment)';

const KNOWN_FRONTMATTER_KEYS = new Set([
  'id',
  'title',
  'type',
  'visual_source',
  'video_mode',
  'clip_range',
  'status',
  'source_url',
  'source_platform',
  'created_at',
  'updated_at',
  'revision',
  'duration_sec',
  'dominant_colors',
  'color_families',
  'tags',
  'mood',
  'candidate_concepts',
  'concept_reviews',
  'user_note',
  'plain_memory',
  'organize_elapsed_ms',
  'has_source_prompt',
  'has_vibe_recipe',
]);

export function normalizeLineEndings(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

export function computeRecipeHash(vibeRecipe: string): string {
  const normalized = normalizeLineEndings(vibeRecipe).trim();
  return sha256Hex(normalized).slice(0, 16);
}

/**
 * Append new timestamp/note lines to the existing section without touching what is already there.
 * Existing lines are never rewritten or reordered, and lines that already appear are skipped,
 * so re-organizing a card cannot lose user marks or duplicate earlier notes.
 */
export function appendTimestampLines(existing: string, incoming: string): string {
  const existingText = normalizeLineEndings(existing).trim();
  const seen = new Set(
    existingText
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0)
  );
  const added: string[] = [];
  for (const rawLine of normalizeLineEndings(incoming).split('\n')) {
    const line = rawLine.trim();
    if (line.length === 0 || seen.has(line)) continue;
    seen.add(line);
    added.push(line);
  }
  if (added.length === 0) return existingText;
  return existingText.length > 0
    ? `${existingText}\n${added.join('\n')}`
    : added.join('\n');
}

function asString(v: unknown, fallback = ''): string {
  if (typeof v === 'string') return v;
  if (v === null || v === undefined) return fallback;
  return String(v);
}

function asNullableString(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  const s = String(v).trim();
  return s.length > 0 ? s : null;
}

function asStringArray(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of v) {
    const s = String(item ?? '').trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

function asCardType(v: unknown): CardType {
  if (v === 'video' || v === 'web' || v === 'image' || v === 'prompt') {
    return v;
  }
  return 'prompt';
}

function asVideoMode(v: unknown): VideoMode {
  if (v === 'full' || v === 'clip') return v;
  return null;
}

function asVisualSource(v: unknown): VisualSource {
  if (
    v === 'diffusion' ||
    v === 'code_art' ||
    v === 'design_ui' ||
    v === 'photo_real'
  ) {
    return v;
  }
  return null;
}

function asCardStatus(v: unknown): CardStatus {
  if (v === 'inbox' || v === 'ready' || v === 'archived') return v;
  return 'inbox';
}

function asSourcePlatform(v: unknown): SourcePlatform {
  if (
    v === 'bilibili' ||
    v === 'youtube' ||
    v === 'x' ||
    v === 'web' ||
    v === 'local'
  ) {
    return v;
  }
  return 'local';
}

function asColorFamilies(v: unknown, dominantColors: string[]): ColorFamily[] {
  if (Array.isArray(v)) {
    const valid: ColorFamily[] = [];
    const seen = new Set<ColorFamily>();
    for (const item of v) {
      const s = String(item ?? '').trim() as ColorFamily;
      if ((ALL_COLOR_FAMILIES as readonly string[]).includes(s) && !seen.has(s)) {
        seen.add(s);
        valid.push(s);
      }
    }
    if (valid.length > 0) return valid;
  }
  return deriveColorFamilies(dominantColors);
}

function classifyHeading(
  heading: string
): 'source_prompt' | 'vibe_recipe' | 'timestamps' | 'custom' {
  const h = heading.trim();
  if (/^(原作者提示词(?:\s*\(Source\s*Prompt\))?|Source\s*Prompt)$/i.test(h)) {
    return 'source_prompt';
  }
  if (
    /^(AI\s*风格配方(?:\s*\(Vibe\s*Recipe(?:\s*\/\s*DESIGN\.md)?\))?|Vibe\s*Recipe(?:\s*\/\s*DESIGN\.md)?|DESIGN\.md)$/i.test(
      h
    )
  ) {
    return 'vibe_recipe';
  }
  if (/^(亮点时间点与笔记(?:\s*\(Timestamps\))?|亮点时间点|Timestamps)$/i.test(h)) {
    return 'timestamps';
  }
  return 'custom';
}

function parseMarkdownSections(body: string): {
  source_prompt: string;
  vibe_recipe: string;
  timestamps: string;
  custom_sections: CustomMarkdownSection[];
} {
  const lines = normalizeLineEndings(body).split('\n');
  let source_prompt = '';
  let vibe_recipe = '';
  let timestamps = '';
  const custom_sections: CustomMarkdownSection[] = [];

  // Pre-scan top-level `## ` headings (outside code fences) so subheadings inside
  // `source_prompt` and `vibe_recipe` (e.g. `## 1. Color Tokens`) are NOT mistakenly
  // split into custom_sections before reaching the next canonical section boundary.
  const headings: Array<{
    lineIndex: number;
    heading: string;
    kind: 'source_prompt' | 'vibe_recipe' | 'timestamps' | 'custom';
  }> = [];

  let scanInFence = false;
  let scanFenceChar = '';
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (!scanInFence) {
        scanInFence = true;
        scanFenceChar = marker;
      } else if (marker === scanFenceChar) {
        scanInFence = false;
        scanFenceChar = '';
      }
    }
    if (!scanInFence && /^##\s+/.test(line)) {
      const heading = line.replace(/^##\s+/, '').trim();
      headings.push({
        lineIndex: i,
        heading,
        kind: classifyHeading(heading),
      });
    }
  }

  const firstSourceIdx = headings.find((h) => h.kind === 'source_prompt')?.lineIndex;
  const firstRecipeIdx = headings.find((h) => h.kind === 'vibe_recipe')?.lineIndex;
  const firstTimestampsIdx = headings.find((h) => h.kind === 'timestamps')?.lineIndex;

  let currentKind: 'preamble' | 'source_prompt' | 'vibe_recipe' | 'timestamps' | 'custom' =
    'preamble';
  let currentHeading = '';
  let currentLines: string[] = [];

  const flushSection = () => {
    const content = currentLines.join('\n').trim();
    if (currentKind === 'preamble') {
      if (content.length > 0) {
        custom_sections.push({ heading: '__preamble__', content });
      }
    } else if (currentKind === 'source_prompt') {
      source_prompt = content;
    } else if (currentKind === 'vibe_recipe') {
      vibe_recipe = content;
    } else if (currentKind === 'timestamps') {
      timestamps = content;
    } else {
      custom_sections.push({ heading: currentHeading.trim(), content });
    }
  };

  const headingByLine = new Map(headings.map((h) => [h.lineIndex, h]));

  for (let i = 0; i < lines.length; i++) {
    const h = headingByLine.get(i);
    if (h) {
      // Determine whether this `## ` starts a new canonical/custom section or is a nested subheading
      const isNestedInSource =
        currentKind === 'source_prompt' &&
        h.kind === 'custom' &&
        ((firstRecipeIdx !== undefined && i < firstRecipeIdx) ||
          (firstTimestampsIdx !== undefined && i < firstTimestampsIdx));

      const isNestedInRecipe =
        currentKind === 'vibe_recipe' &&
        h.kind === 'custom' &&
        firstTimestampsIdx !== undefined &&
        i < firstTimestampsIdx;

      if (!isNestedInSource && !isNestedInRecipe) {
        flushSection();
        currentKind = h.kind;
        currentHeading = h.heading;
        currentLines = [];
        continue;
      }
    }
    // Suppress unused variable warning for firstSourceIdx while keeping boundary symmetry clear
    void firstSourceIdx;
    currentLines.push(lines[i]);
  }

  flushSection();

  return {
    source_prompt,
    vibe_recipe,
    timestamps,
    custom_sections,
  };
}

export function parseCardMarkdown(rawMarkdown: string, fallbackId = ''): CardDocument {
  const normalized = normalizeLineEndings(rawMarkdown);
  let fmRaw: Record<string, unknown> = {};
  let body = normalized;

  const fmMatch = normalized.match(/^---\n([\s\S]*?)\n---(?:\n([\s\S]*))?$/);
  if (fmMatch) {
    const parsed = YAML.parse(fmMatch[1]);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      fmRaw = parsed as Record<string, unknown>;
    }
    body = fmMatch[2] ?? '';
  }

  const sections = parseMarkdownSections(body);
  const now = formatIsoLocalNow();

  const dominantColors = normalizeDominantColors(asStringArray(fmRaw.dominant_colors));
  const colorFamilies = asColorFamilies(fmRaw.color_families, dominantColors);

  const extraFrontmatter: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(fmRaw)) {
    if (!KNOWN_FRONTMATTER_KEYS.has(k)) {
      extraFrontmatter[k] = v;
    }
  }

  const revisionNum = Number(fmRaw.revision);
  const durationVal =
    fmRaw.duration_sec === null || fmRaw.duration_sec === undefined || fmRaw.duration_sec === ''
      ? null
      : Number(fmRaw.duration_sec);
  const elapsedVal =
    fmRaw.organize_elapsed_ms === null ||
    fmRaw.organize_elapsed_ms === undefined ||
    fmRaw.organize_elapsed_ms === ''
      ? null
      : Number(fmRaw.organize_elapsed_ms);

  const reviews = parseConceptReviews(fmRaw.concept_reviews);
  const candidates = asStringArray(fmRaw.candidate_concepts);
  const frontmatter: CardFrontmatter = {
    id: asString(fmRaw.id, fallbackId),
    title: asString(fmRaw.title, fallbackId || 'Untitled'),
    type: asCardType(fmRaw.type),
    visual_source: asVisualSource(fmRaw.visual_source),
    video_mode: asVideoMode(fmRaw.video_mode),
    clip_range: asNullableString(fmRaw.clip_range),
    status: asCardStatus(fmRaw.status),
    source_url: asNullableString(fmRaw.source_url),
    source_platform: asSourcePlatform(fmRaw.source_platform),
    created_at: asString(fmRaw.created_at, now),
    updated_at: asString(fmRaw.updated_at, now),
    revision: Number.isFinite(revisionNum) && revisionNum >= 1 ? Math.floor(revisionNum) : 1,
    duration_sec: durationVal !== null && Number.isFinite(durationVal) ? durationVal : null,
    dominant_colors: dominantColors,
    color_families: colorFamilies,
    tags: asStringArray(fmRaw.tags),
    mood: asStringArray(fmRaw.mood),
    candidate_concepts: reviews.length ? applyConceptReviews(candidates, reviews) : candidates,
    concept_reviews: reviews,
    user_note: asString(fmRaw.user_note, ''),
    plain_memory: asString(fmRaw.plain_memory, ''),
    organize_elapsed_ms:
      elapsedVal !== null && Number.isFinite(elapsedVal) && elapsedVal >= 0
        ? Math.round(elapsedVal)
        : null,
    has_source_prompt:
      sections.source_prompt.trim().length > 0 || Boolean(fmRaw.has_source_prompt),
    has_vibe_recipe:
      sections.vibe_recipe.trim().length > 0 || Boolean(fmRaw.has_vibe_recipe),
    ...(Object.keys(extraFrontmatter).length > 0
      ? { extra_frontmatter: extraFrontmatter }
      : {}),
  };

  // One standalone block per user mark. Unknown or damaged blocks remain
  // ordinary Markdown, independent of the free-text Timestamps section.
  const segments: CardDocument['segments'] = [];
  const custom_sections = sections.custom_sections.filter(section => {
    if (section.heading !== HEADING_SEGMENT) return true;
    const block = section.content.match(/^```yaml\n([\s\S]+)\n```$/);
    if (!block) return true;
    try {
      const value = YAML.parse(block[1]);
      if (!isVideoSegment(value, frontmatter.id) || segments.some(s => s.id === value.id)) return true;
      segments.push(value);
      return false;
    } catch {
      return true;
    }
  });
  return {
    frontmatter,
    source_prompt: sections.source_prompt,
    vibe_recipe: sections.vibe_recipe,
    timestamps: sections.timestamps,
    segments,
    custom_sections,
    recipe_hash: computeRecipeHash(sections.vibe_recipe),
    content_hash: sha256Hex(normalized).slice(0, 16),
  };
}

export function serializeCardMarkdown(doc: CardDocument): string {
  const fm = doc.frontmatter;
  const dominantColors = normalizeDominantColors(fm.dominant_colors);
  const colorFamilies =
    fm.color_families.length > 0
      ? fm.color_families
      : deriveColorFamilies(dominantColors);

  const hasSourcePrompt = doc.source_prompt.trim().length > 0;
  const hasVibeRecipe = doc.vibe_recipe.trim().length > 0;

  const yamlObj: Record<string, unknown> = {
    id: fm.id,
    title: fm.title,
    type: fm.type,
    visual_source: fm.visual_source ?? null,
    video_mode: fm.video_mode,
    clip_range: fm.clip_range,
    status: fm.status,
    source_url: fm.source_url,
    source_platform: fm.source_platform,
    created_at: fm.created_at,
    updated_at: fm.updated_at,
    revision: fm.revision,
    duration_sec: fm.duration_sec,
    dominant_colors: dominantColors,
    color_families: colorFamilies,
    tags: fm.tags,
    mood: fm.mood,
    candidate_concepts: fm.candidate_concepts,
    ...(fm.concept_reviews.length ? { concept_reviews: fm.concept_reviews } : {}),
    user_note: fm.user_note,
    plain_memory: fm.plain_memory,
    organize_elapsed_ms: fm.organize_elapsed_ms,
    has_source_prompt: hasSourcePrompt,
    has_vibe_recipe: hasVibeRecipe,
  };

  if (fm.extra_frontmatter) {
    for (const [k, v] of Object.entries(fm.extra_frontmatter)) {
      if (!KNOWN_FRONTMATTER_KEYS.has(k)) {
        yamlObj[k] = v;
      }
    }
  }

  const yamlStr = YAML.stringify(yamlObj, {
    lineWidth: 0,
    defaultStringType: 'PLAIN',
    defaultKeyType: 'PLAIN',
  }).trimEnd();

  const parts: string[] = [`---\n${yamlStr}\n---`];

  // Preserve optional preamble before standard headings
  const preamble = doc.custom_sections.find((s) => s.heading === '__preamble__');
  if (preamble && preamble.content.trim().length > 0) {
    parts.push(preamble.content.trim());
  }

  // Put independent marks before free-form fields. An unfinished code fence in
  // a legacy note or generated recipe must not swallow subsequent marks.
  for (const segment of doc.segments) {
    const data = YAML.stringify(segment, { lineWidth: 0, blockQuote: false });
    parts.push('## ' + HEADING_SEGMENT + '\n```yaml\n' + data + '```');
  }

  parts.push(
    `## ${HEADING_SOURCE_PROMPT}\n${doc.source_prompt.trim()}`.trimEnd()
  );
  parts.push(
    `## ${HEADING_VIBE_RECIPE}\n${doc.vibe_recipe.trim()}`.trimEnd()
  );
  parts.push(
    `## ${HEADING_TIMESTAMPS}\n${doc.timestamps.trim()}`.trimEnd()
  );

  for (const section of doc.custom_sections) {
    if (section.heading === '__preamble__') continue;
    parts.push(`## ${section.heading}\n${section.content.trim()}`.trimEnd());
  }

  return parts.join('\n\n') + '\n';
}
