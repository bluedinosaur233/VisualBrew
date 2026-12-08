import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import {
  formatSecondsAsTimestamp,
  parseClipRange,
} from '../url-classifier.js';
import {
  atomicWriteFileSync,
  fileExistsNonEmpty,
  makeTempSiblingPath,
  renameWithRetrySync,
} from '../fs-utils.js';

sharp.cache(false);
import { resolveToolBinary } from './tools.js';

const execFileAsync = promisify(execFile);

export async function requireFfmpeg(): Promise<string> {
  const status = await resolveToolBinary('ffmpeg');
  if (!status.available || !status.path) {
    throw new Error(
      'ffmpeg is not installed. Run `vbrew doctor --install` or install ffmpeg to process video.'
    );
  }
  return status.path;
}

export async function requireFfprobe(): Promise<string> {
  const status = await resolveToolBinary('ffprobe');
  if (!status.available || !status.path) {
    throw new Error(
      'ffprobe is not installed. Run `vbrew doctor --install` or install ffmpeg to probe video.'
    );
  }
  return status.path;
}

export async function probeVideoDuration(videoPath: string): Promise<number | null> {
  const ffprobeStatus = await resolveToolBinary('ffprobe');
  if (!ffprobeStatus.available || !ffprobeStatus.path) {
    return null;
  }
  try {
    const { stdout } = await execFileAsync(
      ffprobeStatus.path,
      [
        '-v',
        'error',
        '-show_entries',
        'format=duration',
        '-of',
        'default=noprint_wrappers=1:nokey=1',
        videoPath,
      ],
      { timeout: 15_000 }
    );
    const val = Number.parseFloat(stdout.trim());
    if (Number.isFinite(val) && val > 0) {
      return Math.round(val * 10) / 10;
    }
    return null;
  } catch {
    return null;
  }
}

export async function generateVideoPreview(params: {
  videoPath: string;
  outputPreviewPath: string;
  durationSec?: number | null;
}): Promise<string> {
  const ffmpeg = await requireFfmpeg();
  const tmpPath = makeTempSiblingPath(params.outputPreviewPath);

  // Keep hover preview lightweight: <= 12s, 480px wide, muted VP9 (with VP8 fallback)
  const previewLimitSec =
    params.durationSec && params.durationSec > 12 ? '12' : null;

  const baseArgs = [
    '-y',
    '-hide_banner',
    '-loglevel',
    'error',
    '-i',
    params.videoPath,
    ...(previewLimitSec ? ['-t', previewLimitSec] : []),
    '-an',
    '-vf',
    'scale=w=480:h=-2:force_original_aspect_ratio=decrease,fps=24',
  ];

  try {
    try {
      await execFileAsync(
        ffmpeg,
        [
          ...baseArgs,
          '-c:v',
          'libvpx-vp9',
          '-b:v',
          '420k',
          '-crf',
          '35',
          '-deadline',
          'realtime',
          '-cpu-used',
          '6',
          '-row-mt',
          '1',
          tmpPath,
        ],
        { timeout: 180_000 }
      );
    } catch {
      // Fallback to libvpx (VP8) if VP9 encoder is unavailable
      await execFileAsync(
        ffmpeg,
        [
          ...baseArgs,
          '-c:v',
          'libvpx',
          '-b:v',
          '480k',
          '-crf',
          '32',
          '-deadline',
          'realtime',
          '-cpu-used',
          '5',
          tmpPath,
        ],
        { timeout: 180_000 }
      );
    }

    if (!fileExistsNonEmpty(tmpPath)) {
      throw new Error('ffmpeg completed but preview.webm was not created');
    }
    renameWithRetrySync(tmpPath, params.outputPreviewPath);
    return params.outputPreviewPath;
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup
    }
    throw err;
  }
}

export async function extractSingleFrame(params: {
  videoPath: string;
  timestampSec: number;
  outputImagePath: string;
  width?: number;
}): Promise<string> {
  const ffmpeg = await requireFfmpeg();
  const scaleFilter = params.width
    ? `scale=w=${params.width}:h=-2:force_original_aspect_ratio=decrease`
    : 'scale=iw:ih';

  await execFileAsync(
    ffmpeg,
    [
      '-y',
      '-hide_banner',
      '-loglevel',
      'error',
      '-ss',
      String(Math.max(0, params.timestampSec)),
      '-i',
      params.videoPath,
      '-frames:v',
      '1',
      '-vf',
      scaleFilter,
      params.outputImagePath,
    ],
    { timeout: 30_000 }
  );

  return params.outputImagePath;
}

async function detectSceneChangeTimestamps(
  ffmpeg: string,
  videoPath: string,
  threshold = 0.28,
  maxEvents = 24
): Promise<number[]> {
  try {
    const { stderr } = await execFileAsync(
      ffmpeg,
      [
        '-hide_banner',
        '-i',
        videoPath,
        '-vf',
        `select='gt(scene,${threshold})',showinfo`,
        '-f',
        'null',
        '-',
      ],
      { timeout: 90_000, maxBuffer: 8 * 1024 * 1024 }
    );
    const times: number[] = [];
    const regex = /pts_time:([0-9]+(?:\.[0-9]+)?)/g;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(stderr)) !== null) {
      const sec = Number.parseFloat(match[1]);
      if (Number.isFinite(sec)) {
        times.push(sec);
        if (times.length >= maxEvents) break;
      }
    }
    return times;
  } catch {
    return [];
  }
}

function selectStoryboardTimestamps(
  durationSec: number,
  sceneTimestamps: number[],
  targetCount: number
): number[] {
  const safeDuration = Math.max(0.5, durationSec);
  const minGap = Math.max(0.4, safeDuration / (targetCount * 1.8));
  const picked: number[] = [];

  const tryAdd = (t: number) => {
    const clamped = Math.max(0, Math.min(safeDuration - 0.05, t));
    if (picked.every((existing) => Math.abs(existing - clamped) >= minGap)) {
      picked.push(clamped);
    }
  };

  // Anchor opening frame
  tryAdd(Math.min(0.4, safeDuration * 0.05));

  // Prioritize detected scene transitions
  for (const st of sceneTimestamps) {
    if (picked.length >= targetCount) break;
    tryAdd(st);
  }

  // Fill remaining slots evenly across timeline
  if (picked.length < targetCount) {
    for (let i = 0; i < targetCount; i++) {
      if (picked.length >= targetCount) break;
      const frac = targetCount === 1 ? 0.5 : (i + 0.5) / targetCount;
      tryAdd(safeDuration * frac);
    }
  }

  // If minGap was too tight for very short videos, relax and space uniformly
  if (picked.length < Math.min(4, targetCount)) {
    picked.length = 0;
    const count = Math.max(1, Math.min(targetCount, Math.ceil(safeDuration * 2)));
    for (let i = 0; i < count; i++) {
      picked.push((safeDuration * (i + 0.5)) / count);
    }
  }

  return picked.sort((a, b) => a - b).slice(0, targetCount);
}

function makeTimestampBadgeSvg(label: string): Buffer {
  const width = Math.max(66, label.length * 10 + 18);
  const svg = `<svg width="${width}" height="26" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${width}" height="26" rx="5" fill="#09090B" fill-opacity="0.82" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="1"/>
    <text x="${width / 2}" y="17" text-anchor="middle" font-family="Consolas, Monaco, monospace" font-size="13" font-weight="600" fill="#F8FAFC">${label}</text>
  </svg>`;
  return Buffer.from(svg);
}

function makeHeaderSvg(width: number, text: string): Buffer {
  const escaped = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  const svg = `<svg width="${width}" height="38" xmlns="http://www.w3.org/2000/svg">
    <rect x="0" y="0" width="${width}" height="38" fill="#0B0B10"/>
    <text x="16" y="24" font-family="Segoe UI, Arial, sans-serif" font-size="14" font-weight="600" fill="#E2E8F0">${escaped}</text>
  </svg>`;
  return Buffer.from(svg);
}

export async function generateVideoStoryboard(params: {
  videoPath: string;
  outputStoryboardPath: string;
  durationSec?: number | null;
}): Promise<string> {
  const ffmpeg = await requireFfmpeg();
  const duration =
    params.durationSec ?? (await probeVideoDuration(params.videoPath)) ?? 10;

  const targetFrames = duration < 4 ? 4 : duration < 10 ? 6 : duration < 30 ? 9 : 12;
  const cols = targetFrames <= 4 ? 2 : 3;

  // Detect scene cuts for videos <= 5 minutes to stay fast
  const sceneTimes =
    duration <= 300
      ? await detectSceneChangeTimestamps(ffmpeg, params.videoPath)
      : [];

  const timestamps = selectStoryboardTimestamps(duration, sceneTimes, targetFrames);

  const tmpFramesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-sb-'));

  const tileW = 420;
  const tileH = 236;
  const gap = 8;
  const headerH = 38;

  try {
    const tileBuffers: Array<{ buf: Buffer; label: string }> = [];

    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      const framePath = path.join(tmpFramesDir, `frame_${i}.jpg`);
      await extractSingleFrame({
        videoPath: params.videoPath,
        timestampSec: ts,
        outputImagePath: framePath,
        width: tileW,
      });

      if (!fileExistsNonEmpty(framePath)) continue;

      const label = formatSecondsAsTimestamp(ts);
      const badge = makeTimestampBadgeSvg(label);

      const frameBuf = fs.readFileSync(framePath);
      const tileBuf = await sharp(frameBuf)
        .resize(tileW, tileH, {
          fit: 'contain',
          background: { r: 10, g: 10, b: 15, alpha: 1 },
        })
        .composite([{ input: badge, top: 8, left: 8 }])
        .png()
        .toBuffer();

      tileBuffers.push({ buf: tileBuf, label });
    }

    if (tileBuffers.length === 0) {
      throw new Error('Failed to extract any storyboard frames from video');
    }

    const rows = Math.ceil(tileBuffers.length / cols);
    const canvasW = cols * tileW + (cols + 1) * gap;
    const canvasH = headerH + rows * tileH + (rows + 1) * gap;

    const composites: sharp.OverlayOptions[] = [
      {
        input: makeHeaderSvg(
          canvasW,
          `VisualBrew Storyboard · Duration ${formatSecondsAsTimestamp(duration)} · ${tileBuffers.length} Key Frames${sceneTimes.length > 0 ? ' (Scene-Aware)' : ''}`
        ),
        top: 0,
        left: 0,
      },
    ];

    for (let i = 0; i < tileBuffers.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      composites.push({
        input: tileBuffers[i].buf,
        left: gap + col * (tileW + gap),
        top: headerH + gap + row * (tileH + gap),
      });
    }

    const jpegBuf = await sharp({
      create: {
        width: canvasW,
        height: canvasH,
        channels: 3,
        background: { r: 12, g: 12, b: 18 },
      },
    })
      .composite(composites)
      .jpeg({ quality: 86, mozjpeg: true })
      .toBuffer();

    atomicWriteFileSync(params.outputStoryboardPath, jpegBuf);
    return params.outputStoryboardPath;
  } finally {
    fs.rmSync(tmpFramesDir, { recursive: true, force: true });
  }
}

function formatSecondsWithTenths(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const whole = Math.floor(safe);
  const tenths = Math.floor((safe - whole) * 10);
  return `${formatSecondsAsTimestamp(whole)}.${tenths}`;
}

export interface MotionStripResult {
  outputPath: string;
  range: string;
  fps: number;
  frameCount: number;
  timestamps: string[];
}

export async function generateMotionStrip(params: {
  videoPath: string;
  outputPath: string;
  range: string;
  fps?: number;
  maxFrames?: number;
}): Promise<MotionStripResult> {
  await requireFfmpeg();
  const parsed = parseClipRange(params.range);
  const duration = await probeVideoDuration(params.videoPath);
  const startSec = Math.max(0, parsed.startSec);
  const endSec =
    duration !== null
      ? Math.min(parsed.endSec, Math.max(startSec + 0.2, duration - 0.05))
      : parsed.endSec;

  const fps = Math.max(1, Math.min(8, params.fps ?? 4));
  const maxFrames = Math.max(2, Math.min(24, params.maxFrames ?? 16));
  const span = Math.max(0.2, endSec - startSec);
  const rawCount = Math.max(2, Math.round(span * fps) + 1);
  const frameCount = Math.min(maxFrames, rawCount);

  const sampleTimes: number[] = [];
  for (let i = 0; i < frameCount; i++) {
    const t =
      frameCount === 1
        ? startSec
        : startSec + (span * i) / (frameCount - 1);
    sampleTimes.push(t);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vbrew-motion-'));
  const tileW = 360;
  const tileH = 202;
  const gap = 8;
  const headerH = 38;
  const cols = frameCount <= 4 ? frameCount : 4;

  try {
    const tiles: Array<{ buf: Buffer; label: string }> = [];
    for (let i = 0; i < sampleTimes.length; i++) {
      const ts = sampleTimes[i];
      const framePath = path.join(tmpDir, `m_${i}.jpg`);
      await extractSingleFrame({
        videoPath: params.videoPath,
        timestampSec: ts,
        outputImagePath: framePath,
        width: tileW,
      });
      if (!fileExistsNonEmpty(framePath)) continue;

      const label = formatSecondsWithTenths(ts);
      const badge = makeTimestampBadgeSvg(label);
      const frameBuf = fs.readFileSync(framePath);
      const tileBuf = await sharp(frameBuf)
        .resize(tileW, tileH, {
          fit: 'contain',
          background: { r: 10, g: 10, b: 15, alpha: 1 },
        })
        .composite([{ input: badge, top: 8, left: 8 }])
        .png()
        .toBuffer();

      tiles.push({ buf: tileBuf, label });
    }

    if (tiles.length === 0) {
      throw new Error(`Failed to extract motion frames for range ${params.range}`);
    }

    const rows = Math.ceil(tiles.length / cols);
    const canvasW = cols * tileW + (cols + 1) * gap;
    const canvasH = headerH + rows * tileH + (rows + 1) * gap;

    const composites: sharp.OverlayOptions[] = [
      {
        input: makeHeaderSvg(
          canvasW,
          `VisualBrew Motion Strip · Range ${parsed.normalized} · ${tiles.length} Frames (~${fps} fps)`
        ),
        top: 0,
        left: 0,
      },
    ];

    for (let i = 0; i < tiles.length; i++) {
      const col = i % cols;
      const row = Math.floor(i / cols);
      composites.push({
        input: tiles[i].buf,
        left: gap + col * (tileW + gap),
        top: headerH + gap + row * (tileH + gap),
      });
    }

    const jpegBuf = await sharp({
      create: {
        width: canvasW,
        height: canvasH,
        channels: 3,
        background: { r: 12, g: 12, b: 18 },
      },
    })
      .composite(composites)
      .jpeg({ quality: 88, mozjpeg: true })
      .toBuffer();

    atomicWriteFileSync(params.outputPath, jpegBuf);
    return {
      outputPath: params.outputPath,
      range: parsed.normalized,
      fps,
      frameCount: tiles.length,
      timestamps: tiles.map((t) => t.label),
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function trimLocalVideoClip(params: {
  sourcePath: string;
  outputPath: string;
  startSec: number;
  endSec: number;
}): Promise<string> {
  const ffmpeg = await requireFfmpeg();
  const tmpOut = makeTempSiblingPath(params.outputPath);

  try {
    await execFileAsync(
      ffmpeg,
      [
        '-y',
        '-hide_banner',
        '-loglevel',
        'error',
        '-ss',
        String(params.startSec),
        '-to',
        String(params.endSec),
        '-i',
        params.sourcePath,
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        '21',
        '-c:a',
        'aac',
        '-movflags',
        '+faststart',
        tmpOut,
      ],
      { timeout: 180_000 }
    );
    renameWithRetrySync(tmpOut, params.outputPath);
    return params.outputPath;
  } catch (err) {
    try {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    } catch {
      // Ignore
    }
    throw err;
  }
}
