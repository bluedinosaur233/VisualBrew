import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_MEDIA_STEPS,
  type CardFrontmatter,
  type MediaJob,
  type MediaStepName,
  type ProcessMediaOptions,
  type ProcessMediaResult,
  type WebCaptureProvider,
} from '../types.js';
import {
  atomicCopyFileSync,
  atomicWriteFileSync,
  fileExistsNonEmpty,
  formatIsoLocalNow,
  makeTempSiblingPath,
  renameWithRetrySync,
} from '../fs-utils.js';
import { ensureItemStructure, getItemDir, getItemsRootDir } from '../paths.js';
import {
  hasRunnableSteps,
  isStepArtifactPresent,
  readMediaJob,
  writeMediaJob,
} from '../media-job.js';
import { withCardLock } from '../lock.js';

export interface MediaDerivedCardPatch {
  title?: string;
  duration_sec?: number | null;
  dominant_colors?: string[];
  color_families?: CardFrontmatter['color_families'];
}

export interface MediaStepHandlerContext {
  libraryPath: string;
  itemDir: string;
  mediaDir: string;
  derivedDir: string;
  job: MediaJob;
  webCaptureProvider?: WebCaptureProvider;
  onCardDerivedPatch: (patch: MediaDerivedCardPatch) => Promise<void>;
}

export interface MediaStepOutcome {
  outputRelativePath: string | null;
  status?: 'done' | 'skipped' | 'pending_desktop';
}

export type MediaStepHandler = (
  ctx: MediaStepHandlerContext
) => Promise<MediaStepOutcome>;

export type MediaStepHandlers = Partial<Record<MediaStepName, MediaStepHandler>>;

async function defaultOriginalHandler(
  ctx: MediaStepHandlerContext
): Promise<MediaStepOutcome> {
  const { job, mediaDir } = ctx;
  if (job.source_file && fs.existsSync(job.source_file)) {
    const ext = path.extname(job.source_file).toLowerCase() || '.bin';
    const destName = `original${ext}`;
    const destPath = path.join(mediaDir, destName);
    atomicCopyFileSync(job.source_file, destPath);
    return { outputRelativePath: `media/${destName}` };
  }
  if (job.source_url && job.card_type === 'image') {
    const res = await fetch(job.source_url);
    if (!res.ok) {
      throw new Error(`Failed to download image (${res.status} ${res.statusText})`);
    }
    const contentType = res.headers.get('content-type') ?? '';
    let ext = path.extname(new URL(job.source_url).pathname).toLowerCase();
    if (!ext || ext.length > 5) {
      if (contentType.includes('png')) ext = '.png';
      else if (contentType.includes('webp')) ext = '.webp';
      else if (contentType.includes('gif')) ext = '.gif';
      else ext = '.jpg';
    }
    const destName = `original${ext}`;
    const destPath = path.join(mediaDir, destName);
    const buffer = Buffer.from(await res.arrayBuffer());
    atomicWriteFileSync(destPath, buffer);
    return { outputRelativePath: `media/${destName}` };
  }
  throw new Error(
    `No downloader handler configured for original step (${job.card_type}: ${job.source_url ?? 'no source'})`
  );
}

async function defaultWebCaptureHandler(
  ctx: MediaStepHandlerContext
): Promise<MediaStepOutcome> {
  const { job, mediaDir, derivedDir, webCaptureProvider, onCardDerivedPatch } = ctx;
  if (!job.source_url) {
    return { outputRelativePath: null, status: 'skipped' };
  }
  if (!webCaptureProvider) {
    return { outputRelativePath: null, status: 'pending_desktop' };
  }

  const finalScreenshot = path.join(mediaDir, 'original.png');
  const finalTokens = path.join(derivedDir, 'web_tokens.json');
  const tmpScreenshot = makeTempSiblingPath(finalScreenshot);
  const viewport = path.join(derivedDir, 'viewport.png');
  const tmpViewport = makeTempSiblingPath(viewport);
  const tmpTokens = makeTempSiblingPath(finalTokens);

  try {
    const result = await webCaptureProvider.capture({
      url: job.source_url,
      outputScreenshotPath: tmpScreenshot,
      outputViewportPath: tmpViewport,
      outputTokensPath: tmpTokens,
    });

    if (fileExistsNonEmpty(tmpScreenshot)) {
      renameWithRetrySync(tmpScreenshot, finalScreenshot);
    } else if (
      result.screenshotPath !== finalScreenshot &&
      fileExistsNonEmpty(result.screenshotPath)
    ) {
      atomicCopyFileSync(result.screenshotPath, finalScreenshot);
    }

    if (fileExistsNonEmpty(tmpViewport)) {
      renameWithRetrySync(tmpViewport, viewport);
    } else if (result.viewportScreenshotPath && fileExistsNonEmpty(result.viewportScreenshotPath)) {
      if (result.viewportScreenshotPath !== viewport) atomicCopyFileSync(result.viewportScreenshotPath, viewport);
    } else {
      // A new capture from a legacy provider must not display an older viewport.
      fs.rmSync(viewport, { force: true });
    }

    if (fileExistsNonEmpty(tmpTokens)) {
      renameWithRetrySync(tmpTokens, finalTokens);
    } else {
      atomicWriteFileSync(
        finalTokens,
        JSON.stringify(result.tokens, null, 2) + '\n'
      );
    }

    const patch: MediaDerivedCardPatch = {};
    if (result.tokens.title && result.tokens.title.trim()) {
      patch.title = result.tokens.title.trim();
    }
    if (result.tokens.colors && result.tokens.colors.length > 0) {
      patch.dominant_colors = result.tokens.colors.slice(0, 6);
    }
    if (Object.keys(patch).length > 0) {
      await onCardDerivedPatch(patch);
    }

    return { outputRelativePath: 'media/original.png', status: 'done' };
  } catch (err) {
    for (const f of [tmpScreenshot, tmpTokens, tmpViewport]) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {
        // Ignore cleanup failure
      }
    }
    throw err;
  }
}

const STEP_EXECUTION_ORDER: readonly MediaStepName[] = [
  'original',
  'web_capture',
  'cover',
  'preview',
  'storyboard',
];

export async function runMediaPipeline(params: {
  libraryPath: string;
  options?: ProcessMediaOptions;
  webCaptureProvider?: WebCaptureProvider;
  handlers?: MediaStepHandlers;
  applyDerivedPatch: (
    cardId: string,
    patch: MediaDerivedCardPatch
  ) => Promise<void>;
  onJobUpdated?: (cardId: string, job: MediaJob) => void;
}): Promise<ProcessMediaResult> {
  const {
    libraryPath,
    options = {},
    webCaptureProvider,
    handlers = {},
    applyDerivedPatch,
    onJobUpdated,
  } = params;

  const includePendingDesktop =
    options.includePendingDesktop ?? Boolean(webCaptureProvider);
  const targetCardIds: string[] = [];

  if (options.cardId) {
    targetCardIds.push(options.cardId);
  } else {
    const itemsRoot = getItemsRootDir(libraryPath);
    if (fs.existsSync(itemsRoot)) {
      for (const entry of fs.readdirSync(itemsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const job = readMediaJob(libraryPath, entry.name);
        if (job && (options.force || hasRunnableSteps(job, includePendingDesktop))) {
          targetCardIds.push(entry.name);
        }
      }
    }
  }

  const processed: ProcessMediaResult['processed'] = [];

  for (const cardId of targetCardIds) {
    const existingJob = readMediaJob(libraryPath, cardId);
    if (!existingJob) continue;

    const { itemDir, mediaDir, derivedDir } = ensureItemStructure(
      libraryPath,
      cardId
    );
    let job = existingJob;
    const executedSteps: MediaStepName[] = [];
    const skippedSteps: MediaStepName[] = [];
    const failedSteps: Array<{ step: MediaStepName; error: string }> = [];

    const allowedSteps = options.steps
      ? new Set<MediaStepName>(options.steps)
      : new Set<MediaStepName>(ALL_MEDIA_STEPS);

    const persistJob = async (nextJob: MediaJob): Promise<MediaJob> => {
      return withCardLock(libraryPath, `${cardId}__media_job`, () => {
        const saved = writeMediaJob(libraryPath, nextJob);
        onJobUpdated?.(cardId, saved);
        return saved;
      });
    };

    for (const stepName of STEP_EXECUTION_ORDER) {
      if (!allowedSteps.has(stepName) || (job.browser_region && stepName === 'web_capture')) {
        skippedSteps.push(stepName);
        continue;
      }

      const stepRecord = job.steps[stepName];
      if (!stepRecord || stepRecord.status === 'skipped') {
        skippedSteps.push(stepName);
        continue;
      }

      // Idempotency guarantee: never re-run completed steps when output is intact (unless forced)
      if (
        !options.force &&
        stepRecord.status === 'done' &&
        isStepArtifactPresent(libraryPath, job, stepName)
      ) {
        skippedSteps.push(stepName);
        continue;
      }

      // Check desktop boundary for web_capture
      if (stepName === 'web_capture' && !webCaptureProvider) {
        if (stepRecord.status !== 'pending_desktop') {
          job.steps.web_capture = {
            ...stepRecord,
            status: 'pending_desktop',
            error: null,
            updated_at: formatIsoLocalNow(),
          };
          job = await persistJob(job);
        }
        skippedSteps.push(stepName);
        continue;
      }

      if (stepRecord.status === 'pending_desktop' && !includePendingDesktop) {
        skippedSteps.push(stepName);
        continue;
      }

      // Dependency check: derived steps wait for upstream source step
      if (
        (stepName === 'cover' ||
          stepName === 'preview' ||
          stepName === 'storyboard') &&
        job.card_type === 'video' &&
        job.steps.original.status !== 'done'
      ) {
        skippedSteps.push(stepName);
        continue;
      }
      if (
        stepName === 'cover' &&
        job.card_type === 'web' &&
        job.steps.web_capture.status !== 'done'
      ) {
        skippedSteps.push(stepName);
        continue;
      }
      if (
        stepName === 'cover' &&
        (job.card_type === 'image' || job.card_type === 'prompt') &&
        job.steps.original.status !== 'done'
      ) {
        skippedSteps.push(stepName);
        continue;
      }

      const handler =
        handlers[stepName] ??
        (stepName === 'original'
          ? defaultOriginalHandler
          : stepName === 'web_capture'
            ? defaultWebCaptureHandler
            : undefined);

      if (!handler) {
        skippedSteps.push(stepName);
        continue;
      }

      job.steps[stepName] = {
        ...stepRecord,
        status: 'running',
        error: null,
        attempts: (stepRecord.attempts ?? 0) + 1,
        duration_ms: null,
        updated_at: formatIsoLocalNow(),
      };
      job = await persistJob(job);

      const stepStartedAt = Date.now();

      try {
        const outcome = await handler({
          libraryPath,
          itemDir,
          mediaDir,
          derivedDir,
          job,
          webCaptureProvider,
          onCardDerivedPatch: (patch) => applyDerivedPatch(cardId, patch),
        });

        const nextStatus = outcome.status ?? 'done';
        job.steps[stepName] = {
          ...job.steps[stepName],
          status: nextStatus,
          output: outcome.outputRelativePath,
          error: null,
          duration_ms: Date.now() - stepStartedAt,
          updated_at: formatIsoLocalNow(),
        };
        job = await persistJob(job);
        if (nextStatus === 'done') {
          executedSteps.push(stepName);
        } else {
          skippedSteps.push(stepName);
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        job.steps[stepName] = {
          ...job.steps[stepName],
          status: 'failed',
          error: message,
          duration_ms: Date.now() - stepStartedAt,
          updated_at: formatIsoLocalNow(),
        };
        job = await persistJob(job);
        failedSteps.push({ step: stepName, error: message });
      }
    }

    processed.push({
      card_id: cardId,
      executed_steps: executedSteps,
      skipped_steps: skippedSteps,
      failed_steps: failedSteps,
      media_job: job,
    });
  }

  return { processed };
}
