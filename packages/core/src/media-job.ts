import fs from 'node:fs';
import path from 'node:path';
import {
  ALL_MEDIA_STEPS,
  type CardType,
  type MediaJob,
  type MediaStepName,
  type MediaStepRecord,
  type MediaStepStatus,
  type SourcePlatform,
  type VideoMode,
} from './types.js';
import {
  atomicWriteFileSync,
  fileExistsNonEmpty,
  formatIsoLocalNow,
} from './fs-utils.js';
import { getItemDir } from './paths.js';

function makeStep(status: MediaStepStatus, now: string): MediaStepRecord {
  return {
    status,
    output: null,
    error: null,
    updated_at: now,
    attempts: 0,
  };
}

export function createInitialMediaJob(params: {
  browserTarget?: import('./browser-capture.js').BrowserCapture['target'];
  card_id: string;
  card_type: CardType;
  source_url: string | null;
  source_file: string | null;
  source_platform: SourcePlatform;
  video_mode: VideoMode;
  clip_range: string | null;
  hasWebCaptureProvider: boolean;
  now?: string;
}): MediaJob {
  const now = params.now ?? formatIsoLocalNow();
  const steps: Record<MediaStepName, MediaStepRecord> = {
    original: makeStep('skipped', now),
    preview: makeStep('skipped', now),
    cover: makeStep('skipped', now),
    storyboard: makeStep('skipped', now),
    web_capture: makeStep('skipped', now),
  };

  const target = params.browserTarget;
  if (params.card_type === 'video') {
    const linkOnly = target?.kind === 'video' && target.mode === 'link';
    const hasSource = Boolean(params.source_file || (params.source_url && !linkOnly));
    steps.original = makeStep(hasSource ? 'pending' : 'skipped', now);
    steps.preview = makeStep(hasSource ? 'pending' : 'skipped', now);
    steps.cover = makeStep(hasSource ? 'pending' : 'skipped', now);
    steps.storyboard = makeStep(hasSource ? 'pending' : 'skipped', now);
  } else if (params.card_type === 'web') {
    if (target?.kind === 'region') {
      steps.web_capture = { ...makeStep('done', now), output: 'media/original.png' };
      steps.cover = makeStep('pending', now);
    } else if (params.source_url) {
      steps.web_capture = makeStep(
        params.hasWebCaptureProvider ? 'pending' : 'pending_desktop',
        now
      );
      steps.cover = makeStep('pending', now);
    }
  } else if (params.card_type === 'image') {
    const hasSource = Boolean(params.source_url || params.source_file);
    steps.original = makeStep(hasSource ? 'pending' : 'skipped', now);
    steps.cover = makeStep(hasSource ? 'pending' : 'skipped', now);
  } else if (params.card_type === 'prompt') {
    if (params.source_file) {
      steps.original = makeStep('pending', now);
      steps.cover = makeStep('pending', now);
    }
  }

  return {
    version: 1,
    ...(target?.kind === 'region' ? { browser_region: true } : {}),
    card_id: params.card_id,
    card_type: params.card_type,
    source_url: params.source_url,
    source_file: params.source_file,
    source_platform: params.source_platform,
    video_mode: params.video_mode,
    clip_range: params.clip_range,
    steps,
    created_at: now,
    updated_at: now,
  };
}

export function readMediaJob(libraryPath: string, cardId: string): MediaJob | null {
  const jobPath = path.join(getItemDir(libraryPath, cardId), 'media_job.json');
  if (!fs.existsSync(jobPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(jobPath, 'utf8')) as MediaJob;
    // Normalize any missing steps defensively
    const now = parsed.updated_at || formatIsoLocalNow();
    for (const stepName of ALL_MEDIA_STEPS) {
      if (!parsed.steps[stepName]) {
        parsed.steps[stepName] = makeStep('skipped', now);
      }
    }
    return parsed;
  } catch {
    return null;
  }
}

export function writeMediaJob(libraryPath: string, job: MediaJob): MediaJob {
  const updated: MediaJob = {
    ...job,
    updated_at: formatIsoLocalNow(),
  };
  const jobPath = path.join(getItemDir(libraryPath, job.card_id), 'media_job.json');
  atomicWriteFileSync(jobPath, JSON.stringify(updated, null, 2) + '\n');
  return updated;
}

export function getMediaStateSummary(
  job: MediaJob | null
): Record<MediaStepName, MediaStepStatus> {
  if (!job) {
    return {
      original: 'skipped',
      preview: 'skipped',
      cover: 'skipped',
      storyboard: 'skipped',
      web_capture: 'skipped',
    };
  }
  return {
    original: job.steps.original?.status ?? 'skipped',
    preview: job.steps.preview?.status ?? 'skipped',
    cover: job.steps.cover?.status ?? 'skipped',
    storyboard: job.steps.storyboard?.status ?? 'skipped',
    web_capture: job.steps.web_capture?.status ?? 'skipped',
  };
}

export function isStepArtifactPresent(
  libraryPath: string,
  job: MediaJob,
  step: MediaStepName
): boolean {
  const itemDir = getItemDir(libraryPath, job.card_id);
  const record = job.steps[step];
  if (record?.output) {
    const resolved = path.isAbsolute(record.output)
      ? record.output
      : path.join(itemDir, record.output);
    if (fileExistsNonEmpty(resolved)) {
      return true;
    }
  }

  switch (step) {
    case 'original': {
      const mediaDir = path.join(itemDir, 'media');
      if (!fs.existsSync(mediaDir)) return false;
      return fs
        .readdirSync(mediaDir)
        .some(
          (f) =>
            f.startsWith('original.') &&
            !f.includes('.tmp') &&
            fileExistsNonEmpty(path.join(mediaDir, f))
        );
    }
    case 'preview':
      return fileExistsNonEmpty(path.join(itemDir, 'media', 'preview.webm'));
    case 'cover':
      return fileExistsNonEmpty(path.join(itemDir, 'derived', 'cover.webp'));
    case 'storyboard':
      return fileExistsNonEmpty(path.join(itemDir, 'derived', 'storyboard.jpg'));
    case 'web_capture':
      return (
        fileExistsNonEmpty(path.join(itemDir, 'media', 'original.png')) &&
        fileExistsNonEmpty(path.join(itemDir, 'derived', 'web_tokens.json'))
      );
  }
}

export function hasRunnableSteps(
  job: MediaJob,
  includePendingDesktop: boolean
): boolean {
  for (const stepName of ALL_MEDIA_STEPS) {
    const status = job.steps[stepName].status;
    if (status === 'pending' || status === 'running' || status === 'failed') {
      return true;
    }
    if (includePendingDesktop && status === 'pending_desktop') {
      return true;
    }
  }
  return false;
}
