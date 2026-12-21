import fs from 'node:fs';
import path from 'node:path';
import {
  type AddCardInput,
  type CardDocument,
  type CardRecord,
  type CardSummary,
  type EnrichCardPatch,
  type EnrichOptions,
  type MediaJob,
  type ProcessMediaOptions,
  type ProcessMediaResult,
  type SearchOptions,
  type SegmentChange,
  type SyncIndexOptions,
  type SyncIndexResult,
  type UpdateCardPatch,
  type UpdateOptions,
  type VisualBrewLibraryConfig,
  type WebCaptureProvider,
  VisualBrewConflictError,
  VisualBrewError,
  VisualBrewNotFoundError,
} from './types.js';
import { deriveColorFamilies, normalizeDominantColors } from './colors.js';
import { readBrowserCapture } from './browser-capture.js';
import { type DictionaryChange, readDictionary, writeDictionary } from './dictionary.js';
import { type BreakdownChange, inspectVideo, readBreakdown, writeBreakdown } from './breakdown.js';
import { readRegions, writeRegions, type RegionChange } from './regions.js';
import {
  applyConceptReviews,
  editConcepts,
  resolveSegmentConcepts,
} from './visual-terms.js';
import { changeSegments, findSegment, segmentTimes } from './segments.js';
import {
  appendTimestampLines,
  computeRecipeHash,
  parseCardMarkdown,
  serializeCardMarkdown,
} from './card-markdown.js';
import {
  readLibraryConfig,
  resolveLibraryPath,
  writeLibraryConfig,
} from './config.js';
import {
  atomicWriteFileSync,
  formatIsoLocalNow,
  sha256Hex,
} from './fs-utils.js';
import { IndexDatabase } from './index-db.js';
import { cleanStaleLocks, withCardLock } from './lock.js';
import {
  createInitialMediaJob,
  hasRunnableSteps,
  readMediaJob,
  writeMediaJob,
} from './media-job.js';
import {
  ensureItemStructure,
  ensureLibraryStructure,
  getItemDir,
  getItemsRootDir,
  resolveCardMediaPaths,
} from './paths.js';
import {
  classifyInput,
  generateCardId,
  parseClipRange,
} from './url-classifier.js';
import {
  type MediaDerivedCardPatch,
  type MediaStepHandlers,
  runMediaPipeline,
} from './media/pipeline.js';
import { createDefaultMediaHandlers } from './media/default-handlers.js';
import { runDoctor } from './media/tools.js';
import {
  type MotionStripResult,
  assertDistinctVideoOutput,
  exportVideoClip,
  exportVideoFrame,
  generateMotionStrip,
  probeVideoDuration,
} from './media/video.js';
import type { DoctorReport } from './types.js';

export interface VisualBrewCoreOptions {
  libraryPath?: string;
  webCaptureProvider?: WebCaptureProvider;
  mediaHandlers?: MediaStepHandlers;
}

export interface LibraryStats {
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
}

export class VisualBrewCore {
  readonly libraryPath: string;
  private readonly indexDb: IndexDatabase;
  private webCaptureProvider?: WebCaptureProvider;
  private mediaHandlers: MediaStepHandlers;

  constructor(options: VisualBrewCoreOptions = {}) {
    this.libraryPath = resolveLibraryPath(options.libraryPath);
    ensureLibraryStructure(this.libraryPath);
    cleanStaleLocks(this.libraryPath);
    this.indexDb = new IndexDatabase(this.libraryPath);
    this.webCaptureProvider = options.webCaptureProvider;
    this.mediaHandlers = {
      ...createDefaultMediaHandlers(),
      ...(options.mediaHandlers ?? {}),
    };
  }

  setWebCaptureProvider(provider: WebCaptureProvider | undefined): void {
    this.webCaptureProvider = provider;
  }

  getWebCaptureProvider(): WebCaptureProvider | undefined {
    return this.webCaptureProvider;
  }

  setMediaHandlers(handlers: MediaStepHandlers): void {
    this.mediaHandlers = { ...this.mediaHandlers, ...handlers };
  }

  getConfig(): VisualBrewLibraryConfig {
    return readLibraryConfig(this.libraryPath);
  }

  updateConfig(patch: Partial<VisualBrewLibraryConfig>): VisualBrewLibraryConfig {
    return writeLibraryConfig(this.libraryPath, patch);
  }

  close(): void {
    this.indexDb.close();
  }

  private readCardFromDisk(cardId: string): {
    doc: CardDocument;
    cardMtimeMs: number;
    mediaJob: MediaJob;
    mediaJobMtimeMs: number | null;
  } {
    const paths = resolveCardMediaPaths(this.libraryPath, cardId);
    if (!fs.existsSync(paths.cardMd)) {
      throw new VisualBrewNotFoundError(cardId);
    }
    const raw = fs.readFileSync(paths.cardMd, 'utf8');
    const cardStat = fs.statSync(paths.cardMd);
    const doc = parseCardMarkdown(raw, cardId);
    if (!doc.frontmatter.id) {
      doc.frontmatter.id = cardId;
    }

    let mediaJob = readMediaJob(this.libraryPath, cardId);
    let mediaJobMtimeMs: number | null = null;
    if (mediaJob && fs.existsSync(paths.mediaJobJson)) {
      mediaJobMtimeMs = fs.statSync(paths.mediaJobJson).mtimeMs;
    } else if (!mediaJob) {
      mediaJob = createInitialMediaJob({
        browserTarget: readBrowserCapture(doc.frontmatter.extra_frontmatter?.browser_capture)?.target,
        card_id: cardId,
        card_type: doc.frontmatter.type,
        source_url: doc.frontmatter.source_url,
        source_file: null,
        source_platform: doc.frontmatter.source_platform,
        video_mode: doc.frontmatter.video_mode,
        clip_range: doc.frontmatter.clip_range,
        hasWebCaptureProvider: Boolean(this.webCaptureProvider),
      });
    }

    return {
      doc,
      cardMtimeMs: cardStat.mtimeMs,
      mediaJob,
      mediaJobMtimeMs,
    };
  }

  private persistCardAndIndex(
    doc: CardDocument,
    mediaJob: MediaJob | null
  ): CardRecord {
    const cardId = doc.frontmatter.id;
    const paths = resolveCardMediaPaths(this.libraryPath, cardId);
    const markdown = serializeCardMarkdown(doc);
    // Fixed write order: card.md.tmp -> atomic rename card.md -> SQLite index
    atomicWriteFileSync(paths.cardMd, markdown);

    const cardStat = fs.statSync(paths.cardMd);
    const freshDoc: CardDocument = {
      ...doc,
      recipe_hash: computeRecipeHash(doc.vibe_recipe),
      content_hash: sha256Hex(markdown).slice(0, 16),
    };

    const resolvedJob =
      mediaJob ??
      readMediaJob(this.libraryPath, cardId) ??
      createInitialMediaJob({
        browserTarget: readBrowserCapture(freshDoc.frontmatter.extra_frontmatter?.browser_capture)?.target,
        card_id: cardId,
        card_type: freshDoc.frontmatter.type,
        source_url: freshDoc.frontmatter.source_url,
        source_file: null,
        source_platform: freshDoc.frontmatter.source_platform,
        video_mode: freshDoc.frontmatter.video_mode,
        clip_range: freshDoc.frontmatter.clip_range,
        hasWebCaptureProvider: Boolean(this.webCaptureProvider),
      });

    let mediaJobMtimeMs: number | null = null;
    if (fs.existsSync(paths.mediaJobJson)) {
      mediaJobMtimeMs = fs.statSync(paths.mediaJobJson).mtimeMs;
    }

    this.indexDb.upsertCard(
      freshDoc,
      resolvedJob,
      cardStat.mtimeMs,
      mediaJobMtimeMs
    );

    return {
      card: freshDoc,
      media_job: resolvedJob,
      paths: resolveCardMediaPaths(this.libraryPath, cardId),
      recipe_hash: freshDoc.recipe_hash,
    };
  }

  async add(input: AddCardInput): Promise<CardRecord> {
    let normalizedClipRange: string | null = null;
    if (input.clip_range && input.clip_range.trim().length > 0) {
      normalizedClipRange = parseClipRange(input.clip_range).normalized;
    }

    const classified = classifyInput({
      input: input.input ?? input.source_url ?? input.source_file ?? undefined,
      explicitType: input.type,
      explicitVideoMode: input.video_mode,
      explicitClipRange: normalizedClipRange,
    });

    const cardType = input.type ?? classified.type;
    const sourceUrl =
      input.source_url !== undefined ? input.source_url : classified.source_url;
    const sourceFile =
      input.source_file !== undefined
        ? input.source_file
          ? path.resolve(input.source_file)
          : null
        : classified.source_file;
    const sourcePlatform = input.source_platform ?? classified.source_platform;
    const capture = readBrowserCapture(input.browser_capture);
    const linkOnly = capture?.target.kind === 'video' && capture.target.mode === 'link';
    const videoMode =
      cardType === 'video' && !linkOnly
        ? input.video_mode ?? (normalizedClipRange ? 'clip' : classified.video_mode ?? 'full')
        : null;
    const title = (input.title?.trim() || classified.defaultTitle || 'Untitled').trim();

    if (input.browser_capture && !capture) throw new VisualBrewError('INVALID_ARGUMENT', '无效的浏览器收藏');
    if (capture?.target.kind === 'region' && (!input.region_png?.length || cardType !== 'web')) {
      throw new VisualBrewError('INVALID_ARGUMENT', '缺少选区截图');
    }
    // A lost HTTP response must be safe to retry, even after a desktop restart.
    let cardId = capture ? 'browser_' + capture.request_id : generateCardId(title || sourceUrl || cardType);
    while (!capture && fs.existsSync(getItemDir(this.libraryPath, cardId))) {
      cardId = generateCardId(title || sourceUrl || cardType);
    }

    const { itemDir, mediaDir } = ensureItemStructure(this.libraryPath, cardId);
    const now = formatIsoLocalNow();
    const sourcePrompt = (
      input.source_prompt ??
      classified.sourcePromptCandidate ??
      ''
    ).trim();
    const vibeRecipe = (input.vibe_recipe ?? '').trim();
    const timestamps = (input.timestamps ?? '').trim();

    const doc: CardDocument = {
      frontmatter: {
        id: cardId,
        title,
        type: cardType,
        visual_source: input.visual_source ?? null,
        video_mode: videoMode,
        clip_range: cardType === 'video' ? normalizedClipRange : null,
        status: input.status ?? 'inbox',
        source_url: sourceUrl,
        source_platform: sourcePlatform,
        created_at: now,
        updated_at: now,
        revision: 1,
        duration_sec: null,
        dominant_colors: [],
        color_families: [],
        tags: dedupeStrings(input.tags ?? []),
        mood: dedupeStrings(input.mood ?? []),
        candidate_concepts: [],
        concept_reviews: [],
        user_note: (input.user_note ?? '').trim(),
        plain_memory: (input.plain_memory ?? '').trim(),
        organize_elapsed_ms: null,
        has_source_prompt: sourcePrompt.length > 0,
        has_vibe_recipe: vibeRecipe.length > 0,
        ...(capture ? { extra_frontmatter: { browser_capture: capture } } : {}),
      },
      source_prompt: sourcePrompt,
      vibe_recipe: vibeRecipe,
      timestamps,
      segments: [],
      custom_sections: [],
      recipe_hash: computeRecipeHash(vibeRecipe),
      content_hash: '',
    };

    const initialJob = createInitialMediaJob({
      browserTarget: capture?.target,
      card_id: cardId,
      card_type: cardType,
      source_url: sourceUrl,
      source_file: sourceFile,
      source_platform: sourcePlatform,
      video_mode: videoMode,
      clip_range: cardType === 'video' ? normalizedClipRange : null,
      hasWebCaptureProvider: Boolean(this.webCaptureProvider),
      now,
    });

    const record = await withCardLock(this.libraryPath, cardId, () => {
      if (capture && fs.existsSync(path.join(itemDir, 'card.md'))) return this.get(cardId);
      if (initialJob.browser_region && input.region_png) {
        const started = Date.now();
        atomicWriteFileSync(path.join(mediaDir, 'original.png'), Buffer.from(input.region_png));
        initialJob.steps.web_capture.duration_ms = Date.now() - started;
        initialJob.steps.web_capture.attempts = 1;
      }
      const savedJob = writeMediaJob(this.libraryPath, initialJob);
      return this.persistCardAndIndex(doc, savedJob);
    });

    if (input.processMediaNow) {
      await this.processMedia({ cardId });
      return this.get(cardId);
    }

    return record;
  }

  get(cardId: string): CardRecord {
    const { doc, mediaJob } = this.readCardFromDisk(cardId);
    return {
      card: doc,
      media_job: mediaJob,
      paths: resolveCardMediaPaths(this.libraryPath, cardId),
      recipe_hash: doc.recipe_hash,
    };
  }

  search(options: SearchOptions = {}): CardSummary[] {
    return this.indexDb.search(options);
  }

  getDictionary(cardId?: string) {
    return readDictionary(this, cardId);
  }

  async changeDictionary(change: DictionaryChange) {
    return withCardLock(this.libraryPath, 'dictionary', () => writeDictionary(this, change));
  }

  getBreakdown(cardId: string) {
    return readBreakdown(this.get(cardId));
  }

  getRegions(cardId: string) {
    return readRegions(this.get(cardId));
  }

  async changeRegions(cardId: string, change: RegionChange) {
    return withCardLock(this.libraryPath, cardId, () => {
      const record = this.get(cardId);
      const data = writeRegions(record, change);
      this.indexDb.upsertCard(record.card, record.media_job, fs.statSync(record.paths.cardMd).mtimeMs,
        fs.statSync(record.paths.mediaJobJson, { throwIfNoEntry: false })?.mtimeMs ?? null);
      return data;
    });
  }

  async changeBreakdown(cardId: string, change: BreakdownChange) {
    // Don't hold the card lock while waiting for ffprobe.
    const original = change.action === 'start' ? this.get(cardId).paths.original : null;
    const probe = await inspectVideo(original);
    return withCardLock(this.libraryPath, cardId, () => {
      const record = this.get(cardId);
      return writeBreakdown(record, change, record.paths.original === original ? probe : null);
    });
  }

  resolveSegment(cardId: string, segmentId: string) {
    const { card, media_job, paths } = this.get(cardId);
    const segment = findSegment(card, segmentId);
    const concepts = resolveSegmentConcepts(segment, {
      conceptReviews: card.frontmatter.concept_reviews,
    });
    return {
      title: card.frontmatter.title,
      original: paths.original,
      segment: {
        ...segment,
        ...segmentTimes(segment.start_ms, segment.end_ms, media_job),
        ...(concepts.length > 0 ? { concepts } : {}),
      },
      concepts,
    };
  }

  getSegmentConcepts(cardId: string, segmentId: string) {
    const resolved = this.resolveSegment(cardId, segmentId);
    return {
      card_id: cardId,
      segment_id: segmentId,
      range: resolved.segment.range,
      source_range: resolved.segment.source_range,
      concepts: resolved.concepts,
    };
  }

  async changeSegment(cardId: string, change: SegmentChange, playerDuration?: number): Promise<CardRecord> {
    return withCardLock(this.libraryPath, cardId, async () => {
      const { doc, mediaJob } = this.readCardFromDisk(cardId);
      let duration = doc.frontmatter.duration_sec;
      if (change.action !== 'delete') {
        const { original } = resolveCardMediaPaths(this.libraryPath, cardId);
        if (original && playerDuration && Number.isFinite(playerDuration)) {
          duration = Math.min(duration ?? Infinity, playerDuration);
        }
        if (original && duration === null) duration = await probeVideoDuration(original);
      }
      doc.segments = changeSegments(doc, change, duration);
      doc.frontmatter.revision++;
      doc.frontmatter.updated_at = formatIsoLocalNow();
      return this.persistCardAndIndex(doc, mediaJob);
    });
  }

  async enrich(
    cardId: string,
    patch: EnrichCardPatch,
    options: EnrichOptions = {}
  ): Promise<CardRecord> {
    return withCardLock(this.libraryPath, cardId, () => {
      const { doc: latest, mediaJob } = this.readCardFromDisk(cardId);

      // Optimistic conflict detection on target recipe section (and optional revision)
      if (
        options.expectedRecipeHash !== undefined &&
        options.expectedRecipeHash !== latest.recipe_hash
      ) {
        throw new VisualBrewConflictError({
          cardId,
          message: `Vibe recipe changed concurrently for card ${cardId} (expected recipe_hash=${options.expectedRecipeHash}, actual=${latest.recipe_hash}). Re-read the card and merge before retrying.`,
          expectedRecipeHash: options.expectedRecipeHash,
          actualRecipeHash: latest.recipe_hash,
          expectedRevision: options.expectedRevision,
          actualRevision: latest.frontmatter.revision,
          latestCard: latest,
        });
      }

      if (
        options.expectedRevision !== undefined &&
        options.expectedRevision !== latest.frontmatter.revision
      ) {
        throw new VisualBrewConflictError({
          cardId,
          message: `Card revision changed concurrently for card ${cardId} (expected revision=${options.expectedRevision}, actual=${latest.frontmatter.revision}).`,
          expectedRecipeHash: options.expectedRecipeHash,
          actualRecipeHash: latest.recipe_hash,
          expectedRevision: options.expectedRevision,
          actualRevision: latest.frontmatter.revision,
          latestCard: latest,
        });
      }

      // Patch semantics: strictly preserve user_note, source_prompt, custom_sections, extra_frontmatter
      const nextDominantColors =
        patch.dominant_colors !== undefined
          ? normalizeDominantColors(patch.dominant_colors)
          : latest.frontmatter.dominant_colors;

      const nextColorFamilies =
        patch.color_families !== undefined
          ? patch.color_families
          : patch.dominant_colors !== undefined
            ? deriveColorFamilies(nextDominantColors)
            : latest.frontmatter.color_families;

      const nextVibeRecipe =
        patch.vibe_recipe !== undefined
          ? patch.vibe_recipe.trim()
          : latest.vibe_recipe;

      const nextTimestamps =
        patch.timestamps !== undefined
          ? options.appendTimestamps
            ? appendTimestampLines(latest.timestamps, patch.timestamps)
            : patch.timestamps.trim()
          : latest.timestamps;

      const nextCandidateConcepts =
        patch.candidate_concepts !== undefined
          ? applyConceptReviews(patch.candidate_concepts, latest.frontmatter.concept_reviews)
          : latest.frontmatter.candidate_concepts;

      const nextOrganizeElapsedMs =
        patch.organize_elapsed_ms !== undefined
          ? normalizeElapsedMs(patch.organize_elapsed_ms)
          : latest.frontmatter.organize_elapsed_ms;

      const merged: CardDocument = {
        ...latest,
        frontmatter: {
          ...latest.frontmatter,
          title: patch.title !== undefined ? patch.title.trim() : latest.frontmatter.title,
          visual_source:
            patch.visual_source !== undefined
              ? patch.visual_source
              : latest.frontmatter.visual_source,
          tags:
            patch.tags !== undefined
              ? dedupeStrings(patch.tags)
              : latest.frontmatter.tags,
          mood:
            patch.mood !== undefined
              ? dedupeStrings(patch.mood)
              : latest.frontmatter.mood,
          candidate_concepts: nextCandidateConcepts,
          plain_memory:
            patch.plain_memory !== undefined
              ? patch.plain_memory.trim()
              : latest.frontmatter.plain_memory,
          organize_elapsed_ms: nextOrganizeElapsedMs,
          status: patch.status ?? 'ready',
          dominant_colors: nextDominantColors,
          color_families: nextColorFamilies,
          duration_sec:
            patch.duration_sec !== undefined
              ? patch.duration_sec
              : latest.frontmatter.duration_sec,
          has_source_prompt: latest.source_prompt.trim().length > 0,
          has_vibe_recipe: nextVibeRecipe.length > 0,
          updated_at: formatIsoLocalNow(),
          revision: latest.frontmatter.revision + 1,
        },
        source_prompt: latest.source_prompt,
        vibe_recipe: nextVibeRecipe,
        timestamps: nextTimestamps,
        custom_sections: latest.custom_sections,
        recipe_hash: computeRecipeHash(nextVibeRecipe),
        content_hash: latest.content_hash,
      };

      return this.persistCardAndIndex(merged, mediaJob);
    });
  }

  async update(
    cardId: string,
    patch: UpdateCardPatch,
    options: UpdateOptions = {}
  ): Promise<CardRecord> {
    let normalizedClipRange: string | null | undefined = patch.clip_range;
    if (typeof patch.clip_range === 'string' && patch.clip_range.trim().length > 0) {
      normalizedClipRange = parseClipRange(patch.clip_range).normalized;
    } else if (patch.clip_range === '') {
      normalizedClipRange = null;
    }

    return withCardLock(this.libraryPath, cardId, () => {
      const { doc: latest, mediaJob } = this.readCardFromDisk(cardId);

      if (
        options.expectedRevision !== undefined &&
        options.expectedRevision !== latest.frontmatter.revision
      ) {
        throw new VisualBrewConflictError({
          cardId,
          message: `Card revision mismatch for ${cardId} (expected=${options.expectedRevision}, actual=${latest.frontmatter.revision}).`,
          expectedRevision: options.expectedRevision,
          actualRevision: latest.frontmatter.revision,
          actualRecipeHash: latest.recipe_hash,
          latestCard: latest,
        });
      }

      if (
        options.expectedRecipeHash !== undefined &&
        options.expectedRecipeHash !== latest.recipe_hash
      ) {
        throw new VisualBrewConflictError({
          cardId,
          message: `Card recipe_hash mismatch for ${cardId} (expected=${options.expectedRecipeHash}, actual=${latest.recipe_hash}).`,
          expectedRecipeHash: options.expectedRecipeHash,
          actualRecipeHash: latest.recipe_hash,
          actualRevision: latest.frontmatter.revision,
          conflictingFields: ['vibe_recipe'],
          latestCard: latest,
        });
      }

      if (options.expectedFields) {
        const conflictingFields = detectConflictingFields(
          latest,
          patch,
          options.expectedFields,
          normalizedClipRange
        );
        if (conflictingFields.length > 0) {
          throw new VisualBrewConflictError({
            cardId,
            message: `Concurrent edit conflict on card ${cardId} field(s): ${conflictingFields.join(', ')}.`,
            expectedRevision: options.expectedRevision,
            actualRevision: latest.frontmatter.revision,
            actualRecipeHash: latest.recipe_hash,
            conflictingFields,
            latestCard: latest,
          });
        }
      }

      const nextDominantColors =
        patch.dominant_colors !== undefined
          ? normalizeDominantColors(patch.dominant_colors)
          : latest.frontmatter.dominant_colors;

      const nextColorFamilies =
        patch.color_families !== undefined
          ? patch.color_families
          : patch.dominant_colors !== undefined
            ? deriveColorFamilies(nextDominantColors)
            : latest.frontmatter.color_families;

      const nextSourcePrompt =
        patch.source_prompt !== undefined
          ? patch.source_prompt.trim()
          : latest.source_prompt;
      const nextVibeRecipe =
        patch.vibe_recipe !== undefined
          ? patch.vibe_recipe.trim()
          : latest.vibe_recipe;
      const nextTimestamps =
        patch.timestamps !== undefined
          ? patch.timestamps.trim()
          : latest.timestamps;

      const merged: CardDocument = {
        ...latest,
        frontmatter: {
          ...latest.frontmatter,
          title:
            patch.title !== undefined
              ? patch.title.trim()
              : latest.frontmatter.title,
          type: patch.type ?? latest.frontmatter.type,
          visual_source:
            patch.visual_source !== undefined
              ? patch.visual_source
              : latest.frontmatter.visual_source,
          video_mode:
            patch.video_mode !== undefined
              ? patch.video_mode
              : latest.frontmatter.video_mode,
          clip_range:
            normalizedClipRange !== undefined
              ? normalizedClipRange
              : latest.frontmatter.clip_range,
          status: patch.status ?? latest.frontmatter.status,
          source_url:
            patch.source_url !== undefined
              ? patch.source_url
              : latest.frontmatter.source_url,
          source_platform:
            patch.source_platform ?? latest.frontmatter.source_platform,
          duration_sec:
            patch.duration_sec !== undefined
              ? patch.duration_sec
              : latest.frontmatter.duration_sec,
          dominant_colors: nextDominantColors,
          color_families: nextColorFamilies,
          tags:
            patch.tags !== undefined
              ? dedupeStrings(patch.tags)
              : latest.frontmatter.tags,
          mood:
            patch.mood !== undefined
              ? dedupeStrings(patch.mood)
              : latest.frontmatter.mood,
          ...(patch.candidate_concepts !== undefined
            ? editConcepts(latest.frontmatter, patch.candidate_concepts)
            : {}),
          user_note:
            patch.user_note !== undefined
              ? patch.user_note.trim()
              : latest.frontmatter.user_note,
          plain_memory:
            patch.plain_memory !== undefined
              ? patch.plain_memory.trim()
              : latest.frontmatter.plain_memory,
          has_source_prompt: nextSourcePrompt.length > 0,
          has_vibe_recipe: nextVibeRecipe.length > 0,
          updated_at: formatIsoLocalNow(),
          revision: latest.frontmatter.revision + 1,
        },
        source_prompt: nextSourcePrompt,
        vibe_recipe: nextVibeRecipe,
        timestamps: nextTimestamps,
        custom_sections: latest.custom_sections,
        recipe_hash: computeRecipeHash(nextVibeRecipe),
        content_hash: latest.content_hash,
      };

      let nextMediaJob = mediaJob;
      if (patch.attach_file && fs.existsSync(patch.attach_file)) {
        const now = formatIsoLocalNow();
        nextMediaJob = writeMediaJob(this.libraryPath, {
          ...mediaJob,
          source_file: path.resolve(patch.attach_file),
          steps: {
            ...mediaJob.steps,
            original: {
              status: 'pending',
              output: null,
              error: null,
              updated_at: now,
              attempts: 0,
            },
            cover: {
              status: 'pending',
              output: null,
              error: null,
              updated_at: now,
              attempts: 0,
            },
          },
        });
      }

      return this.persistCardAndIndex(merged, nextMediaJob);
    });
  }

  private async applyDerivedMediaPatch(
    cardId: string,
    patch: MediaDerivedCardPatch
  ): Promise<void> {
    await withCardLock(this.libraryPath, cardId, () => {
      const { doc: latest, mediaJob } = this.readCardFromDisk(cardId);
      let changed = false;
      const nextFm = { ...latest.frontmatter };

      // Only overwrite title if current title looks like an auto-generated URL/domain placeholder
      const autoPlaceholder = nextFm.source_url
        ? classifyInput({ input: nextFm.source_url }).defaultTitle
        : null;
      if (
        patch.title &&
        patch.title.trim().length > 0 &&
        (!nextFm.title ||
          nextFm.title === nextFm.source_url ||
          nextFm.title === autoPlaceholder ||
          (nextFm.source_url && nextFm.source_url.includes(nextFm.title)))
      ) {
        nextFm.title = patch.title.trim();
        changed = true;
      }

      if (
        patch.duration_sec !== undefined &&
        patch.duration_sec !== null &&
        nextFm.duration_sec !== patch.duration_sec
      ) {
        nextFm.duration_sec = patch.duration_sec;
        changed = true;
      }

      if (patch.dominant_colors && patch.dominant_colors.length > 0) {
        const normalized = normalizeDominantColors(patch.dominant_colors);
        if (normalized.length > 0) {
          nextFm.dominant_colors = normalized;
          nextFm.color_families =
            patch.color_families && patch.color_families.length > 0
              ? patch.color_families
              : deriveColorFamilies(normalized);
          changed = true;
        }
      }

      if (!changed) return;

      nextFm.updated_at = formatIsoLocalNow();
      nextFm.revision = latest.frontmatter.revision + 1;
      this.persistCardAndIndex({ ...latest, frontmatter: nextFm }, mediaJob);
    });
  }

  async processMedia(
    options: ProcessMediaOptions = {}
  ): Promise<ProcessMediaResult> {
    return runMediaPipeline({
      libraryPath: this.libraryPath,
      options,
      webCaptureProvider: this.webCaptureProvider,
      handlers: this.mediaHandlers,
      applyDerivedPatch: (cardId, patch) =>
        this.applyDerivedMediaPatch(cardId, patch),
      onJobUpdated: (cardId, job) => {
        try {
          const { doc, cardMtimeMs } = this.readCardFromDisk(cardId);
          const paths = resolveCardMediaPaths(this.libraryPath, cardId);
          const mtime = fs.existsSync(paths.mediaJobJson)
            ? fs.statSync(paths.mediaJobJson).mtimeMs
            : Date.now();
          this.indexDb.upsertCard(doc, job, cardMtimeMs, mtime);
        } catch {
          // Non-fatal index sync during media progress update
        }
      },
    });
  }

  syncIndex(options: SyncIndexOptions = {}): SyncIndexResult {
    return this.indexDb.syncIndex(options);
  }

  async remove(cardId: string): Promise<boolean> {
    return withCardLock(this.libraryPath, cardId, () => {
      const itemDir = getItemDir(this.libraryPath, cardId);
      if (!fs.existsSync(itemDir)) {
        return false;
      }
      fs.rmSync(itemDir, { recursive: true, force: true });
      this.indexDb.deleteCard(cardId);
      return true;
    });
  }

  getPopularTags(limit = 20): Array<{ tag: string; count: number }> {
    this.syncIndex({ full: false });
    return this.indexDb.getPopularTags(limit);
  }

  getStats(options: { skipSync?: boolean } = {}): LibraryStats {
    return this.indexDb.getStats(options);
  }

  listPendingMediaCardIds(includePendingDesktop = false): string[] {
    const itemsRoot = getItemsRootDir(this.libraryPath);
    if (!fs.existsSync(itemsRoot)) return [];
    const ids: string[] = [];
    for (const entry of fs.readdirSync(itemsRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const job = readMediaJob(this.libraryPath, entry.name);
      if (job && hasRunnableSteps(job, includePendingDesktop)) {
        ids.push(entry.name);
      }
    }
    return ids;
  }

  countDiskCards(): number {
    const itemsRoot = getItemsRootDir(this.libraryPath);
    if (!fs.existsSync(itemsRoot)) return 0;
    let count = 0;
    for (const entry of fs.readdirSync(itemsRoot, { withFileTypes: true })) {
      if (
        entry.isDirectory() &&
        fs.existsSync(path.join(itemsRoot, entry.name, 'card.md'))
      ) {
        count++;
      }
    }
    return count;
  }

  getIndexedCardCount(): number {
    return this.indexDb.getCardCount();
  }

  async doctor(): Promise<DoctorReport> {
    return runDoctor({
      libraryPath: this.libraryPath,
      sqliteCardCount: this.getIndexedCardCount(),
      diskCardCount: this.countDiskCards(),
    });
  }

  private videoExport(cardId: string, name: string, outPath?: string) {
    const rec = this.get(cardId);
    if (rec.card.frontmatter.type !== 'video') {
      throw new VisualBrewError('INVALID_ARGUMENT', 'A video card is required.');
    }
    // Clip cards already contain the trimmed original. Never seek in the muted
    // preview or apply the source offset to the local file.
    const videoPath = rec.paths.original;
    if (!videoPath) {
      throw new VisualBrewError('MEDIA_MISSING',
        `Missing original video. Run \`vbrew process ${cardId}\` first.`);
    }
    const outputPath = outPath
      ? path.resolve(outPath)
      : path.join(rec.paths.derivedDir, name.replace(/[^0-9a-zA-Z_.-]+/g, '_'));
    if (rec.media_job.source_file) {
      assertDistinctVideoOutput(rec.media_job.source_file, outputPath);
    }
    const relative = path.relative(getItemsRootDir(this.libraryPath), outputPath);
    if (/^[^\\/]+[\\/]media[\\/]original\./i.test(relative)) {
      throw new VisualBrewError('INVALID_ARGUMENT', 'Cannot export to a reserved original media path.');
    }
    const ext = path.extname(name);
    if (path.extname(outputPath).toLowerCase().replace('.jpeg', '.jpg') !== ext) {
      throw new VisualBrewError('INVALID_ARGUMENT', `Expected a ${ext} output path.`);
    }
    const offset = rec.media_job.video_mode === 'clip' && rec.media_job.clip_range
      ? parseClipRange(rec.media_job.clip_range).startSec : 0;
    return { videoPath, outputPath, offset };
  }

  async extractVideoFrame(cardId: string, options: { at: string; outPath?: string }) {
    const { at, outPath } = options;
    const { videoPath, outputPath, offset } = this.videoExport(cardId, `frame_${at}.png`, outPath);
    const frame = await exportVideoFrame({ videoPath, outputPath, at });
    return { ...frame, sourceTimestampSec: offset + frame.timestampSec };
  }

  async extractVideoClip(cardId: string, options: { range: string; outPath?: string }) {
    const { range, outPath } = options;
    const { videoPath, outputPath, offset } = this.videoExport(cardId, `clip_${range}.mp4`, outPath);
    const clip = await exportVideoClip({ videoPath, outputPath, range });
    return { ...clip, sourceStartSec: offset + clip.startSec, sourceEndSec: offset + clip.endSec };
  }

  async extractMotionFrames(
    cardId: string,
    options: {
      range: string;
      fps?: number;
      maxFrames?: number;
      outPath?: string;
    }
  ): Promise<MotionStripResult> {
    const safeSlug = options.range.replace(/[^0-9a-zA-Z_-]+/g, '_');
    const { videoPath, outputPath } = this.videoExport(cardId, `motion_${safeSlug}.jpg`, options.outPath);
    return generateMotionStrip({
      videoPath,
      outputPath,
      range: options.range,
      fps: options.fps,
      maxFrames: options.maxFrames,
    });
  }
}

function normalizeComparablePatchField(
  field: keyof UpdateCardPatch,
  value: unknown
): string {
  switch (field) {
    case 'title':
    case 'user_note':
    case 'plain_memory':
    case 'source_prompt':
    case 'vibe_recipe':
    case 'timestamps':
      return typeof value === 'string' ? value.trim() : '';
    case 'tags':
    case 'mood':
    case 'candidate_concepts':
      return JSON.stringify(Array.isArray(value) ? dedupeStrings(value.map(String)) : []);
    case 'dominant_colors':
      return JSON.stringify(
        Array.isArray(value) ? normalizeDominantColors(value.map(String)) : []
      );
    case 'color_families':
      return JSON.stringify(Array.isArray(value) ? value : []);
    default:
      return JSON.stringify(value ?? null);
  }
}

function getLatestFieldValue(doc: CardDocument, field: keyof UpdateCardPatch): unknown {
  switch (field) {
    case 'source_prompt':
      return doc.source_prompt;
    case 'vibe_recipe':
      return doc.vibe_recipe;
    case 'timestamps':
      return doc.timestamps;
    case 'attach_file':
      return undefined;
    default:
      return doc.frontmatter[field];
  }
}

function detectConflictingFields(
  latest: CardDocument,
  patch: UpdateCardPatch,
  expectedFields: Partial<UpdateCardPatch>,
  normalizedClipRange: string | null | undefined
): string[] {
  const conflicts: string[] = [];
  const keys = Object.keys(patch) as Array<keyof UpdateCardPatch>;
  for (const key of keys) {
    if (key === 'attach_file') continue;
    if (patch[key] === undefined) continue;
    if (!(key in expectedFields) || expectedFields[key] === undefined) continue;

    const latestNorm = normalizeComparablePatchField(key, getLatestFieldValue(latest, key));
    const expectedNorm = normalizeComparablePatchField(key, expectedFields[key]);
    const patchValue = key === 'clip_range' ? normalizedClipRange : patch[key];
    const patchNorm = normalizeComparablePatchField(key, patchValue);

    if (expectedNorm !== latestNorm && patchNorm !== latestNorm) {
      conflicts.push(key);
    }
  }
  return conflicts;
}

function normalizeElapsedMs(value: number | null): number | null {
  if (value === null) return null;
  if (!Number.isFinite(value) || value < 0) {
    throw new VisualBrewError(
      'INVALID_ELAPSED_MS',
      'organize_elapsed_ms must be a non-negative number of milliseconds'
    );
  }
  return Math.round(value);
}

function dedupeStrings(arr: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const s = raw.trim();
    if (s && !seen.has(s)) {
      seen.add(s);
      out.push(s);
    }
  }
  return out;
}

export function createVisualBrewCore(
  options: VisualBrewCoreOptions = {}
): VisualBrewCore {
  return new VisualBrewCore(options);
}
