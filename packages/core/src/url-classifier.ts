import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { CardType, SourcePlatform, VideoMode } from './types.js';
import { VisualBrewError } from './types.js';

const IMAGE_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.bmp',
  '.avif',
  '.tiff',
  '.tif',
  '.svg',
]);

const VIDEO_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.webm',
  '.mkv',
  '.avi',
  '.m4v',
  '.flv',
  '.ts',
]);

export function isHttpUrl(input: string): boolean {
  try {
    const u = new URL(input.trim());
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function detectPlatformFromUrl(rawUrl: string): SourcePlatform {
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host.includes('bilibili.com') || host === 'b23.tv' || host.endsWith('.b23.tv')) {
      return 'bilibili';
    }
    if (host.includes('youtube.com') || host === 'youtu.be' || host.endsWith('.youtu.be')) {
      return 'youtube';
    }
    if (
      host === 'x.com' ||
      host.endsWith('.x.com') ||
      host === 'twitter.com' ||
      host.endsWith('.twitter.com')
    ) {
      return 'x';
    }
    return 'web';
  } catch {
    return 'web';
  }
}

export function classifyInput(params: {
  input?: string;
  explicitType?: CardType;
  explicitVideoMode?: VideoMode;
  explicitClipRange?: string | null;
}): {
  type: CardType;
  source_url: string | null;
  source_file: string | null;
  source_platform: SourcePlatform;
  video_mode: VideoMode;
  defaultTitle: string;
  sourcePromptCandidate?: string;
} {
  const raw = params.input?.trim() ?? '';
  const hasClip = Boolean(params.explicitClipRange && params.explicitClipRange.trim());

  if (raw && isHttpUrl(raw)) {
    const url = new URL(raw);
    const platform = detectPlatformFromUrl(raw);
    const ext = path.extname(url.pathname).toLowerCase();
    let inferredType: CardType;

    if (params.explicitType) {
      inferredType = params.explicitType;
    } else if (hasClip || params.explicitVideoMode) {
      inferredType = 'video';
    } else if (platform === 'bilibili' || platform === 'youtube') {
      inferredType = 'video';
    } else if (platform === 'x' && /\/video\//i.test(url.pathname)) {
      inferredType = 'video';
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      inferredType = 'image';
    } else if (VIDEO_EXTENSIONS.has(ext)) {
      inferredType = 'video';
    } else {
      inferredType = 'web';
    }

    const videoMode: VideoMode =
      inferredType === 'video'
        ? params.explicitVideoMode ?? (hasClip ? 'clip' : 'full')
        : null;

    const cleanHost = url.hostname.replace(/^www\./, '');
    const pathSlug = url.pathname.replace(/^\/+|\/+$/g, '').slice(0, 40);
    const defaultTitle = pathSlug ? `${cleanHost}/${pathSlug}` : cleanHost;

    return {
      type: inferredType,
      source_url: raw,
      source_file: null,
      source_platform: platform,
      video_mode: videoMode,
      defaultTitle,
    };
  }

  // Check if input is an existing local file path
  if (raw && fs.existsSync(raw) && fs.statSync(raw).isFile()) {
    const resolved = path.resolve(raw);
    const ext = path.extname(resolved).toLowerCase();
    const baseName = path.basename(resolved, ext);

    let inferredType: CardType;
    if (params.explicitType) {
      inferredType = params.explicitType;
    } else if (VIDEO_EXTENSIONS.has(ext)) {
      inferredType = 'video';
    } else if (IMAGE_EXTENSIONS.has(ext)) {
      inferredType = 'image';
    } else {
      inferredType = 'prompt';
    }

    const videoMode: VideoMode =
      inferredType === 'video'
        ? params.explicitVideoMode ?? (hasClip ? 'clip' : 'full')
        : null;

    return {
      type: inferredType,
      source_url: null,
      source_file: resolved,
      source_platform: 'local',
      video_mode: videoMode,
      defaultTitle: baseName || 'Local Reference',
    };
  }

  // Otherwise treat input text as a style prompt card (or respect explicit type)
  const inferredType: CardType = params.explicitType ?? 'prompt';
  const videoMode: VideoMode =
    inferredType === 'video'
      ? params.explicitVideoMode ?? (hasClip ? 'clip' : 'full')
      : null;

  const firstLine = raw.split(/\r?\n/)[0]?.trim() ?? '';
  const defaultTitle =
    firstLine.length > 0
      ? firstLine.slice(0, 48) + (firstLine.length > 48 ? '...' : '')
      : 'Untitled Reference';

  return {
    type: inferredType,
    source_url: null,
    source_file: null,
    source_platform: 'local',
    video_mode: videoMode,
    defaultTitle,
    sourcePromptCandidate: inferredType === 'prompt' && raw ? raw : undefined,
  };
}

export function parseTimeToSeconds(token: string): number | null {
  const trimmed = token.trim();
  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d{1,6})?$/.test(trimmed)) return null;
  const parts = trimmed.split(':').map(Number);
  if (parts.slice(1).some((n) => n >= 60)) return null;
  const seconds = parts.reduce((total, n) => total * 60 + n, 0);
  return Number.isSafeInteger(Math.round(seconds * 1e6)) ? seconds : null;
}

export function formatSecondsAsTimestamp(totalSeconds: number): string {
  const sec = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const pad = (v: number) => String(v).padStart(2, '0');
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function formatMediaTime(seconds: number): string {
  const micros = Math.round(seconds * 1e6);
  const fraction = String(micros % 1e6).padStart(6, '0').replace(/0+$/, '');
  return formatSecondsAsTimestamp(micros / 1e6) + (fraction ? '.' + fraction : '');
}

export interface ParsedClipRange {
  startSec: number;
  endSec: number;
  normalized: string;
}

export function parseClipRange(raw: string): ParsedClipRange {
  const parts = raw.split(/\s*[-~–—]\s*/);
  if (parts.length !== 2) {
    throw new VisualBrewError('INVALID_CLIP_RANGE', `Invalid range "${raw}". Expected "00:12-00:25".`);
  }
  const startSec = parseTimeToSeconds(parts[0]);
  const endSec = parseTimeToSeconds(parts[1]);
  if (startSec === null || endSec === null || endSec <= startSec) {
    throw new VisualBrewError(
      'INVALID_CLIP_RANGE',
      `Invalid clip_range "${raw}". Start must be less than end (e.g. "00:12-00:25").`
    );
  }
  return {
    startSec,
    endSec,
    normalized: `${formatMediaTime(startSec)}-${formatMediaTime(endSec)}`,
  };
}

export function generateCardId(hint: string, date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const asciiSlug = hint
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24)
    .replace(/-+$/, '');

  const slug = asciiSlug.length >= 2 ? asciiSlug : 'ref';
  const suffix = crypto.randomBytes(2).toString('hex');
  return `${y}${m}${d}_${slug}-${suffix}`;
}
