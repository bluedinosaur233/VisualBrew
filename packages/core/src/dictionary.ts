import fs from 'node:fs';
import path from 'node:path';
import { readBreakdown } from './breakdown.js';
import { atomicWriteFileSync, sha256Hex } from './fs-utils.js';
import type { VisualBrewCore } from './operations.js';
import { getItemsRootDir, getLibraryMetaDir } from './paths.js';
import { readRegions, validRect, type RegionMatch, type RegionRect } from './regions.js';
import { segmentTimes, videoPositions } from './segments.js';
import { type CardRecord, type CardType, VisualBrewError } from './types.js';
import { getRejectedConceptIds, resolveSegmentConcepts, resolveVisualTerm } from './visual-terms.js';

export type CasePosition =
  | { kind: 'card' }
  | { kind: 'video'; start_ms: number; end_ms: number | null; segment_id: string | null }
  | { kind: 'region'; rect: RegionRect };

type Status = 'confirmed' | 'pending' | 'rejected';
interface Reference {
  key: string;
  card_id: string;
  term_id: string;
  title: string;
  position: CasePosition;
  label: string;
  note: string;
}
export interface VisualCase extends Reference {
  type: CardType;
  original: string | null;
  status: Status;
  unavailable: string | null;
  cardRejected: boolean;
  manualRegion?: boolean;
  replacement?: string;
  correctedFrom?: string;
}
interface Region {
  card_id: string;
  term_id: string;
  rect: RegionRect;
  note: string;
}
interface PersonalTerm { favorite: boolean; note: string }
interface Decision {
  status: Status;
  // A corrected term is valid only while the original evidence still exists.
  correction?: { from: string; term_id: string };
}
interface PersonalData {
  version: 1;
  terms: Record<string, PersonalTerm>;
  decisions: Record<string, Decision>;
  regions: (Region & { original_hash: string })[];
}
export interface VisualDictionary {
  terms: PersonalData['terms'];
  cases: VisualCase[];
  board: Reference[];
  warnings: string[];
}

export type DictionaryChange =
  | { action: 'favorite'; term_id: string; value: boolean }
  | { action: 'note'; term_id: string; value: string; expected: string }
  | { action: 'review'; key: string; status: Status; replaceWith?: string }
  | { action: 'region'; region: Region }
  | { action: 'removeRegion'; key: string }
  | { action: 'board'; key: string; add: boolean };

type Library = Pick<VisualBrewCore, 'libraryPath' | 'get'>;

function invalid(message: string): never {
  throw new VisualBrewError('INVALID_DICTIONARY', message);
}

function checkTerm(id: string) {
  if (!id || resolveVisualTerm(id)?.id !== id) invalid('请选择词表中的概念');
}

function checkCardId(id: string) {
  if (typeof id !== 'string' || !id || /[\\/]/.test(id) || id === '..' || id === '.') invalid('卡片 ID 无效');
}

function regionKey(r: Region) {
  return caseKey(r.card_id, { kind: 'region', rect: r.rect }, r.term_id);
}

function caseKey(card: string, pos: CasePosition, term: string) {
  const coords = pos.kind === 'video' ? [pos.start_ms, pos.end_ms] :
    pos.kind === 'region' ? [pos.rect.x, pos.rect.y, pos.rect.width, pos.rect.height] : [];
  return JSON.stringify([card, pos.kind, ...coords, term]);
}

function personalFile(lib: Pick<Library, 'libraryPath'>) {
  return path.join(getLibraryMetaDir(lib.libraryPath), 'dictionary.json');
}
function boardFile(lib: Library) {
  return path.join(lib.libraryPath, 'boards', 'default.json');
}

function readPersonal(lib: Pick<Library, 'libraryPath'>): PersonalData {
  const file = personalFile(lib);
  if (!fs.existsSync(file)) return { version: 1, terms: {}, decisions: {}, regions: [] };
  try {
    const data: PersonalData = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.version === 1 && data.terms && typeof data.terms === 'object' && !Array.isArray(data.terms) &&
        data.decisions && typeof data.decisions === 'object' && !Array.isArray(data.decisions) &&
        Object.values(data.terms).every(t => typeof t.note === 'string' && typeof t.favorite === 'boolean') &&
        Object.values(data.decisions).every(d => ['confirmed', 'pending', 'rejected'].includes(d.status) &&
          (!d.correction || (typeof d.correction.from === 'string' && typeof d.correction.term_id === 'string'))) &&
        Array.isArray(data.regions) && data.regions.every(r => validRect(r.rect) && typeof r.note === 'string' && typeof r.original_hash === 'string' &&
          typeof r.term_id === 'string' && typeof r.card_id === 'string')) return data;
  } catch { /* Never overwrite an unreadable file. */ }
  return invalid('无法读取 dictionary.json，原文件已保留');
}

// Apply the current decisions once per search, without rereading every card or hashing media.
export function regionTermResolver(libraryPath: string) {
  let decisions: PersonalData['decisions'];
  try { decisions = readPersonal({ libraryPath }).decisions; }
  catch { decisions = {}; }
  const replacements = new Map<string, string>();
  for (const d of Object.values(decisions)) {
    if (d.status === 'confirmed' && d.correction) replacements.set(d.correction.from, d.correction.term_id);
  }
  return (cardId: string, region: RegionMatch) => {
    if (!region.term_id) return;
    const key = caseKey(cardId, { kind: 'region', rect: region.rect }, region.term_id);
    if (decisions[key]?.status === 'rejected' || replacements.has(key)) {
      region.term_id = replacements.get(key) ?? null;
    }
  };
}

function readBoard(lib: Library): Reference[] {
  const file = boardFile(lib);
  if (!fs.existsSync(file)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.version === 1 && Array.isArray(data.items) && data.items.every((r: Reference) =>
      [r.key, r.card_id, r.term_id, r.title, r.label, r.note].every(s => typeof s === 'string'))) return data.items;
  } catch { /* Keep personal notes readable even if the board was edited externally. */ }
  return invalid('无法读取 boards/default.json，原文件已保留');
}

function cardCases(record: CardRecord, data: PersonalData, warnings: string[]) {
  const { card, media_job, paths } = record;
  const fm = card.frontmatter;
  const rejected = getRejectedConceptIds(fm.concept_reviews);
  const cases = new Map<string, VisualCase>();
  const collect = (term_id: string, position: CasePosition, note: string, status: Status = 'pending') => {
    const key = caseKey(fm.id, position, term_id);
    const previous = cases.get(key);
    if (previous) {
      if (note && !previous.note.includes(note)) previous.note = [previous.note, note].filter(Boolean).join(' · ');
      return;
    }
    const label = position.kind === 'video'
      ? segmentTimes(position.start_ms, position.end_ms, media_job).range
      : position.kind === 'region' ? '选区 · 距顶部 ' + Math.round(position.rect.y / 100) + '%' : '整张卡片';
    const outOfRange = position.kind === 'video' && fm.duration_sec != null &&
      (position.start_ms >= fm.duration_sec * 1000 || (position.end_ms ?? 0) > fm.duration_sec * 1000);
    cases.set(key, {
      key, term_id, position, note, label, title: fm.title, card_id: fm.id, type: fm.type,
      original: paths.original,
      unavailable: !paths.original ? '本地原件缺失' : outOfRange ? '超出原件时长' : null,
      cardRejected: rejected.has(term_id),
      status,
    });
  };

  // A kept candidate is still a suggestion. Only a dictionary decision verifies it.
  for (const name of [...fm.candidate_concepts, ...rejected]) {
    const term = resolveVisualTerm(name);
    if (term) collect(term.id, { kind: 'card' }, fm.user_note || fm.plain_memory);
  }
  for (const term of resolveSegmentConcepts({
    tags: fm.tags, note: fm.user_note, borrow: fm.plain_memory, avoid: '',
  })) collect(term.id, { kind: 'card' }, fm.user_note || fm.plain_memory || term.matched_text);

  for (const s of videoPositions(card, media_job)) {
    for (const term of resolveSegmentConcepts(s)) {
      collect(term.id, { kind: 'video', start_ms: s.start_ms, end_ms: s.end_ms, segment_id: s.id },
        [s.note, s.borrow].filter(Boolean).join(' · ') || term.matched_text);
    }
  }
  if (fm.type === 'video') {
    try {
      for (const e of readBreakdown(record).entries) {
        if (!e.term_id) continue;
        if (e.segment_id && !card.segments.some(s => s.id === e.segment_id &&
          s.start_ms === e.segment_bounds?.start_ms && s.end_ms === e.segment_bounds.end_ms)) continue;
        collect(e.term_id, { kind: 'video', start_ms: e.start_ms, end_ms: e.end_ms, segment_id: null },
          [e.observation, e.effect, e.review?.correction].filter(Boolean).join(' · '));
      }
    } catch {
      warnings.push(fm.title + ' 的拆解记录无法读取');
    }
  }
  if (fm.type === 'web' || fm.type === 'image') {
    let hash: string | null = null;
    if (fs.existsSync(path.join(paths.itemDir, 'regions.json'))) {
      try {
        const { entries, original_hash } = readRegions(record);
        hash = original_hash;
        // Keep notes for a replaced original, but prefer live evidence at the same coordinates.
        const staleEntries = [];
        for (const e of entries) {
          if (!e.term_id) continue;
          if (original_hash && original_hash !== e.original_hash) {
            staleEntries.push(e);
            continue;
          }
          collect(e.term_id, { kind: 'region', rect: e.rect },
            [e.name, e.review?.description ?? e.description, e.review?.correction].filter(Boolean).join(' · '));
        }
        for (const e of staleEntries) {
          const position = { kind: 'region', rect: e.rect } as const;
          const key = caseKey(fm.id, position, e.term_id!);
          if (cases.has(key)) continue;
          collect(e.term_id!, position, e.review?.description ?? e.description);
          cases.get(key)!.unavailable = '原件已更换';
        }
      } catch {
        warnings.push(fm.title + ' 的区域讲解无法读取');
      }
    }
    for (const r of data.regions) {
      if (r.card_id !== fm.id) continue;
      if (paths.original) hash ??= sha256Hex(fs.readFileSync(paths.original));
      const key = regionKey(r);
      const stale = hash && hash !== r.original_hash;
      if (stale && cases.has(key)) continue;
      if (!stale && cases.get(key)?.unavailable === '原件已更换') cases.delete(key);
      collect(r.term_id, { kind: 'region', rect: r.rect }, r.note, 'confirmed');
      const item = cases.get(key)!;
      item.manualRegion = true;
      if (stale) item.unavailable = '原件已更换';
    }
  }

  // Resolve corrections against live sources before applying decisions to the merged rows.
  for (const [key, decision] of Object.entries(data.decisions)) {
    if (!decision.correction) continue;
    const origin = cases.get(decision.correction.from);
    if (!origin || key !== caseKey(fm.id, origin.position, decision.correction.term_id)) continue;
    if (!cases.has(key)) {
      const term_id = decision.correction.term_id;
      cases.set(key, { ...origin, key, term_id, correctedFrom: origin.term_id,
        replacement: undefined, cardRejected: rejected.has(term_id) });
    }
    if (decision.status === 'confirmed' && !cases.get(key)?.cardRejected && origin.key !== key) {
      origin.replacement = decision.correction.term_id;
    }
  }
  for (const item of cases.values()) {
    item.status = item.cardRejected ? 'rejected' : data.decisions[item.key]?.status ?? item.status;
    if (item.status !== 'rejected') delete item.replacement;
  }
  return [...cases.values()];
}

export function readDictionary(lib: Library, cardId?: string): VisualDictionary {
  const data = readPersonal(lib);
  const warnings: string[] = [];
  const cases: VisualCase[] = [];
  if (cardId !== undefined) checkCardId(cardId);
  const ids = cardId ? [cardId] : fs.readdirSync(getItemsRootDir(lib.libraryPath), { withFileTypes: true })
    .filter(entry => entry.isDirectory()).map(entry => entry.name);
  for (const id of ids) {
    try {
      cases.push(...cardCases(lib.get(id), data, warnings));
    } catch {
      warnings.push(id + ' 的卡片无法读取');
    }
  }
  let board: Reference[] = [];
  try { board = readBoard(lib); } catch (e) { warnings.push((e as Error).message); }
  return { terms: data.terms, cases, board, warnings };
}

export function writeDictionary(lib: Library, change: DictionaryChange) {
  const data = readPersonal(lib);
  const lookup = (key: string) => {
    const [id] = JSON.parse(key);
    checkCardId(id);
    const item = cardCases(lib.get(id), data, []).find(c => c.key === key);
    if (!item) invalid('案例已失效，请刷新词典');
    return item;
  };
  switch (change.action) {
    case 'favorite':
    case 'note': {
      checkTerm(change.term_id);
      const term = data.terms[change.term_id] ??= { favorite: false, note: '' };
      if (change.action === 'favorite') {
        if (typeof change.value !== 'boolean') invalid('收藏状态无效');
        term.favorite = change.value;
      } else {
        if (typeof change.value !== 'string' || term.note !== change.expected) invalid('个人解释已更新，请刷新词典');
        term.note = change.value;
      }
      break;
    }
    case 'region': {
      const r = change.region;
      checkTerm(r.term_id);
      checkCardId(r.card_id);
      if (!validRect(r.rect) || typeof r.note !== 'string') invalid('选区无效');
      const record = lib.get(r.card_id);
      if (!['web', 'image'].includes(record.card.frontmatter.type) || !record.paths.original) {
        invalid('请在网页长图或图片原件上标记');
      }
      if (getRejectedConceptIds(record.card.frontmatter.concept_reviews).has(r.term_id)) {
        invalid('请先在原卡恢复已驳回的概念');
      }
      const key = regionKey(r);
      data.regions = data.regions.filter(old => regionKey(old) !== key);
      data.regions.push({ ...r, original_hash: sha256Hex(fs.readFileSync(record.paths.original)) });
      data.decisions[key] = { status: 'confirmed' };
      break;
    }
    case 'removeRegion': {
      const item = lookup(change.key);
      const key = data.decisions[item.key]?.correction?.from ?? item.key;
      if (!item.manualRegion) invalid('只能删除手动区域标记');
      data.regions = data.regions.filter(r => regionKey(r) !== key);
      delete data.decisions[key];
      for (const [id, d] of Object.entries(data.decisions)) {
        if (d.correction?.from === key) delete data.decisions[id];
      }
      break;
    }
    case 'review': {
      const item = lookup(change.key);
      if (!['confirmed', 'pending', 'rejected'].includes(change.status) || item.cardRejected) {
        invalid('请先在原卡恢复已驳回的概念');
      }
      if (change.replaceWith !== undefined) {
        checkTerm(change.replaceWith);
        const key = caseKey(item.card_id, item.position, change.replaceWith);
        if (key === change.key || change.status !== 'rejected') invalid('请选择其他概念');
        const rejected = getRejectedConceptIds(lib.get(item.card_id).card.frontmatter.concept_reviews);
        if (rejected.has(change.replaceWith)) invalid('请先在原卡恢复已驳回的概念');
        const from = data.decisions[item.key]?.correction?.from ?? item.key;
        data.decisions[key] = key === from ? { status: 'confirmed' } :
          { status: 'confirmed', correction: { from, term_id: change.replaceWith } };
      }
      data.decisions[change.key] = { ...data.decisions[change.key], status: change.status };
      break;
    }
    case 'board': {
      const items = readBoard(lib).filter(r => r.key !== change.key);
      if (change.add) {
        const item = lookup(change.key);
        if (item.unavailable || item.status !== 'confirmed') invalid('只能加入原件可用的已确认案例');
        const { key, card_id, term_id, position, label, note, title } = item;
        items.push({ key, card_id, term_id, position, label, note, title });
      }
      atomicWriteFileSync(boardFile(lib), JSON.stringify({ version: 1, items }, null, 2) + '\n');
      return;
    }
    default: invalid('不支持的词典操作');
  }
  atomicWriteFileSync(personalFile(lib), JSON.stringify(data, null, 2) + '\n');
}
