import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { atomicWriteFileSync } from './fs-utils.js';
import { probeVideo } from './media/video.js';
import { findSegment, segmentTimes } from './segments.js';
import { type CardRecord, VisualBrewError } from './types.js';
import { parseClipRange } from './url-classifier.js';
import { resolveVisualTerm } from './visual-terms.js';

export interface BreakdownReview {
  description: string;
  correction: string;
  borrow: string;
  avoid: string;
}

export interface LessonContent {
  observation: string;
  term_id: string | null;
  // A descriptive title outside the glossary is local to this lesson.
  technique?: { zh: string; en?: string };
  evidence: string;
  basis: string;
  uncertainty: string;
  effect: string;
  suitable: string;
  unsuitable: string;
  description: string;
  suggestion?: string;
}

export interface BreakdownEntry extends LessonContent {
  start_ms: number;
  end_ms: number;
  id: string;
  range: string;
  source_range: string | null;
  segment_id: string | null;
  segment_bounds: { start_ms: number; end_ms: number } | null;
  has_audio: boolean | null;
  created_at: string;
  review: BreakdownReview | null;
}

interface Attempt {
  id: string;
  status: 'processing' | 'ready' | 'missing' | 'failed';
  error: string | null;
  start_ms: number;
  end_ms: number | null;
  range: string | null;
  segment_id: string | null;
  has_audio: boolean | null;
}

export interface VideoBreakdown {
  version: 1;
  card_id: string;
  latest: Attempt | null;
  entries: BreakdownEntry[];
}

export type BreakdownChange =
  | { action: 'start'; range?: string; segment?: string }
  | { action: 'finish'; run: string; entries: unknown }
  | { action: 'fail'; run: string; error: string }
  | { action: 'review'; id: string; expected: BreakdownReview | null; review: BreakdownReview };

function invalid(reason: string): never {
  throw new VisualBrewError('INVALID_BREAKDOWN', reason);
}

function nonempty(value: unknown): value is string {
  return typeof value === 'string' && !!value.trim();
}

function lesson(value: unknown) {
  const content = lessonContent(value);
  const { start_ms, end_ms } = value as BreakdownEntry;
  if (!Number.isSafeInteger(start_ms) || !Number.isSafeInteger(end_ms) ||
      start_ms < 0 || end_ms <= start_ms) invalid('请用本地原件的整数毫秒标明起止位置');
  return { start_ms, end_ms, ...content };
}

export function lessonContent(value: unknown): LessonContent {
  if (!value || typeof value !== 'object') invalid('讲解条目应为对象');
  const { observation, term_id, technique, evidence, basis, uncertainty,
    effect, suitable, unsuitable, description, suggestion } = value as LessonContent;
  if (term_id !== null && (!nonempty(term_id) || resolveVisualTerm(term_id)?.id !== term_id)) {
    invalid('请使用 vbrew terms 的术语 ID，证据不足或词表未收录时填 null');
  }
  if (technique !== undefined && (term_id !== null || !technique || !nonempty(technique.zh) ||
      (technique.en !== undefined && !nonempty(technique.en)))) {
    invalid('词表外的手法请填 term_id 为 null，并提供 technique.zh，可选 technique.en');
  }
  if (![observation, evidence, basis, uncertainty, effect, suitable, unsuitable, description].every(nonempty)
      || (suggestion !== undefined && typeof suggestion !== 'string')) {
    invalid('请填写画面变化、取样范围、依据、局限、效果、适用和不适用场景、创作描述');
  }
  // Only teaching fields are accepted from agents. IDs and reviews are local.
  return { observation, term_id,
    ...(technique ? { technique: { zh: technique.zh.trim(), ...(technique.en ? { en: technique.en.trim() } : {}) } } : {}),
    evidence, basis, uncertainty,
    effect, suitable, unsuitable, description, ...(suggestion ? { suggestion } : {}) };
}

export function validReview(value: BreakdownReview) {
  return value && nonempty(value.description) &&
    [value.correction, value.borrow, value.avoid].every(v => typeof v === 'string');
}

function file(record: CardRecord) {
  return path.join(record.paths.itemDir, 'breakdown.json');
}

// Reading this optional file is independent of card playback, indexing and capture.
export function readBreakdown(record: CardRecord): VideoBreakdown {
  const { id, type } = record.card.frontmatter;
  if (type !== 'video') invalid('仅视频支持保存视觉拆解');
  if (!fs.existsSync(file(record))) return { version: 1, card_id: id, latest: null, entries: [] };
  try {
    const data: VideoBreakdown = JSON.parse(fs.readFileSync(file(record), 'utf8'));
    if (data.version !== 1 || data.card_id !== id || !Array.isArray(data.entries) ||
        (data.latest !== null && (!nonempty(data.latest.id) ||
          !Number.isSafeInteger(data.latest.start_ms) || data.latest.start_ms < 0 ||
          (data.latest.end_ms !== null && (!Number.isSafeInteger(data.latest.end_ms) ||
            data.latest.end_ms <= data.latest.start_ms)) ||
          !['processing', 'ready', 'missing', 'failed'].includes(data.latest.status) ||
          (data.latest.error !== null && !nonempty(data.latest.error)) ||
          (data.latest.range !== null && !nonempty(data.latest.range))))) invalid('格式错误');
    for (const e of data.entries) {
      lesson(e);
      if (!nonempty(e.id) || !nonempty(e.range) || !nonempty(e.created_at) ||
          (e.source_range !== null && !nonempty(e.source_range)) ||
          (e.review !== null && !validReview(e.review))) invalid('条目格式错误');
    }
    return data;
  } catch {
    invalid('无法读取 breakdown.json，请检查文件格式。原文件已保留。');
  }
}

export async function inspectVideo(original: string | null) {
  if (!original) return null;
  try {
    return await probeVideo(original);
  } catch {
    // Older libraries may have a duration but no installed ffprobe.
    return null;
  }
}

export function writeBreakdown(record: CardRecord, change: BreakdownChange,
  probe: Awaited<ReturnType<typeof inspectVideo>>) {
  const data = readBreakdown(record);
  const { card, media_job, paths } = record;
  if (change.action === 'start') {
    if (change.range !== undefined && change.segment !== undefined) invalid('请选择区间或收藏片段之一');
    const mark = change.segment !== undefined ? findSegment(card, change.segment) : null;
    const range = change.range !== undefined ? parseClipRange(change.range) : null;
    const duration = probe?.durationSec ?? card.frontmatter.duration_sec;
    const start_ms = mark?.start_ms ?? (range ? Math.round(range.startSec * 1000) : 0);
    const end_ms = mark?.end_ms ?? (range ? Math.round(range.endSec * 1000) :
      duration ? Math.floor(duration * 1000 + 1e-8) : null);
    if (end_ms !== null && (end_ms <= start_ms || (duration && end_ms / 1000 > duration))) {
      invalid('拆解区间须在本地原件时长内，精度为毫秒');
    }
    const error = !paths.original ? '本地原件缺失，请先补做媒体' :
      !duration ? '无法核实原件时长，请检查视频和 ffprobe' : null;
    data.latest = {
      id: randomUUID(), status: error ? 'missing' : 'processing', error,
      start_ms, end_ms, range: range || mark ? segmentTimes(start_ms, end_ms, media_job).range : null,
      segment_id: mark?.id ?? null, has_audio: probe?.hasAudio ?? null,
    };
  } else if (change.action === 'review') {
    const entry = data.entries.find(e => e.id === change.id);
    if (!entry || !isDeepStrictEqual(entry.review, change.expected)) {
      invalid('这条讲解的个人修改已更新，请重新读取后再试');
    }
    if (!validReview(change.review)) invalid('请填写创作描述，取舍和纠错可留空');
    entry.review = change.review;
  } else {
    const run = data.latest;
    if (!run || run.status !== 'processing' || run.id !== change.run || !run.end_ms) {
      invalid('拆解任务已结束或已被新任务替代，请重新读取状态');
    }
    if (change.action === 'fail') {
      if (!nonempty(change.error)) invalid('请说明失败原因');
      run.status = 'failed';
      run.error = change.error;
    } else if (!paths.original) {
      run.status = 'missing';
      run.error = '原件已移除，请补做媒体后重试';
    } else {
      if (!Array.isArray(change.entries) || !change.entries.length) invalid('请提交非空讲解数组');
      const end = run.end_ms;
      const created_at = new Date().toISOString();
      const entries = change.entries.map(value => {
        const entry = lesson(value);
        if (entry.start_ms < run.start_ms || entry.end_ms > end) invalid('讲解超出指定的本地区间');
        return {
          ...entry, ...segmentTimes(entry.start_ms, entry.end_ms, media_job),
          id: randomUUID(), segment_id: run.segment_id,
          segment_bounds: run.segment_id ? { start_ms: run.start_ms, end_ms: end } : null,
          has_audio: run.has_audio, created_at, review: null,
        };
      });
      // Keep earlier attempts and user corrections independently, even on overlapping ranges.
      data.entries.unshift(...entries);
      run.status = 'ready';
    }
  }
  atomicWriteFileSync(file(record), JSON.stringify(data, null, 2) + '\n');
  return data;
}
