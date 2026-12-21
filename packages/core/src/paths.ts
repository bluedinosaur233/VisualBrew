import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type {
  CardMediaPaths,
  MediaStepName,
  MediaStepStatus,
} from './types.js';
import { ensureDirSync, fileExistsNonEmpty } from './fs-utils.js';

export function getGlobalVisualBrewDir(): string {
  if (process.env.VISUALBREW_HOME) {
    return path.resolve(process.env.VISUALBREW_HOME);
  }
  return path.join(os.homedir(), '.visualbrew');
}

export function getPortableBinDir(): string {
  return path.join(getGlobalVisualBrewDir(), 'bin');
}

export function getGlobalConfigPath(): string {
  return path.join(getGlobalVisualBrewDir(), 'global-config.json');
}

export function getDefaultLibraryPath(): string {
  return path.join(os.homedir(), 'Documents', 'VisualBrewLibrary');
}

export function getLibraryMetaDir(libraryPath: string): string {
  return path.join(libraryPath, '.visualbrew');
}

export function getLibraryConfigPath(libraryPath: string): string {
  return path.join(getLibraryMetaDir(libraryPath), 'config.json');
}

export function getLibraryLocksDir(libraryPath: string): string {
  return path.join(getLibraryMetaDir(libraryPath), 'locks');
}

export function getLibraryIndexDbPath(libraryPath: string): string {
  return path.join(getLibraryMetaDir(libraryPath), 'index.sqlite');
}

export function getItemsRootDir(libraryPath: string): string {
  return path.join(libraryPath, 'items');
}

export function getItemDir(libraryPath: string, cardId: string): string {
  return path.join(getItemsRootDir(libraryPath), cardId);
}

export function ensureLibraryStructure(libraryPath: string): void {
  ensureDirSync(libraryPath);
  ensureDirSync(getLibraryMetaDir(libraryPath));
  ensureDirSync(getLibraryLocksDir(libraryPath));
  ensureDirSync(getItemsRootDir(libraryPath));
}

export function ensureItemStructure(libraryPath: string, cardId: string): {
  itemDir: string;
  mediaDir: string;
  derivedDir: string;
} {
  const itemDir = getItemDir(libraryPath, cardId);
  const mediaDir = path.join(itemDir, 'media');
  const derivedDir = path.join(itemDir, 'derived');
  ensureDirSync(itemDir);
  ensureDirSync(mediaDir);
  ensureDirSync(derivedDir);
  return { itemDir, mediaDir, derivedDir };
}

function findOriginalInMediaDir(mediaDir: string): string | null {
  if (!fs.existsSync(mediaDir)) return null;
  try {
    const entries = fs.readdirSync(mediaDir);
    const preferred = entries
      .filter((name) => name.startsWith('original.') && !name.includes('.tmp'))
      .sort();
    for (const name of preferred) {
      const full = path.join(mediaDir, name);
      if (fileExistsNonEmpty(full)) {
        return full;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export function resolveCardMediaPaths(
  libraryPath: string,
  cardId: string,
  mediaStateHint?: Partial<Record<MediaStepName, MediaStepStatus>>
): CardMediaPaths {
  const itemDir = getItemDir(libraryPath, cardId);
  const mediaDir = path.join(itemDir, 'media');
  const derivedDir = path.join(itemDir, 'derived');
  const cardMd = path.join(itemDir, 'card.md');
  const mediaJobJson = path.join(itemDir, 'media_job.json');

  const previewCandidate = path.join(mediaDir, 'preview.webm');
  const coverCandidate = path.join(derivedDir, 'cover.webp');
  const storyboardCandidate = path.join(derivedDir, 'storyboard.jpg');
  const webTokensCandidate = path.join(derivedDir, 'web_tokens.json');
  const viewport = path.join(derivedDir, 'viewport.png');

  const checkOriginal =
    !mediaStateHint ||
    mediaStateHint.original === 'done' ||
    mediaStateHint.web_capture === 'done';
  const checkPreview = !mediaStateHint || mediaStateHint.preview === 'done';
  const checkCover = !mediaStateHint || mediaStateHint.cover === 'done';
  const checkStoryboard = !mediaStateHint || mediaStateHint.storyboard === 'done';
  const checkWebTokens = !mediaStateHint || mediaStateHint.web_capture === 'done';

  return {
    itemDir,
    cardMd,
    mediaJobJson,
    mediaDir,
    derivedDir,
    original: checkOriginal ? findOriginalInMediaDir(mediaDir) : null,
    viewport: checkWebTokens && fileExistsNonEmpty(viewport) ? viewport : null,
    preview:
      checkPreview && fileExistsNonEmpty(previewCandidate)
        ? previewCandidate
        : null,
    cover:
      checkCover && fileExistsNonEmpty(coverCandidate) ? coverCandidate : null,
    storyboard:
      checkStoryboard && fileExistsNonEmpty(storyboardCandidate)
        ? storyboardCandidate
        : null,
    webTokens:
      checkWebTokens && fileExistsNonEmpty(webTokensCandidate)
        ? webTokensCandidate
        : null,
  };
}
