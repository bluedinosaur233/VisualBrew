import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type {
  CardDocument,
  CardStatus,
  CardSummary,
  CardType,
  ColorFamily,
  MediaJob,
  MediaStepName,
  MediaStepStatus,
  SearchOptions,
  SegmentMatch,
  SourcePlatform,
  SyncIndexOptions,
  SyncIndexResult,
  VideoMode,
  VisualSource,
} from './types.js';
import { normalizeColorFamily } from './colors.js';
import { resolveVisualTerm } from './visual-terms.js';
import { parseCardMarkdown } from './card-markdown.js';
import { videoPositions } from './segments.js';
import { splitTimestampNotes } from './timestamps.js';
import { getMediaStateSummary, readMediaJob } from './media-job.js';
import {
  ensureLibraryStructure,
  getItemsRootDir,
  getLibraryIndexDbPath,
  resolveCardMediaPaths,
} from './paths.js';

const SCHEMA_VERSION = '2';

interface CardDbRow {
  id: string;
  title: string;
  type: string;
  visual_source: string | null;
  video_mode: string | null;
  clip_range: string | null;
  status: string;
  source_url: string | null;
  source_platform: string;
  created_at: string;
  updated_at: string;
  revision: number;
  duration_sec: number | null;
  dominant_colors_json: string;
  color_families_json: string;
  tags_json: string;
  mood_json: string;
  candidate_concepts_json: string;
  user_note: string;
  plain_memory: string;
  has_source_prompt: number;
  has_vibe_recipe: number;
  source_prompt: string;
  vibe_recipe: string;
  timestamps_text: string;
  positions_json: string;
  extra_body: string;
  recipe_hash: string;
  card_mtime_ms: number;
  card_content_hash: string;
  media_summary_json: string;
  media_job_mtime_ms: number | null;
}

export class IndexDatabase {
  private readonly libraryPath: string;
  private readonly dbPath: string;
  private db: DatabaseSync | null = null;
  private lastSyncAtMs = 0;

  constructor(libraryPath: string) {
    this.libraryPath = libraryPath;
    this.dbPath = getLibraryIndexDbPath(libraryPath);
  }

  private ensureOpen(): DatabaseSync {
    if (this.db) {
      // Handle the case where index.sqlite was deleted externally while open
      if (!fs.existsSync(this.dbPath)) {
        this.close();
      } else {
        return this.db;
      }
    }

    ensureLibraryStructure(this.libraryPath);
    const db = new DatabaseSync(this.dbPath);
    db.exec('PRAGMA journal_mode = WAL;');
    db.exec('PRAGMA busy_timeout = 5000;');
    db.exec('PRAGMA synchronous = NORMAL;');
    db.exec('PRAGMA foreign_keys = ON;');
    this.initSchema(db);
    this.db = db;
    return db;
  }

  private initSchema(db: DatabaseSync): void {
    db.exec(`
      CREATE TABLE IF NOT EXISTS meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cards (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        type TEXT NOT NULL,
        visual_source TEXT,
        video_mode TEXT,
        clip_range TEXT,
        status TEXT NOT NULL,
        source_url TEXT,
        source_platform TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        revision INTEGER NOT NULL,
        duration_sec REAL,
        dominant_colors_json TEXT NOT NULL,
        color_families_json TEXT NOT NULL,
        tags_json TEXT NOT NULL,
        mood_json TEXT NOT NULL,
        candidate_concepts_json TEXT NOT NULL DEFAULT '[]',
        user_note TEXT NOT NULL,
        plain_memory TEXT NOT NULL,
        has_source_prompt INTEGER NOT NULL,
        has_vibe_recipe INTEGER NOT NULL,
        source_prompt TEXT NOT NULL,
        vibe_recipe TEXT NOT NULL,
        timestamps_text TEXT NOT NULL,
        positions_json TEXT NOT NULL DEFAULT '[]',
        extra_body TEXT NOT NULL,
        recipe_hash TEXT NOT NULL,
        card_mtime_ms REAL NOT NULL,
        card_content_hash TEXT NOT NULL,
        media_summary_json TEXT NOT NULL,
        media_job_mtime_ms REAL
      );

      CREATE TABLE IF NOT EXISTS card_tags (
        card_id TEXT NOT NULL,
        tag TEXT NOT NULL,
        tag_lower TEXT NOT NULL,
        PRIMARY KEY (card_id, tag_lower),
        FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS card_colors (
        card_id TEXT NOT NULL,
        color_family TEXT NOT NULL,
        PRIMARY KEY (card_id, color_family),
        FOREIGN KEY (card_id) REFERENCES cards(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_cards_status ON cards(status);
      CREATE INDEX IF NOT EXISTS idx_cards_type ON cards(type);
      CREATE INDEX IF NOT EXISTS idx_cards_updated ON cards(updated_at DESC);
      CREATE INDEX IF NOT EXISTS idx_card_tags_lower ON card_tags(tag_lower);
      CREATE INDEX IF NOT EXISTS idx_card_colors_family ON card_colors(color_family);
    `);

    const cols = db.prepare('PRAGMA table_info(cards)').all() as Array<{
      name: string;
    }>;
    if (!cols.some((c) => c.name === 'visual_source')) {
      db.exec('ALTER TABLE cards ADD COLUMN visual_source TEXT;');
    }
    if (!cols.some((c) => c.name === 'candidate_concepts_json')) {
      db.exec(
        "ALTER TABLE cards ADD COLUMN candidate_concepts_json TEXT NOT NULL DEFAULT '[]';"
      );
    }
    const hasPositions = cols.some(c => c.name === 'positions_json');
    if (!hasPositions) {
      db.exec("ALTER TABLE cards ADD COLUMN positions_json TEXT NOT NULL DEFAULT '[]';");
    }
    db.exec(
      'CREATE INDEX IF NOT EXISTS idx_cards_visual_source ON cards(visual_source);'
    );

    const row = db
      .prepare('SELECT value FROM meta WHERE key = ?')
      .get('schema_version') as { value: string } | undefined;
    // Refresh legacy timecodes and remove timed notes from card-wide text.
    if (!hasPositions || row?.value === '1') {
      db.exec("UPDATE cards SET card_mtime_ms = 0 WHERE type = 'video'");
    }
    if (!row || row.value === '1') {
      db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(
        'schema_version',
        SCHEMA_VERSION
      );
    }
  }

  close(): void {
    if (this.db) {
      try {
        this.db.close();
      } catch {
        // Ignore close errors
      }
      this.db = null;
    }
  }

  upsertCard(
    doc: CardDocument,
    mediaJob: MediaJob | null,
    cardMtimeMs: number,
    mediaJobMtimeMs: number | null
  ): void {
    const db = this.ensureOpen();
    const fm = doc.frontmatter;
    const extraBody = doc.custom_sections
      .map((s) => `${s.heading === '__preamble__' ? '' : s.heading}\n${s.content}`)
      .join('\n\n')
      .trim();

    const mediaSummary = getMediaStateSummary(mediaJob);
    // Only untimed notes describe the whole card. Each timed line has its own
    // search position, just like a saved segment.
    const notes = fm.type === 'video' ? splitTimestampNotes(doc.timestamps) : null;

    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(`
        INSERT OR REPLACE INTO cards (
          id, title, type, visual_source, video_mode, clip_range, status, source_url, source_platform,
          created_at, updated_at, revision, duration_sec,
          dominant_colors_json, color_families_json, tags_json, mood_json, candidate_concepts_json,
          user_note, plain_memory, has_source_prompt, has_vibe_recipe,
          source_prompt, vibe_recipe, timestamps_text, positions_json, extra_body,
          recipe_hash, card_mtime_ms, card_content_hash,
          media_summary_json, media_job_mtime_ms
        ) VALUES (
          ?, ?, ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?,
          ?, ?
        )
      `).run(
        fm.id,
        fm.title,
        fm.type,
        fm.visual_source ?? null,
        fm.video_mode,
        fm.clip_range,
        fm.status,
        fm.source_url,
        fm.source_platform,
        fm.created_at,
        fm.updated_at,
        fm.revision,
        fm.duration_sec,
        JSON.stringify(fm.dominant_colors),
        JSON.stringify(fm.color_families),
        JSON.stringify(fm.tags),
        JSON.stringify(fm.mood),
        JSON.stringify(fm.candidate_concepts),
        fm.user_note,
        fm.plain_memory,
        fm.has_source_prompt ? 1 : 0,
        fm.has_vibe_recipe ? 1 : 0,
        doc.source_prompt,
        doc.vibe_recipe,
        notes?.untimed ?? doc.timestamps,
        JSON.stringify(notes ? videoPositions(doc, mediaJob, notes.chips) : []),
        extraBody,
        doc.recipe_hash,
        cardMtimeMs,
        doc.content_hash,
        JSON.stringify(mediaSummary),
        mediaJobMtimeMs
      );

      db.prepare('DELETE FROM card_tags WHERE card_id = ?').run(fm.id);
      const insertTag = db.prepare(
        'INSERT OR IGNORE INTO card_tags (card_id, tag, tag_lower) VALUES (?, ?, ?)'
      );
      for (const tag of [...fm.tags, ...doc.segments.flatMap(s => s.tags)]) {
        const cleaned = tag.trim();
        if (cleaned) {
          insertTag.run(fm.id, cleaned, cleaned.toLowerCase());
        }
      }

      db.prepare('DELETE FROM card_colors WHERE card_id = ?').run(fm.id);
      const insertColor = db.prepare(
        'INSERT OR IGNORE INTO card_colors (card_id, color_family) VALUES (?, ?)'
      );
      for (const family of fm.color_families) {
        insertColor.run(fm.id, family);
      }

      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      throw err;
    }
  }

  deleteCard(cardId: string): void {
    const db = this.ensureOpen();
    db.prepare('DELETE FROM cards WHERE id = ?').run(cardId);
  }

  syncIndex(options: SyncIndexOptions = {}): SyncIndexResult {
    const start = Date.now();
    const dbExists = fs.existsSync(this.dbPath);
    const isFull = Boolean(options.full) || !dbExists;

    if (
      !isFull &&
      options.minIntervalMs &&
      options.minIntervalMs > 0 &&
      this.lastSyncAtMs > 0 &&
      start - this.lastSyncAtMs < options.minIntervalMs
    ) {
      const db = this.ensureOpen();
      const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM cards').get() as {
        cnt: number;
      };
      return {
        mode: 'incremental',
        indexed: 0,
        updated: 0,
        removed: 0,
        total: Number(totalRow.cnt),
        duration_ms: Date.now() - start,
      };
    }

    if (isFull) {
      // Full rebuild: clear existing rows cleanly (or recreate deleted DB)
      const db = this.ensureOpen();
      db.exec('BEGIN IMMEDIATE');
      try {
        db.exec('DELETE FROM card_tags; DELETE FROM card_colors; DELETE FROM cards;');
        db.exec('COMMIT');
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    }

    const db = this.ensureOpen();
    const itemsDir = getItemsRootDir(this.libraryPath);
    const existingRows = new Map<
      string,
      { card_mtime_ms: number; media_job_mtime_ms: number | null }
    >();

    if (!isFull) {
      const rows = db
        .prepare('SELECT id, card_mtime_ms, media_job_mtime_ms FROM cards')
        .all() as Array<{
        id: string;
        card_mtime_ms: number;
        media_job_mtime_ms: number | null;
      }>;
      for (const r of rows) {
        existingRows.set(r.id, {
          card_mtime_ms: r.card_mtime_ms,
          media_job_mtime_ms: r.media_job_mtime_ms,
        });
      }
    }

    const diskIds = new Set<string>();
    let indexed = 0;
    let updated = 0;
    let removed = 0;

    if (fs.existsSync(itemsDir)) {
      const entries = fs.readdirSync(itemsDir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const folderId = entry.name;
        const cardMdPath = path.join(itemsDir, folderId, 'card.md');
        let cardStat: fs.Stats;
        try {
          cardStat = fs.statSync(cardMdPath);
        } catch {
          continue;
        }

        const mediaJobPath = path.join(itemsDir, folderId, 'media_job.json');
        let mediaJobMtimeMs: number | null = null;
        try {
          mediaJobMtimeMs = fs.statSync(mediaJobPath).mtimeMs;
        } catch {
          mediaJobMtimeMs = null;
        }

        const prev = existingRows.get(folderId);
        if (
          !isFull &&
          prev &&
          Math.abs(prev.card_mtime_ms - cardStat.mtimeMs) < 0.5 &&
          ((prev.media_job_mtime_ms === null && mediaJobMtimeMs === null) ||
            (prev.media_job_mtime_ms !== null &&
              mediaJobMtimeMs !== null &&
              Math.abs(prev.media_job_mtime_ms - mediaJobMtimeMs) < 0.5))
        ) {
          diskIds.add(folderId);
          continue;
        }

        try {
          const raw = fs.readFileSync(cardMdPath, 'utf8');
          const doc = parseCardMarkdown(raw, folderId);
          if (!doc.frontmatter.id) {
            doc.frontmatter.id = folderId;
          }
          const mediaJob = readMediaJob(this.libraryPath, doc.frontmatter.id);
          this.upsertCard(doc, mediaJob, cardStat.mtimeMs, mediaJobMtimeMs);
          diskIds.add(doc.frontmatter.id);
          if (prev) {
            updated++;
          } else {
            indexed++;
          }
        } catch {
          // Skip unreadable corrupted card rather than crashing full sync
        }
      }
    }

    if (!isFull) {
      for (const id of existingRows.keys()) {
        if (!diskIds.has(id)) {
          this.deleteCard(id);
          removed++;
        }
      }
    }

    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM cards').get() as {
      cnt: number;
    };

    this.lastSyncAtMs = Date.now();

    return {
      mode: isFull ? 'full' : 'incremental',
      indexed,
      updated,
      removed,
      total: Number(totalRow.cnt),
      duration_ms: Date.now() - start,
    };
  }

  getStats(options: { skipSync?: boolean } = {}): {
    total: number;
    by_status: { inbox: number; ready: number; archived: number };
    by_type: { video: number; web: number; image: number; prompt: number };
    by_visual_source: {
      diffusion: number;
      code_art: number;
      design_ui: number;
      photo_real: number;
    };
    pending_media: number;
    pending_desktop: number;
    popular_tags: Array<{ tag: string; count: number }>;
  } {
    if (!options.skipSync) {
      this.syncIndex({ full: false });
    }
    const db = this.ensureOpen();
    const rows = db
      .prepare('SELECT status, type, visual_source, media_summary_json FROM cards')
      .all() as Array<{
      status: CardStatus;
      type: CardType;
      visual_source: VisualSource;
      media_summary_json: string;
    }>;

    const by_status = { inbox: 0, ready: 0, archived: 0 };
    const by_type = { video: 0, web: 0, image: 0, prompt: 0 };
    const by_visual_source = {
      diffusion: 0,
      code_art: 0,
      design_ui: 0,
      photo_real: 0,
    };
    let pending_media = 0;
    let pending_desktop = 0;

    for (const row of rows) {
      if (row.status in by_status) by_status[row.status]++;
      if (row.type in by_type) by_type[row.type]++;
      if (row.visual_source && row.visual_source in by_visual_source) {
        by_visual_source[row.visual_source]++;
      }
      const rawMedia = row.media_summary_json;
      if (
        rawMedia.includes('"pending"') ||
        rawMedia.includes('"running"') ||
        rawMedia.includes('"failed"')
      ) {
        pending_media++;
      }
      if (rawMedia.includes('"pending_desktop"')) {
        pending_desktop++;
      }
    }

    return {
      total: rows.length,
      by_status,
      by_type,
      by_visual_source,
      pending_media,
      pending_desktop,
      popular_tags: this.getPopularTags(15),
    };
  }

  getCardCount(): number {
    if (!fs.existsSync(this.dbPath)) return 0;
    const db = this.ensureOpen();
    const row = db.prepare('SELECT COUNT(*) AS cnt FROM cards').get() as {
      cnt: number;
    };
    return Number(row.cnt);
  }

  getPopularTags(limit = 20): Array<{ tag: string; count: number }> {
    const db = this.ensureOpen();
    const rows = db
      .prepare(
        `SELECT tag, COUNT(*) AS cnt
         FROM card_tags
         GROUP BY tag_lower
         ORDER BY cnt DESC, tag ASC
         LIMIT ?`
      )
      .all(limit) as Array<{ tag: string; cnt: number }>;
    return rows.map((r) => ({ tag: r.tag, count: Number(r.cnt) }));
  }

  search(options: SearchOptions = {}): CardSummary[] {
    if (!options.skipSync) {
      this.syncIndex({ full: false });
    }
    const db = this.ensureOpen();

    const whereClauses: string[] = [];
    const params: Array<string | number> = [];

    if (options.type) {
      whereClauses.push('c.type = ?');
      params.push(options.type);
    }
    if (options.visual_source) {
      whereClauses.push('c.visual_source = ?');
      params.push(options.visual_source);
    }
    if (options.video_mode) {
      whereClauses.push('c.video_mode = ?');
      params.push(options.video_mode);
    }
    if (options.status) {
      whereClauses.push('c.status = ?');
      params.push(options.status);
    }
    if (options.platform) {
      whereClauses.push('c.source_platform = ?');
      params.push(options.platform);
    }
    if (options.color) {
      const normalizedColor = normalizeColorFamily(options.color);
      if (normalizedColor) {
        whereClauses.push(
          'EXISTS (SELECT 1 FROM card_colors cc WHERE cc.card_id = c.id AND cc.color_family = ?)'
        );
        params.push(normalizedColor);
      } else {
        // Explicit unknown color yields no matches
        return [];
      }
    }
    if (options.tag) {
      whereClauses.push(
        'EXISTS (SELECT 1 FROM card_tags ct WHERE ct.card_id = c.id AND ct.tag_lower = ?)'
      );
      params.push(options.tag.trim().toLowerCase());
    }

    const whereSql =
      whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

    let orderSql = 'ORDER BY c.updated_at DESC';
    switch (options.sort) {
      case 'created_desc':
        orderSql = 'ORDER BY c.created_at DESC';
        break;
      case 'created_asc':
        orderSql = 'ORDER BY c.created_at ASC';
        break;
      case 'title_asc':
        orderSql = 'ORDER BY LOWER(c.title) ASC';
        break;
      case 'updated_desc':
      default:
        orderSql = 'ORDER BY c.updated_at DESC';
        break;
    }

    const rows = db
      .prepare(`SELECT c.* FROM cards c ${whereSql} ${orderSql}`)
      .all(...params) as unknown as CardDbRow[];

    const queryTokens = (options.q ?? '')
      .trim()
      .split(/\s+/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length > 0);

    const term = resolveVisualTerm(options.q ?? '');
    const scored: Array<{
      row: CardDbRow; score: number; conceptLabel?: string; matches?: SegmentMatch[];
    }> = [];

    for (const row of rows) {
      if (queryTokens.length === 0 && !options.tag) {
        scored.push({ row, score: 1 });
        continue;
      }
      const tag = options.tag?.trim().toLowerCase();
      const cardTagged = tag && (JSON.parse(row.tags_json) as string[]).some(t => t.toLowerCase() === tag);
      const positions = (JSON.parse(row.positions_json) as SegmentMatch[]).map(segment => ({
        segment,
        tagged: tag && segment.tags.some(t => t.toLowerCase() === tag),
        text: [segment.id ?? segment.code, segment.note, segment.borrow, segment.avoid, ...segment.tags, segment.range]
          .join('\n').toLowerCase(),
      }));

      const titleL = row.title.toLowerCase();
      const plainL = row.plain_memory.toLowerCase();
      const noteL = row.user_note.toLowerCase();
      const tagsL = row.tags_json.toLowerCase();
      const moodL = row.mood_json.toLowerCase();
      // Match a complete term before whitespace splitting (e.g. "Dolly Out").
      // Substrings like "serif" inside "sans-serif" are not concept matches.
      const conceptLabel = term
        ? (JSON.parse(row.candidate_concepts_json) as string[]).find(
            label => resolveVisualTerm(label)?.id === term.id
          )
        : undefined;
      const conceptsL = term ? '' : row.candidate_concepts_json.toLowerCase();
      const recipeL = row.vibe_recipe.toLowerCase();
      const promptL = row.source_prompt.toLowerCase();
      const tsL = row.timestamps_text.toLowerCase();
      const extraL = row.extra_body.toLowerCase();
      const urlL = (row.source_url ?? '').toLowerCase();
      const idL = row.id.toLowerCase();
      const colorFamilies = JSON.parse(row.color_families_json) as ColorFamily[];

      let totalScore = 0;
      const required: string[] = [];

      for (const token of queryTokens) {
        let tokenScore = 0;
        if (titleL.includes(token)) tokenScore += 12;
        if (tagsL.includes(token)) tokenScore += 10;
        if (plainL.includes(token)) tokenScore += 9;
        if (noteL.includes(token)) tokenScore += 8;
        if (moodL.includes(token)) tokenScore += 7;
        if (conceptLabel || conceptsL.includes(token)) tokenScore += 6;
        if (recipeL.includes(token)) tokenScore += 6;
        if (promptL.includes(token)) tokenScore += 5;
        if (tsL.includes(token)) tokenScore += 4;
        if (extraL.includes(token)) tokenScore += 3;
        if (urlL.includes(token) || idL.includes(token)) tokenScore += 2;

        // Also allow natural language color terms (e.g. "紫" / "purple" / "黑底") to match color_families
        const maybeColor = normalizeColorFamily(token);
        if (maybeColor && colorFamilies.includes(maybeColor)) {
          tokenScore += 5;
        }

        // Handle compound CJK descriptive terms like "紫光" matching "紫色光晕" when all chars appear close in plain_memory/vibe_recipe
        if (tokenScore === 0 && token.length >= 2 && /[\u4e00-\u9fff]/.test(token)) {
          const chars = Array.from(token);
          const combined = `${titleL}\n${plainL}\n${noteL}\n${tagsL}\n${conceptsL}\n${recipeL}\n${tsL}`;
          if (chars.every((ch) => combined.includes(ch))) {
            tokenScore += 2;
          }
        }

        if (tokenScore === 0) required.push(token);
        totalScore += tokenScore;
      }

      // Card context may satisfy some tokens. The rest must occur together
      // on one mark, never across two unrelated moments in a long video.
      const matches = positions.filter(({ text, tagged }) =>
        (!tag || cardTagged || tagged) && required.every(token => text.includes(token)) &&
        (tagged || queryTokens.some(token => text.includes(token)))
      ).map(p => p.segment);
      if (matches.length || (!required.length && (!tag || cardTagged))) {
        const bonus = matches.length ? 10 * Math.max(1, required.length) : 0;
        scored.push({ row, score: totalScore + bonus, conceptLabel, matches });
      }
    }

    if (queryTokens.length > 0 && (!options.sort || options.sort === 'relevance')) {
      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return b.row.updated_at.localeCompare(a.row.updated_at);
      });
    }

    const offset = Math.max(0, options.offset ?? 0);
    const limit = options.limit && options.limit > 0 ? options.limit : scored.length;
    const sliced = scored.slice(offset, offset + limit);

    return sliced.map(({ row, score, conceptLabel, matches }) => {
      const summary = this.rowToSummary(row, score);
      if (matches?.length) summary.segment_matches = matches;
      if (term && conceptLabel) {
        summary.concept_match = { id: term.id, label: conceptLabel, status: 'candidate' };
      }
      return summary;
    });
  }

  private rowToSummary(row: CardDbRow, score?: number): CardSummary {
    const mediaState = JSON.parse(row.media_summary_json) as Record<
      MediaStepName,
      MediaStepStatus
    >;
    return {
      id: row.id,
      title: row.title,
      type: row.type as CardType,
      visual_source: (row.visual_source as VisualSource) ?? null,
      video_mode: (row.video_mode as VideoMode) ?? null,
      clip_range: row.clip_range ?? null,
      status: row.status as CardStatus,
      source_url: row.source_url ?? null,
      source_platform: row.source_platform as SourcePlatform,
      created_at: row.created_at,
      updated_at: row.updated_at,
      revision: Number(row.revision),
      duration_sec: row.duration_sec !== null ? Number(row.duration_sec) : null,
      dominant_colors: JSON.parse(row.dominant_colors_json) as string[],
      color_families: JSON.parse(row.color_families_json) as ColorFamily[],
      tags: JSON.parse(row.tags_json) as string[],
      mood: JSON.parse(row.mood_json) as string[],
      candidate_concepts: JSON.parse(row.candidate_concepts_json) as string[],
      user_note: row.user_note,
      plain_memory: row.plain_memory,
      has_source_prompt: Boolean(row.has_source_prompt),
      has_vibe_recipe: Boolean(row.has_vibe_recipe),
      recipe_hash: row.recipe_hash,
      media_state: mediaState,
      paths: resolveCardMediaPaths(this.libraryPath, row.id, mediaState),
      ...(score !== undefined ? { score } : {}),
    };
  }
}
