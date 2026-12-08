import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { MediaStepHandlers } from './pipeline.js';
import {
  atomicCopyFileSync,
  atomicWriteFileSync,
  fileExistsNonEmpty,
} from '../fs-utils.js';
import { readLibraryConfig } from '../config.js';
import { parseClipRange } from '../url-classifier.js';
import { downloadVideoWithYtDlp } from './downloader.js';
import { generateCoverAndColors } from './image.js';
import {
  extractSingleFrame,
  generateVideoPreview,
  generateVideoStoryboard,
  probeVideoDuration,
  trimLocalVideoClip,
} from './video.js';

function findExistingOriginal(mediaDir: string): string | null {
  if (!fs.existsSync(mediaDir)) return null;
  const found = fs
    .readdirSync(mediaDir)
    .filter((f) => f.startsWith('original.') && !f.includes('.tmp'))
    .sort()
    .map((f) => path.join(mediaDir, f))
    .find((full) => fileExistsNonEmpty(full));
  return found ?? null;
}

export function createDefaultMediaHandlers(): MediaStepHandlers {
  return {
    async original(ctx) {
      const { job, mediaDir, libraryPath, onCardDerivedPatch } = ctx;

      if (job.card_type === 'video') {
        let finalPath: string;
        let relativePath: string;

        if (job.source_file && fs.existsSync(job.source_file)) {
          if (job.video_mode === 'clip' && job.clip_range) {
            const { startSec, endSec } = parseClipRange(job.clip_range);
            finalPath = path.join(mediaDir, 'original.mp4');
            await trimLocalVideoClip({
              sourcePath: job.source_file,
              outputPath: finalPath,
              startSec,
              endSec,
            });
            relativePath = 'media/original.mp4';
          } else {
            const ext = path.extname(job.source_file).toLowerCase() || '.mp4';
            const destName = `original${ext}`;
            finalPath = path.join(mediaDir, destName);
            atomicCopyFileSync(job.source_file, finalPath);
            relativePath = `media/${destName}`;
          }
        } else if (job.source_url) {
          const config = readLibraryConfig(libraryPath);
          const downloaded = await downloadVideoWithYtDlp({
            url: job.source_url,
            mediaDir,
            videoMode: job.video_mode,
            clipRange: job.clip_range,
            quality: config.video_quality,
            cookiesBrowser: config.yt_dlp_cookies_browser,
            cookiesFile: config.yt_dlp_cookies_file,
          });
          finalPath = downloaded.filePath;
          relativePath = downloaded.relativePath;
        } else {
          return { outputRelativePath: null, status: 'skipped' };
        }

        const duration = await probeVideoDuration(finalPath);
        if (duration !== null) {
          await onCardDerivedPatch({ duration_sec: duration });
        }

        return { outputRelativePath: relativePath, status: 'done' };
      }

      // Image or Prompt with attached image
      if (job.source_file && fs.existsSync(job.source_file)) {
        const ext = path.extname(job.source_file).toLowerCase() || '.png';
        const destName = `original${ext}`;
        const destPath = path.join(mediaDir, destName);
        atomicCopyFileSync(job.source_file, destPath);
        return { outputRelativePath: `media/${destName}`, status: 'done' };
      }

      if (job.source_url) {
        const res = await fetch(job.source_url, { redirect: 'follow' });
        if (!res.ok) {
          throw new Error(
            `Failed to download image (${res.status} ${res.statusText})`
          );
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
        const buf = Buffer.from(await res.arrayBuffer());
        atomicWriteFileSync(destPath, buf);
        return { outputRelativePath: `media/${destName}`, status: 'done' };
      }

      return { outputRelativePath: null, status: 'skipped' };
    },

    async cover(ctx) {
      const { job, mediaDir, derivedDir, onCardDerivedPatch } = ctx;
      const outputCoverPath = path.join(derivedDir, 'cover.webp');
      const originalPath = findExistingOriginal(mediaDir);

      if (!originalPath) {
        throw new Error('Cannot generate cover: original media file is missing');
      }

      if (job.card_type === 'video') {
        const duration = (await probeVideoDuration(originalPath)) ?? 6;
        const seekSec = duration > 2 ? Math.min(duration * 0.15, 4) : 0;
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-cover-'));
        const framePath = path.join(tmpDir, 'frame.png');
        try {
          await extractSingleFrame({
            videoPath: originalPath,
            timestampSec: seekSec,
            outputImagePath: framePath,
          });
          const res = await generateCoverAndColors({
            sourceImagePath: framePath,
            outputCoverPath,
            cropTallWebpage: false,
          });
          await onCardDerivedPatch({
            duration_sec: duration,
            dominant_colors: res.dominant_colors,
            color_families: res.color_families,
          });
          return { outputRelativePath: 'derived/cover.webp', status: 'done' };
        } finally {
          fs.rmSync(tmpDir, { recursive: true, force: true });
        }
      }

      const res = await generateCoverAndColors({
        sourceImagePath: originalPath,
        outputCoverPath,
        cropTallWebpage: job.card_type === 'web',
      });

      await onCardDerivedPatch({
        dominant_colors: res.dominant_colors,
        color_families: res.color_families,
      });

      return { outputRelativePath: 'derived/cover.webp', status: 'done' };
    },

    async preview(ctx) {
      const { job, mediaDir } = ctx;
      if (job.card_type !== 'video') {
        return { outputRelativePath: null, status: 'skipped' };
      }
      const originalPath = findExistingOriginal(mediaDir);
      if (!originalPath) {
        throw new Error('Cannot generate preview: original video file is missing');
      }
      const duration = await probeVideoDuration(originalPath);
      const outputPreviewPath = path.join(mediaDir, 'preview.webm');
      await generateVideoPreview({
        videoPath: originalPath,
        outputPreviewPath,
        durationSec: duration,
      });
      return { outputRelativePath: 'media/preview.webm', status: 'done' };
    },

    async storyboard(ctx) {
      const { job, mediaDir, derivedDir } = ctx;
      if (job.card_type !== 'video') {
        return { outputRelativePath: null, status: 'skipped' };
      }
      const originalPath = findExistingOriginal(mediaDir);
      if (!originalPath) {
        throw new Error(
          'Cannot generate storyboard: original video file is missing'
        );
      }
      const duration = await probeVideoDuration(originalPath);
      const outputStoryboardPath = path.join(derivedDir, 'storyboard.jpg');
      await generateVideoStoryboard({
        videoPath: originalPath,
        outputStoryboardPath,
        durationSec: duration,
      });
      return { outputRelativePath: 'derived/storyboard.jpg', status: 'done' };
    },
  };
}
