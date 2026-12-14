import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { parseTimestampChips } from './timestamps.js';
import { formatMediaTime, parseClipRange } from './url-classifier.js';
import {
  type CardDocument, type MediaJob, type SegmentChange, type SegmentMatch, type VideoSegment,
  VisualBrewConflictError, VisualBrewError,
} from './types.js';

export function isVideoSegment(value: unknown, cardId: string): value is VideoSegment {
  if (!value || typeof value !== 'object') return false;
  const s = value as VideoSegment;
  return typeof s.id === 'string' && /^seg_[\w-]+$/.test(s.id) && s.card_id === cardId &&
    Number.isSafeInteger(s.start_ms) && Number.isSafeInteger(s.end_ms) &&
    s.start_ms >= 0 && s.end_ms > s.start_ms &&
    [s.note, s.borrow, s.avoid].every(v => typeof v === 'string') &&
    Array.isArray(s.tags) && s.tags.every(tag => typeof tag === 'string');
}

export function findSegment(doc: CardDocument, id: string): VideoSegment {
  const segment = doc.segments.find(s => s.id === id);
  if (!segment) {
    throw new VisualBrewError('SEGMENT_NOT_FOUND', '片段引用已失效，找不到标记 ' + id, {
      card_id: doc.frontmatter.id, segment_id: id,
    });
  }
  return segment;
}

export function changeSegments(doc: CardDocument, change: SegmentChange, duration: number | null) {
  const fm = doc.frontmatter;
  if (fm.type !== 'video') {
    throw new VisualBrewError('INVALID_ARGUMENT', '只能在视频卡上标记片段');
  }
  const previous = change.action === 'add' ? undefined : findSegment(doc, change.expected.id);
  // Search/resolve add display-only ranges. Compare the persisted fields only.
  if (change.action !== 'add' && previous && Object.keys(previous).some(key => {
    const field = key as keyof VideoSegment;
    return !isDeepStrictEqual(previous[field], change.expected[field]);
  })) {
    throw new VisualBrewConflictError({
      cardId: fm.id, latestCard: doc, actualRevision: fm.revision, actualRecipeHash: doc.recipe_hash,
      conflictingFields: ['segments.' + change.expected.id],
      message: '这条标记已被修改，请重新打开最新标记后再试。',
    });
  }
  if (change.action === 'delete') return doc.segments.filter(s => s !== previous);

  const draft = change.draft;
  const next = {
    ...previous, id: previous?.id ?? 'seg_' + randomUUID(), card_id: fm.id,
    start_ms: draft.start_ms, end_ms: draft.end_ms,
    note: draft.note ?? previous?.note ?? '',
    borrow: draft.borrow ?? previous?.borrow ?? '',
    avoid: draft.avoid ?? previous?.avoid ?? '',
    tags: draft.tags ?? previous?.tags ?? [],
  };
  if (!isVideoSegment(next, fm.id)) {
    throw new VisualBrewError('INVALID_ARGUMENT', '片段起点须非负，终点须晚于起点，精度为毫秒');
  }
  if (!duration || !Number.isFinite(duration)) {
    throw new VisualBrewError('DURATION_UNKNOWN', '尚未取得原件时长，请等待视频加载后重试');
  }
  if (next.end_ms / 1000 > duration) {
    throw new VisualBrewError('TIME_OUT_OF_RANGE', '结束时间超过本地原件时长 ' + formatMediaTime(duration));
  }
  next.note = next.note.trim();
  next.borrow = next.borrow.trim();
  next.avoid = next.avoid.trim();
  next.tags = [...new Set(next.tags.map(tag => tag.trim()).filter(Boolean))];
  return previous ? doc.segments.map(s => s === previous ? next : s) : [...doc.segments, next];
}

export function segmentTimes(start: number, end: number | null, source: Pick<MediaJob, 'video_mode' | 'clip_range'>) {
  const format = (offset: number) => formatMediaTime(offset + start / 1000) +
    (end === null ? '' : '-' + formatMediaTime(offset + end / 1000));
  const range = format(0);
  if (source.video_mode !== 'clip') return { range, source_range: range };
  try {
    if (source.clip_range) return { range, source_range: format(parseClipRange(source.clip_range).startSec) };
  } catch {
    // An old or hand-edited source offset must not prevent local playback.
  }
  return { range, source_range: null };
}

export function videoPositions(
  doc: CardDocument, job: MediaJob | null, chips = parseTimestampChips(doc.timestamps)
): SegmentMatch[] {
  const fm = doc.frontmatter;
  if (fm.type !== 'video') return [];
  const times = (s: { start_ms: number; end_ms: number | null }) =>
    segmentTimes(s.start_ms, s.end_ms, job ?? fm);
  return [
    ...doc.segments.map(s => ({ ...s, ...times(s) })),
    ...chips.map(s => ({
      id: null, card_id: fm.id, code: s.code, start_ms: s.start_ms, end_ms: s.end_ms,
      note: s.note, tags: [], borrow: '', avoid: '', ...times(s),
    })),
  ];
}
