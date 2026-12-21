import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { lessonContent, validReview, type BreakdownReview, type LessonContent } from './breakdown.js';
import { atomicWriteFileSync, sha256Hex } from './fs-utils.js';
import { type CardRecord, VisualBrewError } from './types.js';
import { resolveVisualTerm } from './visual-terms.js';

// Integer ten-thousandths of paths.original, independent of zoom and window size.
export interface RegionRect { x: number; y: number; width: number; height: number }
export function validRect(r: RegionRect) {
  return r && [r.x, r.y, r.width, r.height].every(Number.isSafeInteger) &&
    r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0 &&
    r.x + r.width <= 10000 && r.y + r.height <= 10000;
}

export interface RegionEntry extends LessonContent {
  id: string;
  rect: RegionRect;
  name: string;
  original_hash: string;
  created_at: string;
  review: BreakdownReview | null;
}
export interface RegionBreakdown {
  card_id: string;
  original_hash: string | null;
  entries: RegionEntry[];
}
export type RegionChange =
  | { action: 'append'; original_hash: string; entries: unknown }
  | { action: 'review'; id: string; expected: BreakdownReview | null; review: BreakdownReview };

export interface RegionMatch {
  id: string;
  rect: RegionRect;
  name: string;
  term_id: string | null;
  note: string;
  borrow: string;
  avoid: string;
}

function invalid(reason: string): never {
  throw new VisualBrewError('INVALID_REGION', reason);
}

function draft(raw: unknown) {
  const content = lessonContent(raw);
  const { name, rect } = raw as RegionEntry;
  if (typeof name !== 'string' || !name.trim() || !validRect(rect)) {
    invalid('请填写区域名称和相对于原图的万分比坐标，宽高为正整数，不能超出原图');
  }
  const { x, y, width, height } = rect;
  return { ...content, name: name.trim(), rect: { x, y, width, height } };
}

export function readRegionEntries(dir: string, id: string): RegionEntry[] {
  const file = path.join(dir, 'regions.json');
  if (!fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.version !== 1 || data.card_id !== id || !Array.isArray(data.entries)) invalid('格式错误');
    const ids = new Set<string>();
    return data.entries.map((e: RegionEntry) => {
      if (typeof e.id !== 'string' || !e.id || ids.has(e.id) || typeof e.created_at !== 'string' ||
          !/^[a-f0-9]{64}$/.test(e.original_hash) || (e.review !== null && !validReview(e.review))) {
        invalid('条目错误');
      }
      ids.add(e.id);
      return { ...draft(e), id: e.id, original_hash: e.original_hash, created_at: e.created_at, review: e.review };
    });
  } catch {
    invalid('无法读取 regions.json，请检查格式。原文件已保留。');
  }
}

export function readRegions(record: CardRecord): RegionBreakdown {
  const { id, type } = record.card.frontmatter;
  if (type !== 'image' && type !== 'web') invalid('仅网页和图片支持区域讲解');
  const entries = readRegionEntries(record.paths.itemDir, id);
  const original = record.paths.original;
  return { card_id: id, entries, original_hash: original ? sha256Hex(fs.readFileSync(original)) : null };
}

export function writeRegions(record: CardRecord, change: RegionChange) {
  const data = readRegions(record);
  if (change.action === 'review') {
    const entry = data.entries.find(e => e.id === change.id);
    if (!entry || !isDeepStrictEqual(entry.review, change.expected)) invalid('个人修改已更新，请重新读取');
    if (!validReview(change.review)) invalid('请填写创作描述');
    entry.review = change.review;
  } else {
    const { original_hash } = data;
    if (!original_hash || original_hash !== change.original_hash) invalid('本地原件缺失或已更换，请重新核对区域');
    if (!Array.isArray(change.entries) || !change.entries.length) invalid('请提交非空区域讲解数组');
    const created_at = new Date().toISOString();
    const entries = change.entries.map(value => ({
      ...draft(value), id: randomUUID(), original_hash, created_at, review: null,
    }));
    data.entries.unshift(...entries);
  }
  atomicWriteFileSync(path.join(record.paths.itemDir, 'regions.json'),
    JSON.stringify({ version: 1, card_id: data.card_id, entries: data.entries }, null, 2) + '\n');
  return data;
}

export function regionPositions(dir: string, id: string): RegionMatch[] {
  try {
    return readRegionEntries(dir, id).map(e => {
      const label = e.term_id ? resolveVisualTerm(e.term_id) : e.technique;
      return {
        id: e.id, rect: e.rect, name: e.name, term_id: e.term_id,
        note: [e.name, label?.zh, label?.en, e.observation, e.effect, e.basis,
          e.review?.description ?? e.description, e.review?.correction].filter(Boolean).join(' · '),
        borrow: e.review?.borrow ?? '', avoid: e.review?.avoid ?? '',
      };
    });
  } catch {
    // A broken optional sidecar must not exclude the parent card from search.
    return [];
  }
}
