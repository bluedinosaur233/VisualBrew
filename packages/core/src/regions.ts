import fs from 'node:fs';
import path from 'node:path';
import { sha256Hex } from './fs-utils.js';
import type { CardRecord } from './types.js';
import { resolveVisualTerm } from './visual-terms.js';

// Integer ten-thousandths of paths.original, independent of zoom and window size.
export interface RegionRect { x: number; y: number; width: number; height: number }
export function validRect(r: RegionRect) {
  return r && [r.x, r.y, r.width, r.height].every(Number.isSafeInteger) &&
    r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0 &&
    r.x + r.width <= 10000 && r.y + r.height <= 10000;
}

// Only read the fields needed to display an existing region lesson.
interface RegionEvidence {
  rect: RegionRect;
  name: string;
  term_id: string | null;
  original_hash: string;
  description: string;
  review: { description: string; correction: string } | null;
}

export function readRegions(record: CardRecord) {
  const { paths, card } = record;
  const file = path.join(paths.itemDir, 'regions.json');
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (data.version !== 1 || data.card_id !== card.frontmatter.id || !Array.isArray(data.entries)) {
    throw new Error('区域讲解格式错误');
  }
  const entries: RegionEvidence[] = data.entries.filter((e: RegionEvidence) =>
    e && validRect(e.rect) && typeof e.term_id === 'string' && resolveVisualTerm(e.term_id)?.id === e.term_id &&
    typeof e.name === 'string' && typeof e.description === 'string' && /^[a-f0-9]{64}$/.test(e.original_hash) &&
    (e.review === null || (typeof e.review?.description === 'string' && typeof e.review.correction === 'string')));
  return { entries, original_hash: paths.original ? sha256Hex(fs.readFileSync(paths.original)) : null };
}
